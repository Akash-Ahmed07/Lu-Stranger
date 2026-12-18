import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { StrangerMatcher } from './src/server/matcher.ts';
import type { MatchScope } from './src/server/matcher.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Capacity & anti-flood guardrails
const MAX_WS_CONNECTIONS = Number(process.env.MAX_WS_CONNECTIONS) || 10_000;
const MAX_WS_PER_IP = Number(process.env.MAX_WS_PER_IP) || 500;
const MAX_WS_FRAMES_PER_5S = 60;
const WS_SOFT_BACKPRESSURE_BYTES = 64 * 1024;
const WS_HARD_BACKPRESSURE_BYTES = 1024 * 1024;
const STATS_BROADCAST_INTERVAL_MS = 500;
const HTTP_RATE_WINDOW_MS = 60_000;
const HTTP_MAX_POST_PER_MIN = 240;
const MAX_HTTP_RATE_ENTRIES = 10_000;
const HTTP_SESSION_TTL_MS = 45_000;

interface HttpClientState {
  ip: string;
  lastSeenAt: number;
  outbox: Record<string, unknown>[];
  waiter: ((events: Record<string, unknown>[]) => void) | null;
}

const matcher = new StrangerMatcher();
const sockets = new Map<string, WebSocket>();
const httpClients = new Map<string, HttpClientState>();
const sessionSecrets = new Map<string, string>();
const ipConnectionCounts = new Map<string, number>();
const aliveMap = new WeakMap<WebSocket, boolean>();
const wsFrameWindowMap = new WeakMap<WebSocket, number[]>();
const httpPostRates = new Map<string, { count: number; resetAt: number }>();

let statsDirty = false;
let statsBroadcastTimer: ReturnType<typeof setTimeout> | null = null;

function getClientIp(req: http.IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function safeSendRaw(ws: WebSocket | undefined, raw: string, nonCritical = false): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount > WS_HARD_BACKPRESSURE_BYTES) {
    try {
      ws.terminate();
    } catch {
      // Ignore termination errors on closing socket
    }
    return false;
  }
  if (nonCritical && ws.bufferedAmount > WS_SOFT_BACKPRESSURE_BYTES) {
    return false;
  }
  try {
    ws.send(raw);
    return true;
  } catch {
    return false;
  }
}

function deliverToClient(
  clientId: string | undefined,
  payload: Record<string, unknown>,
  nonCritical = false,
): boolean {
  if (!clientId) return false;
  const ws = sockets.get(clientId);
  if (ws) {
    return safeSendRaw(ws, JSON.stringify(payload), nonCritical);
  }

  const httpClient = httpClients.get(clientId);
  if (!httpClient) return false;

  if (httpClient.waiter) {
    const resolveWaiter = httpClient.waiter;
    httpClient.waiter = null;
    resolveWaiter([payload]);
    return true;
  }

  if (nonCritical && httpClient.outbox.length > 20) {
    return false;
  }

  // Coalesce stats:update inside HTTP outbox so stale counts don't pile up
  if (payload.type === 'stats:update') {
    const idx = httpClient.outbox.findIndex((e) => e.type === 'stats:update');
    if (idx !== -1) {
      httpClient.outbox[idx] = payload;
      return true;
    }
  }

  httpClient.outbox.push(payload);
  if (httpClient.outbox.length > 200) {
    httpClient.outbox.shift();
  }
  return true;
}

function flushStatsBroadcast(): void {
  statsBroadcastTimer = null;
  if (!statsDirty) return;
  statsDirty = false;

  const stats = matcher.getStats();
  const payload = {
    type: 'stats:update',
    onlineCount: stats.onlineCount,
  };
  const raw = JSON.stringify(payload);

  for (const ws of sockets.values()) {
    safeSendRaw(ws, raw, true);
  }

  for (const [clientId, httpClient] of httpClients.entries()) {
    if (httpClient.waiter) {
      deliverToClient(clientId, payload, true);
    }
  }
}

function scheduleStatsBroadcast(): void {
  statsDirty = true;
  if (statsBroadcastTimer !== null) return;
  statsBroadcastTimer = setTimeout(flushStatsBroadcast, STATS_BROADCAST_INTERVAL_MS);
}

function isWsFrameRateExceeded(ws: WebSocket, now: number): boolean {
  let frames = wsFrameWindowMap.get(ws);
  if (!frames) {
    frames = [now];
    wsFrameWindowMap.set(ws, frames);
    return false;
  }
  const cutoff = now - 5_000;
  let firstValid = 0;
  while (firstValid < frames.length && frames[firstValid] <= cutoff) {
    firstValid += 1;
  }
  if (firstValid > 0) {
    frames.splice(0, firstValid);
  }
  if (frames.length >= MAX_WS_FRAMES_PER_5S) {
    return true;
  }
  frames.push(now);
  return false;
}

function isHttpRateLimited(ip: string, now = Date.now()): boolean {
  const existing = httpPostRates.get(ip);
  if (!existing || now >= existing.resetAt) {
    if (httpPostRates.size >= MAX_HTTP_RATE_ENTRIES) {
      httpPostRates.clear();
    }
    httpPostRates.set(ip, { count: 1, resetAt: now + HTTP_RATE_WINDOW_MS });
    return false;
  }
  existing.count += 1;
  return existing.count > HTTP_MAX_POST_PER_MIN;
}

function handleClientAction(clientId: string, msg: Record<string, unknown>, now = Date.now()): void {
  const type = typeof msg.type === 'string' ? msg.type : '';

  switch (type) {
    case 'ping': {
      deliverToClient(
        clientId,
        {
          type: 'pong',
          onlineCount: matcher.getStats().onlineCount,
        },
        true,
      );
      break;
    }

    case 'queue:join': {
      const scope: MatchScope = msg.scope === 'open' ? 'open' : 'campus';
      const topic = typeof msg.topic === 'string' ? msg.topic : '';
      const result = matcher.joinQueue(clientId, scope, topic, now);

      if (result.status === 'error') {
        deliverToClient(clientId, { type: 'error', message: result.message });
        return;
      }
      if (result.status === 'waiting') {
        deliverToClient(clientId, {
          type: 'queue:waiting',
          scope: result.entry.scope,
          topic: result.entry.topic,
          position: result.position,
        });
        return;
      }

      const matchPayload = {
        type: 'match:found',
        roomId: result.room.roomId,
        scope: result.room.scope,
        topic: result.room.topic,
      };
      deliverToClient(clientId, matchPayload);
      deliverToClient(result.partnerId, matchPayload);
      break;
    }

    case 'queue:leave': {
      matcher.leaveQueue(clientId);
      deliverToClient(clientId, { type: 'queue:left' });
      break;
    }

    case 'chat:message': {
      const clientMsgId = typeof msg.clientMsgId === 'string' ? msg.clientMsgId.slice(0, 64) : undefined;
      const sent = matcher.sendMessage(clientId, msg.text, now);
      if (!sent.ok) {
        deliverToClient(clientId, { type: 'chat:error', message: sent.error });
        return;
      }
      deliverToClient(clientId, {
        type: 'chat:message',
        id: sent.message.id,
        roomId: sent.room.roomId,
        sender: 'you',
        text: sent.message.text,
        timestamp: sent.message.timestamp,
        clientMsgId,
      });
      deliverToClient(sent.partnerId, {
        type: 'chat:message',
        id: sent.message.id,
        roomId: sent.room.roomId,
        sender: 'stranger',
        text: sent.message.text,
        timestamp: sent.message.timestamp,
      });
      break;
    }

    case 'chat:typing': {
      const room = matcher.getRoomForClient(clientId);
      const partnerId = matcher.getPartnerId(clientId);
      if (room && partnerId) {
        deliverToClient(
          partnerId,
          {
            type: 'chat:typing',
            roomId: room.roomId,
            isTyping: Boolean(msg.isTyping),
          },
          true,
        );
      }
      break;
    }

    case 'chat:leave': {
      const { room, partnerId } = matcher.leaveRoom(clientId, now);
      if (room && partnerId) {
        deliverToClient(partnerId, {
          type: 'chat:partner_left',
          roomId: room.roomId,
          reason: 'left',
        });
      }
      deliverToClient(clientId, {
        type: 'chat:ended',
        roomId: room?.roomId ?? null,
        reason: 'you_left',
      });
      break;
    }

    case 'chat:report': {
      const reason = typeof msg.reason === 'string' ? msg.reason : '';
      const details = typeof msg.details === 'string' ? msg.details : '';
      const reported = matcher.reportCurrentRoom(clientId, reason, details, now);
      if (!reported.ok) {
        deliverToClient(clientId, { type: 'chat:error', message: reported.error });
        return;
      }
      if (reported.partnerId) {
        deliverToClient(reported.partnerId, {
          type: 'chat:partner_left',
          roomId: reported.report.roomId,
          reason: 'left',
        });
      }
      deliverToClient(clientId, {
        type: 'chat:reported',
        reportId: reported.report.reportId,
        roomId: reported.report.roomId,
      });
      break;
    }

    default:
      break;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use(express.text({ type: 'text/plain', limit: '4kb' }));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      ...matcher.getStats(),
      capacity: MAX_WS_CONNECTIONS,
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  app.get('/api/stats', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(matcher.getStats());
  });

  // HTTP real-time fallback endpoints (used automatically if WebSockets are blocked or slow)
  app.post('/api/rt/session', (req, res) => {
    const ip = getClientIp(req);
    if (isHttpRateLimited(ip)) {
      res.status(429).json({ ok: false, error: 'Too many requests.' });
      return;
    }
    if (sockets.size + httpClients.size >= MAX_WS_CONNECTIONS) {
      res.status(503).json({ ok: false, error: 'Server is at capacity right now.' });
      return;
    }

    const clientId = crypto.randomUUID();
    const sessionSecret = crypto.randomBytes(24).toString('hex');
    sessionSecrets.set(clientId, sessionSecret);
    httpClients.set(clientId, {
      ip,
      lastSeenAt: Date.now(),
      outbox: [],
      waiter: null,
    });
    matcher.registerClient(clientId);
    scheduleStatsBroadcast();

    res.status(201).json({
      ok: true,
      clientId,
      sessionSecret,
      onlineCount: matcher.getStats().onlineCount,
    });
  });

  app.post('/api/rt/action', (req, res) => {
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : '';
    const secret = typeof req.body?.sessionSecret === 'string' ? req.body.sessionSecret : '';
    const expectedSecret = sessionSecrets.get(clientId);
    const httpClient = httpClients.get(clientId);

    if (!clientId || !expectedSecret || secret !== expectedSecret || !httpClient) {
      res.status(401).json({ ok: false, error: 'Session expired.' });
      return;
    }

    httpClient.lastSeenAt = Date.now();
    const payload = req.body?.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      res.status(400).json({ ok: false, error: 'Invalid payload.' });
      return;
    }

    handleClientAction(clientId, payload as Record<string, unknown>, Date.now());
    const events = httpClient.outbox.splice(0, httpClient.outbox.length);
    res.json({ ok: true, events, onlineCount: matcher.getStats().onlineCount });
  });

  app.get('/api/rt/poll', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : '';
    const secret = typeof req.query.sessionSecret === 'string' ? req.query.sessionSecret : '';
    const expectedSecret = sessionSecrets.get(clientId);
    const httpClient = httpClients.get(clientId);

    if (!clientId || !expectedSecret || secret !== expectedSecret || !httpClient) {
      res.status(401).json({ ok: false, error: 'Session expired.' });
      return;
    }

    httpClient.lastSeenAt = Date.now();
    if (httpClient.outbox.length > 0) {
      const events = httpClient.outbox.splice(0, httpClient.outbox.length);
      res.json({ ok: true, events, onlineCount: matcher.getStats().onlineCount });
      return;
    }

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (httpClient.waiter) httpClient.waiter = null;
      res.json({ ok: true, events: [], onlineCount: matcher.getStats().onlineCount });
    }, 10_000);

    httpClient.waiter = (events) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      res.json({ ok: true, events, onlineCount: matcher.getStats().onlineCount });
    };

    req.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      httpClient.waiter = null;
    });
  });

  app.post('/api/rt/disconnect', (req, res) => {
    let parsedBody: Record<string, unknown> = {};
    if (typeof req.body === 'string') {
      try {
        parsedBody = JSON.parse(req.body) as Record<string, unknown>;
      } catch {
        parsedBody = {};
      }
    } else if (req.body && typeof req.body === 'object') {
      parsedBody = req.body as Record<string, unknown>;
    }

    const clientId = typeof parsedBody.clientId === 'string' ? parsedBody.clientId : '';
    const secret = typeof parsedBody.sessionSecret === 'string' ? parsedBody.sessionSecret : '';
    const expectedSecret = sessionSecrets.get(clientId);
    if (!clientId || !expectedSecret || secret !== expectedSecret) {
      res.json({ ok: true });
      return;
    }
    const httpClient = httpClients.get(clientId);
    if (httpClient?.waiter) {
      httpClient.waiter([]);
      httpClient.waiter = null;
    }
    httpClients.delete(clientId);
    sessionSecrets.delete(clientId);
    const { leftRoom, partnerId } = matcher.unregisterClient(clientId);
    if (leftRoom && partnerId) {
      deliverToClient(partnerId, {
        type: 'chat:partner_left',
        roomId: leftRoom.roomId,
        reason: 'disconnected',
      });
    }
    scheduleStatsBroadcast();
    res.json({ ok: true });
  });

  app.post('/api/feedback', (req, res) => {
    if (isHttpRateLimited(getClientIp(req))) {
      res.status(429).json({ ok: false, error: 'Too many requests. Please try again later.' });
      return;
    }
    const category = typeof req.body?.category === 'string' ? req.body.category : 'general';
    const message = typeof req.body?.message === 'string' ? req.body.message : '';
    const result = matcher.addFeedback(category, message);
    if ('error' in result) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.status(201).json({ ok: true, id: result.id });
  });

  app.post('/api/reports', (req, res) => {
    if (isHttpRateLimited(getClientIp(req))) {
      res.status(429).json({ ok: false, error: 'Too many requests. Please try again later.' });
      return;
    }
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : '';
    const secret = typeof req.body?.sessionSecret === 'string' ? req.body.sessionSecret : '';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const details = typeof req.body?.details === 'string' ? req.body.details : '';

    const expectedSecret = sessionSecrets.get(clientId);
    if (!clientId || !expectedSecret || secret !== expectedSecret) {
      res.status(401).json({ ok: false, error: 'Invalid session credentials.' });
      return;
    }

    const result = matcher.reportCurrentRoom(clientId, reason, details);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }

    if (result.partnerId) {
      deliverToClient(result.partnerId, {
        type: 'chat:partner_left',
        roomId: result.report.roomId,
        reason: 'left',
      });
    }

    res.status(201).json({ ok: true, reportId: result.report.reportId });
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);
  httpServer.headersTimeout = 10_000;
  httpServer.requestTimeout = 20_000;
  httpServer.keepAliveTimeout = 60_000;
  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err);
  });

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 8192,
    perMessageDeflate: false,
  });

  wss.on('error', (err) => {
    console.error('WebSocket server error:', err);
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const clientIp = getClientIp(req);

    if (sockets.size + httpClients.size >= MAX_WS_CONNECTIONS) {
      safeSendRaw(ws, JSON.stringify({ type: 'error', message: 'Server is at capacity right now. Please try again shortly.' }));
      ws.close(1013, 'Server busy');
      return;
    }

    const currentIpCount = ipConnectionCounts.get(clientIp) || 0;
    if (currentIpCount >= MAX_WS_PER_IP) {
      safeSendRaw(ws, JSON.stringify({ type: 'error', message: 'Too many open connections from your network.' }));
      ws.close(1008, 'Too many connections');
      return;
    }
    ipConnectionCounts.set(clientIp, currentIpCount + 1);

    const clientId = crypto.randomUUID();
    const sessionSecret = crypto.randomBytes(24).toString('hex');

    sockets.set(clientId, ws);
    sessionSecrets.set(clientId, sessionSecret);
    aliveMap.set(ws, true);
    matcher.registerClient(clientId);

    deliverToClient(clientId, {
      type: 'session:init',
      clientId,
      sessionSecret,
      onlineCount: matcher.getStats().onlineCount,
    });
    scheduleStatsBroadcast();

    ws.on('error', () => {
      try {
        ws.terminate();
      } catch {
        // Ignore
      }
    });

    ws.on('pong', () => {
      aliveMap.set(ws, true);
    });

    ws.on('message', (rawData) => {
      const now = Date.now();
      aliveMap.set(ws, true);
      if (isWsFrameRateExceeded(ws, now)) {
        deliverToClient(clientId, { type: 'chat:error', message: 'Rate limit exceeded. Slow down.' });
        ws.close(1008, 'Rate limit exceeded');
        return;
      }

      let msg: Record<string, unknown>;
      try {
        const parsed = JSON.parse(rawData.toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        msg = parsed as Record<string, unknown>;
      } catch {
        deliverToClient(clientId, { type: 'error', message: 'Invalid message payload.' });
        return;
      }

      handleClientAction(clientId, msg, now);
    });

    ws.on('close', () => {
      sockets.delete(clientId);
      sessionSecrets.delete(clientId);

      const remaining = (ipConnectionCounts.get(clientIp) || 1) - 1;
      if (remaining <= 0) {
        ipConnectionCounts.delete(clientIp);
      } else {
        ipConnectionCounts.set(clientIp, remaining);
      }

      const { leftRoom, partnerId } = matcher.unregisterClient(clientId);
      if (leftRoom && partnerId) {
        deliverToClient(partnerId, {
          type: 'chat:partner_left',
          roomId: leftRoom.roomId,
          reason: 'disconnected',
        });
      }
      scheduleStatsBroadcast();
    });
  });

  // 1-second sweep for progressive fallback pairing across scopes/topics
  const fallbackMatchInterval = setInterval(() => {
    const pairs = matcher.matchWaitingFallback(Date.now());
    for (const { room, clientA, clientB } of pairs) {
      const matchPayload = {
        type: 'match:found',
        roomId: room.roomId,
        scope: room.scope,
        topic: room.topic,
      };
      deliverToClient(clientA, matchPayload);
      deliverToClient(clientB, matchPayload);
    }
  }, 1_000);

  const maintenanceInterval = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) {
      if (aliveMap.get(ws) === false) {
        ws.terminate();
        continue;
      }
      aliveMap.set(ws, false);
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }

    for (const [clientId, httpClient] of httpClients.entries()) {
      if (now - httpClient.lastSeenAt >= HTTP_SESSION_TTL_MS) {
        if (httpClient.waiter) {
          httpClient.waiter([]);
          httpClient.waiter = null;
        }
        httpClients.delete(clientId);
        sessionSecrets.delete(clientId);
        const { leftRoom, partnerId } = matcher.unregisterClient(clientId, now);
        if (leftRoom && partnerId) {
          deliverToClient(partnerId, {
            type: 'chat:partner_left',
            roomId: leftRoom.roomId,
            reason: 'disconnected',
          });
        }
        scheduleStatsBroadcast();
      }
    }

    matcher.pruneExpiredClosedRooms(now);
    for (const [ip, bucket] of httpPostRates.entries()) {
      if (now >= bucket.resetAt) {
        httpPostRates.delete(ip);
      }
    }
  }, 12_000);

  wss.on('close', () => {
    clearInterval(fallbackMatchInterval);
    clearInterval(maintenanceInterval);
    if (statsBroadcastTimer !== null) {
      clearTimeout(statsBroadcastTimer);
      statsBroadcastTimer = null;
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { maxAge: '1h' }));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, closing LU Strangers gracefully...`);
    clearInterval(fallbackMatchInterval);
    clearInterval(maintenanceInterval);
    for (const ws of wss.clients) {
      try {
        ws.close(1001, 'Server restarting');
      } catch {
        // Ignore
      }
    }
    wss.close(() => {
      httpServer.close(() => {
        process.exit(0);
      });
    });
    setTimeout(() => process.exit(0), 3_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`LU Strangers server listening on http://0.0.0.0:${PORT}`);
  });
}

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception prevented crash:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection prevented crash:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start LU Strangers server:', err);
  process.exit(1);
});
