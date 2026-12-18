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
const MAX_WS_FRAMES_PER_5S = 45;
const WS_SOFT_BACKPRESSURE_BYTES = 64 * 1024;
const WS_HARD_BACKPRESSURE_BYTES = 1024 * 1024;
const STATS_BROADCAST_INTERVAL_MS = 1_000;
const HTTP_RATE_WINDOW_MS = 60_000;
const HTTP_MAX_POST_PER_MIN = 40;
const MAX_HTTP_RATE_ENTRIES = 10_000;

const matcher = new StrangerMatcher();
const sockets = new Map<string, WebSocket>();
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

function sendJson(ws: WebSocket | undefined, payload: Record<string, unknown>, nonCritical = false): boolean {
  return safeSendRaw(ws, JSON.stringify(payload), nonCritical);
}

function flushStatsBroadcast(): void {
  statsBroadcastTimer = null;
  if (!statsDirty) return;
  statsDirty = false;

  const stats = matcher.getStats();
  const payload = JSON.stringify({
    type: 'stats:update',
    onlineCount: stats.onlineCount,
  });

  for (const ws of sockets.values()) {
    safeSendRaw(ws, payload, true);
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

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      ...matcher.getStats(),
      capacity: MAX_WS_CONNECTIONS,
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  app.get('/api/stats', (_req, res) => {
    res.json(matcher.getStats());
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
      sendJson(sockets.get(result.partnerId), {
        type: 'chat:partner_left',
        roomId: result.report.roomId,
        reason: 'left',
      });
    }

    res.status(201).json({ ok: true, reportId: result.report.reportId });
  });

  // Handle malformed JSON bodies cleanly without crashing
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  const httpServer = http.createServer(app);
  // Protect against slowloris & stalled HTTP connections
  httpServer.headersTimeout = 10_000;
  httpServer.requestTimeout = 15_000;
  httpServer.keepAliveTimeout = 60_000;
  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err);
  });

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 8192,
    perMessageDeflate: false, // Avoid CPU/memory amplification under thousands of concurrent sockets
  });

  wss.on('error', (err) => {
    console.error('WebSocket server error:', err);
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const clientIp = getClientIp(req);

    // Global capacity check
    if (sockets.size >= MAX_WS_CONNECTIONS) {
      sendJson(ws, { type: 'error', message: 'Server is at capacity right now. Please try again shortly.' });
      ws.close(1013, 'Server busy');
      return;
    }

    // Per-IP flood guard
    const currentIpCount = ipConnectionCounts.get(clientIp) || 0;
    if (currentIpCount >= MAX_WS_PER_IP) {
      sendJson(ws, { type: 'error', message: 'Too many open connections from your network.' });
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

    sendJson(ws, {
      type: 'session:init',
      clientId,
      sessionSecret,
      onlineCount: matcher.getStats().onlineCount,
    });
    scheduleStatsBroadcast();

    ws.on('error', () => {
      // Prevent unhandled socket error from crashing Node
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
      if (isWsFrameRateExceeded(ws, now)) {
        sendJson(ws, { type: 'chat:error', message: 'Rate limit exceeded. Slow down.' });
        ws.close(1008, 'Rate limit exceeded');
        return;
      }

      let msg: Record<string, unknown>;
      try {
        const parsed = JSON.parse(rawData.toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        msg = parsed as Record<string, unknown>;
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid message payload.' });
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      switch (type) {
        case 'queue:join': {
          const scope: MatchScope = msg.scope === 'open' ? 'open' : 'campus';
          const topic = typeof msg.topic === 'string' ? msg.topic : '';
          const result = matcher.joinQueue(clientId, scope, topic, now);

          if (result.status === 'error') {
            sendJson(ws, { type: 'error', message: result.message });
            return;
          }
          if (result.status === 'waiting') {
            sendJson(ws, {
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
            mode: result.room.mode,
            scope: result.room.scope,
            topic: result.room.topic,
          };
          sendJson(ws, matchPayload);
          sendJson(sockets.get(result.partnerId), matchPayload);
          break;
        }

        case 'queue:leave': {
          matcher.leaveQueue(clientId);
          sendJson(ws, { type: 'queue:left' });
          break;
        }

        case 'private:create': {
          const created = matcher.createPrivateInvite(clientId, now);
          if ('error' in created) {
            sendJson(ws, { type: 'private:error', message: created.error });
            return;
          }
          sendJson(ws, { type: 'private:created', code: created.code });
          break;
        }

        case 'private:cancel': {
          matcher.cancelPrivateInvite(clientId);
          sendJson(ws, { type: 'private:cancelled' });
          break;
        }

        case 'private:join': {
          const code = typeof msg.code === 'string' ? msg.code : '';
          const joined = matcher.joinPrivateInvite(clientId, code, now);
          if (joined.status === 'error') {
            sendJson(ws, { type: 'private:error', message: joined.message });
            return;
          }
          const matchPayload = {
            type: 'match:found',
            roomId: joined.room.roomId,
            mode: joined.room.mode,
            scope: joined.room.scope,
            topic: '',
          };
          sendJson(ws, matchPayload);
          sendJson(sockets.get(joined.partnerId), matchPayload);
          break;
        }

        case 'chat:message': {
          const clientMsgId = typeof msg.clientMsgId === 'string' ? msg.clientMsgId.slice(0, 64) : undefined;
          const sent = matcher.sendMessage(clientId, msg.text, now);
          if (!sent.ok) {
            sendJson(ws, { type: 'chat:error', message: sent.error });
            return;
          }
          sendJson(ws, {
            type: 'chat:message',
            id: sent.message.id,
            roomId: sent.room.roomId,
            sender: 'you',
            text: sent.message.text,
            timestamp: sent.message.timestamp,
            clientMsgId,
          });
          sendJson(sockets.get(sent.partnerId), {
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
            sendJson(
              sockets.get(partnerId),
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
            sendJson(sockets.get(partnerId), {
              type: 'chat:partner_left',
              roomId: room.roomId,
              reason: 'left',
            });
          }
          sendJson(ws, {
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
            sendJson(ws, { type: 'chat:error', message: reported.error });
            return;
          }
          if (reported.partnerId) {
            sendJson(sockets.get(reported.partnerId), {
              type: 'chat:partner_left',
              roomId: reported.report.roomId,
              reason: 'left',
            });
          }
          sendJson(ws, {
            type: 'chat:reported',
            reportId: reported.report.reportId,
            roomId: reported.report.roomId,
          });
          break;
        }

        default:
          break;
      }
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
        sendJson(sockets.get(partnerId), {
          type: 'chat:partner_left',
          roomId: leftRoom.roomId,
          reason: 'disconnected',
        });
      }
      scheduleStatsBroadcast();
    });
  });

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
    matcher.pruneExpiredClosedRooms(now);
    for (const [ip, bucket] of httpPostRates.entries()) {
      if (now >= bucket.resetAt) {
        httpPostRates.delete(ip);
      }
    }
  }, 25_000);

  wss.on('close', () => {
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
