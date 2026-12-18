import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActiveMatchInfo, ChatMessage, ChatPhase, MatchScope } from '../types/chat';

export type WsStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

interface UseStrangerSocketReturn {
  wsStatus: WsStatus;
  serverUnavailable: boolean;
  onlineCount: number | null;
  chatPhase: ChatPhase;
  activeMatch: ActiveMatchInfo | null;
  messages: ChatMessage[];
  partnerTyping: boolean;
  chatError: string | null;
  reportConfirmation: string | null;
  endReason: string | null;
  joinQueue: (scope: MatchScope, topic: string) => void;
  leaveQueue: () => void;
  sendMessage: (text: string) => boolean;
  sendTyping: (isTyping: boolean) => void;
  leaveChat: () => void;
  reportChat: (reason: string, details: string) => void;
  resetToIdle: () => void;
  clearChatError: () => void;
}

function makeSystemMessage(text: string): ChatMessage {
  return {
    id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    sender: 'system',
    text,
    timestamp: Date.now(),
  };
}

export function useStrangerSocket(): UseStrangerSocketReturn {
  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [serverUnavailable, setServerUnavailable] = useState<boolean>(false);
  const [onlineCount, setOnlineCount] = useState<number | null>(null);
  const [chatPhase, setChatPhase] = useState<ChatPhase>('idle');
  const [activeMatch, setActiveMatch] = useState<ActiveMatchInfo | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [partnerTyping, setPartnerTyping] = useState<boolean>(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [reportConfirmation, setReportConfirmation] = useState<string | null>(null);
  const [endReason, setEndReason] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const wsHandshakeTimerRef = useRef<number | null>(null);
  const wsKeepaliveTimerRef = useRef<number | null>(null);
  const transportModeRef = useRef<'ws' | 'http'>('ws');
  const httpSessionRef = useRef<{ clientId: string; sessionSecret: string } | null>(null);
  const httpPollAbortRef = useRef<AbortController | null>(null);
  const httpLoopRunningRef = useRef<boolean>(false);

  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const pendingPayloadRef = useRef<Record<string, unknown> | null>(null);
  const activeQueueSearchRef = useRef<{ scope: MatchScope; topic: string } | null>(null);
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef<boolean>(true);

  const handleServerEvent = useCallback((data: Record<string, unknown>) => {
    if (!mountedRef.current) return;
    const type = typeof data.type === 'string' ? data.type : '';

    switch (type) {
      case 'session:init':
      case 'stats:update':
      case 'pong': {
        if (typeof data.onlineCount === 'number') {
          setOnlineCount(data.onlineCount);
        }
        break;
      }

      case 'queue:waiting': {
        setChatPhase('waiting');
        setActiveMatch(null);
        setMessages([]);
        setPartnerTyping(false);
        setEndReason(null);
        setReportConfirmation(null);
        setChatError(null);
        break;
      }

      case 'queue:left': {
        activeQueueSearchRef.current = null;
        setChatPhase('idle');
        break;
      }

      case 'match:found': {
        const roomId = typeof data.roomId === 'string' ? data.roomId : '';
        const scope: MatchScope = data.scope === 'open' ? 'open' : 'campus';
        const topic = typeof data.topic === 'string' ? data.topic : '';

        activeQueueSearchRef.current = null;
        seenMessageIdsRef.current.clear();
        setChatError(null);
        setReportConfirmation(null);
        setEndReason(null);
        setPartnerTyping(false);
        setActiveMatch({ roomId, scope, topic });
        setChatPhase('connected');

        const intro = topic
          ? `Connected to a stranger interested in "${topic}". Say hi!`
          : scope === 'campus'
            ? 'Connected to a Leading University stranger. Say hi!'
            : 'Connected to a random stranger. Say hi!';
        setMessages([makeSystemMessage(intro)]);
        break;
      }

      case 'chat:message': {
        const id = typeof data.id === 'string' ? data.id : '';
        const sender: 'you' | 'stranger' = data.sender === 'you' ? 'you' : 'stranger';
        const text = typeof data.text === 'string' ? data.text : '';
        const timestamp = typeof data.timestamp === 'number' ? data.timestamp : Date.now();
        const clientMsgId = typeof data.clientMsgId === 'string' ? data.clientMsgId : undefined;

        if (!id || seenMessageIdsRef.current.has(id)) return;
        seenMessageIdsRef.current.add(id);
        if (seenMessageIdsRef.current.size > 500) {
          const firstId = seenMessageIdsRef.current.values().next().value;
          if (firstId) seenMessageIdsRef.current.delete(firstId);
        }

        if (sender === 'stranger') {
          setPartnerTyping(false);
        }

        setMessages((prev) => {
          if (clientMsgId) {
            const existingIdx = prev.findIndex((m) => m.clientMsgId === clientMsgId);
            if (existingIdx !== -1) {
              const copy = [...prev];
              copy[existingIdx] = { id, sender, text, timestamp, clientMsgId };
              return copy;
            }
          }
          const next = [...prev, { id, sender, text, timestamp, clientMsgId }];
          return next.length > 250 ? next.slice(next.length - 250) : next;
        });
        break;
      }

      case 'chat:typing': {
        setPartnerTyping(Boolean(data.isTyping));
        break;
      }

      case 'chat:partner_left': {
        const reason = data.reason === 'disconnected' ? 'disconnected' : 'left';
        const msg =
          reason === 'disconnected'
            ? 'Stranger disconnected. This chat has been cleared.'
            : 'Stranger has left the chat. This chat has been cleared.';
        setPartnerTyping(false);
        setChatPhase('ended');
        setEndReason(reason);
        setMessages((prev) => [...prev, makeSystemMessage(msg)]);
        break;
      }

      case 'chat:ended': {
        setPartnerTyping(false);
        setChatPhase('ended');
        setEndReason('you_left');
        setMessages((prev) => [
          ...prev,
          makeSystemMessage('You left the chat. No conversation history was saved.'),
        ]);
        break;
      }

      case 'chat:reported': {
        const reportId = typeof data.reportId === 'string' ? data.reportId : 'submitted';
        setPartnerTyping(false);
        setChatPhase('ended');
        setEndReason('reported');
        setReportConfirmation(`Report ${reportId} submitted for safety review. Chat ended.`);
        setMessages((prev) => [
          ...prev,
          makeSystemMessage('Report submitted. This session has ended.'),
        ]);
        break;
      }

      case 'chat:error':
      case 'error': {
        setChatError(typeof data.message === 'string' ? data.message : 'Something went wrong.');
        break;
      }

      default:
        break;
    }
  }, []);

  const createHttpSession = useCallback(async (): Promise<{
    clientId: string;
    sessionSecret: string;
  } | null> => {
    try {
      const res = await fetch('/api/rt/session', { method: 'POST', cache: 'no-store' });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        return null;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        clientId?: string;
        sessionSecret?: string;
        onlineCount?: number;
      };
      if (!data.ok || !data.clientId || !data.sessionSecret) {
        return null;
      }
      const session = { clientId: data.clientId, sessionSecret: data.sessionSecret };
      httpSessionRef.current = session;
      setServerUnavailable(false);
      setWsStatus('connected');
      if (typeof data.onlineCount === 'number') {
        setOnlineCount(data.onlineCount);
      }
      return session;
    } catch {
      return null;
    }
  }, []);

  const sendViaHttp = useCallback(
    async (payload: Record<string, unknown>, retried = false): Promise<boolean> => {
      let session = httpSessionRef.current;
      if (!session) {
        session = await createHttpSession();
        if (!session) return false;
      }

      try {
        const res = await fetch('/api/rt/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientId: session.clientId,
            sessionSecret: session.sessionSecret,
            payload,
          }),
        });

        if (res.status === 401 && !retried) {
          httpSessionRef.current = null;
          const renewed = await createHttpSession();
          if (renewed) {
            return sendViaHttp(payload, true);
          }
          return false;
        }

        if (!res.ok) return false;
        const data = (await res.json()) as {
          events?: Record<string, unknown>[];
          onlineCount?: number;
        };
        if (typeof data.onlineCount === 'number') {
          setOnlineCount(data.onlineCount);
        }
        if (Array.isArray(data.events)) {
          for (const ev of data.events) {
            handleServerEvent(ev);
          }
        }
        return true;
      } catch {
        return false;
      }
    },
    [createHttpSession, handleServerEvent],
  );

  const startHttpFallback = useCallback(async () => {
    if (!mountedRef.current || httpLoopRunningRef.current) return;
    transportModeRef.current = 'http';
    httpLoopRunningRef.current = true;

    try {
      while (mountedRef.current && transportModeRef.current === 'http') {
        if (!httpSessionRef.current) {
          const created = await createHttpSession();
          if (!created) {
            if (!mountedRef.current) break;
            setServerUnavailable(true);
            setWsStatus('disconnected');
            setOnlineCount(null);
            await new Promise((r) => setTimeout(r, 4000));
            continue;
          }

          if (pendingPayloadRef.current) {
            const queued = pendingPayloadRef.current;
            pendingPayloadRef.current = null;
            await sendViaHttp(queued);
          } else if (activeQueueSearchRef.current) {
            await sendViaHttp({
              type: 'queue:join',
              scope: activeQueueSearchRef.current.scope,
              topic: activeQueueSearchRef.current.topic,
            });
          }
        }

        const session = httpSessionRef.current;
        if (!session) continue;

        const controller = new AbortController();
        httpPollAbortRef.current = controller;
        try {
          const pollUrl = `/api/rt/poll?clientId=${encodeURIComponent(session.clientId)}&sessionSecret=${encodeURIComponent(session.sessionSecret)}`;
          const pollRes = await fetch(pollUrl, {
            signal: controller.signal,
            cache: 'no-store',
          });

          if (pollRes.status === 401) {
            httpSessionRef.current = null;
            setWsStatus('reconnecting');
            continue;
          }

          if (!pollRes.ok) {
            setWsStatus('reconnecting');
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }

          setServerUnavailable(false);
          setWsStatus('connected');
          const pollData = (await pollRes.json()) as {
            events?: Record<string, unknown>[];
            onlineCount?: number;
          };
          if (typeof pollData.onlineCount === 'number') {
            setOnlineCount(pollData.onlineCount);
          }
          if (Array.isArray(pollData.events)) {
            for (const ev of pollData.events) {
              handleServerEvent(ev);
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            break;
          }
          setWsStatus('reconnecting');
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    } finally {
      httpLoopRunningRef.current = false;
    }
  }, [createHttpSession, handleServerEvent, sendViaHttp]);

  const sendRaw = useCallback(
    (payload: Record<string, unknown>): boolean => {
      if (transportModeRef.current === 'http') {
        if (!httpSessionRef.current) return false;
        void sendViaHttp(payload);
        return true;
      }
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        return false;
      }
      ws.send(JSON.stringify(payload));
      return true;
    },
    [sendViaHttp],
  );

  const connect = useCallback(() => {
    if (!mountedRef.current) return;
    if (transportModeRef.current === 'http') return;
    if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    let didOpen = false;

    if (wsHandshakeTimerRef.current !== null) {
      window.clearTimeout(wsHandshakeTimerRef.current);
    }
    wsHandshakeTimerRef.current = window.setTimeout(() => {
      if (!didOpen && ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch {
          // Ignore
        }
        void startHttpFallback();
      }
    }, 2500);

    ws.onopen = () => {
      if (wsHandshakeTimerRef.current !== null) {
        window.clearTimeout(wsHandshakeTimerRef.current);
        wsHandshakeTimerRef.current = null;
      }
      if (!mountedRef.current) {
        ws.close();
        return;
      }
      didOpen = true;
      reconnectAttemptRef.current = 0;
      setServerUnavailable(false);
      setWsStatus('connected');

      if (wsKeepaliveTimerRef.current !== null) {
        window.clearInterval(wsKeepaliveTimerRef.current);
      }
      wsKeepaliveTimerRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 15_000);

      if (pendingPayloadRef.current) {
        const queued = pendingPayloadRef.current;
        pendingPayloadRef.current = null;
        ws.send(JSON.stringify(queued));
      } else if (activeQueueSearchRef.current) {
        ws.send(
          JSON.stringify({
            type: 'queue:join',
            scope: activeQueueSearchRef.current.scope,
            topic: activeQueueSearchRef.current.topic,
          }),
        );
      }
    };

    ws.onmessage = (event) => {
      if (!mountedRef.current) return;
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      handleServerEvent(data);
    };

    ws.onclose = () => {
      if (wsHandshakeTimerRef.current !== null) {
        window.clearTimeout(wsHandshakeTimerRef.current);
        wsHandshakeTimerRef.current = null;
      }
      if (wsKeepaliveTimerRef.current !== null) {
        window.clearInterval(wsKeepaliveTimerRef.current);
        wsKeepaliveTimerRef.current = null;
      }
      if (!mountedRef.current) return;
      wsRef.current = null;

      if (!didOpen) {
        // Switch immediately to HTTP fallback if WS failed to connect
        void startHttpFallback();
        return;
      }

      setWsStatus('reconnecting');
      const baseDelay = Math.min(10_000, 500 * Math.pow(1.6, reconnectAttemptRef.current));
      const jitter = Math.floor(Math.random() * 500);
      reconnectAttemptRef.current += 1;
      reconnectTimerRef.current = window.setTimeout(() => {
        connect();
      }, baseDelay + jitter);
    };
  }, [handleServerEvent, startHttpFallback]);

  useEffect(() => {
    mountedRef.current = true;

    // Fetch initial stats immediately for instant valid onlineCount display
    const fetchStats = async () => {
      try {
        const res = await fetch('/api/stats', { cache: 'no-store' });
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as { onlineCount?: number };
          if (mountedRef.current && typeof data.onlineCount === 'number') {
            setOnlineCount((prev) => (prev === null ? data.onlineCount! : prev));
          }
        }
      } catch {
        // Handled by WS/HTTP transport state
      }
    };
    void fetchStats();

    connect();

    const handlePageHide = () => {
      if (httpSessionRef.current && navigator.sendBeacon) {
        const payload = JSON.stringify(httpSessionRef.current);
        navigator.sendBeacon('/api/rt/disconnect', new Blob([payload], { type: 'text/plain' }));
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // Ignore
        }
      }
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', handlePageHide);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsHandshakeTimerRef.current !== null) {
        window.clearTimeout(wsHandshakeTimerRef.current);
      }
      if (wsKeepaliveTimerRef.current !== null) {
        window.clearInterval(wsKeepaliveTimerRef.current);
      }
      if (httpPollAbortRef.current) {
        httpPollAbortRef.current.abort();
      }
      if (httpSessionRef.current) {
        const { clientId, sessionSecret } = httpSessionRef.current;
        httpSessionRef.current = null;
        void fetch('/api/rt/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId, sessionSecret }),
          keepalive: true,
        }).catch(() => {});
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect]);

  const sendOrQueue = useCallback(
    (payload: Record<string, unknown>) => {
      if (!sendRaw(payload)) {
        pendingPayloadRef.current = payload;
        if (transportModeRef.current === 'ws' && !wsRef.current) {
          connect();
        }
      }
    },
    [connect, sendRaw],
  );

  const joinQueue = useCallback(
    (scope: MatchScope, topic: string) => {
      activeQueueSearchRef.current = { scope, topic };
      setChatPhase('waiting');
      setActiveMatch(null);
      setMessages([]);
      setEndReason(null);
      setReportConfirmation(null);
      setChatError(null);
      sendOrQueue({ type: 'queue:join', scope, topic });
    },
    [sendOrQueue],
  );

  const leaveQueue = useCallback(() => {
    activeQueueSearchRef.current = null;
    pendingPayloadRef.current = null;
    sendRaw({ type: 'queue:leave' });
    setChatPhase('idle');
  }, [sendRaw]);

  const sendMessage = useCallback(
    (rawText: string): boolean => {
      const text = rawText.trim();
      if (!text || chatPhase !== 'connected') return false;
      const clientMsgId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const sent = sendRaw({ type: 'chat:message', text, clientMsgId });
      if (!sent) {
        setChatError('Connection lost. Trying to reconnect...');
        return false;
      }
      setMessages((prev) => {
        const next = [
          ...prev,
          {
            id: clientMsgId,
            clientMsgId,
            sender: 'you' as const,
            text,
            timestamp: Date.now(),
          },
        ];
        return next.length > 250 ? next.slice(next.length - 250) : next;
      });
      return true;
    },
    [chatPhase, sendRaw],
  );

  const sendTyping = useCallback(
    (isTyping: boolean) => {
      if (chatPhase !== 'connected') return;
      sendRaw({ type: 'chat:typing', isTyping });
    },
    [chatPhase, sendRaw],
  );

  const leaveChat = useCallback(() => {
    activeQueueSearchRef.current = null;
    sendRaw({ type: 'chat:leave' });
    setPartnerTyping(false);
  }, [sendRaw]);

  const reportChat = useCallback(
    (reason: string, details: string) => {
      activeQueueSearchRef.current = null;
      sendRaw({ type: 'chat:report', reason, details });
    },
    [sendRaw],
  );

  const resetToIdle = useCallback(() => {
    activeQueueSearchRef.current = null;
    pendingPayloadRef.current = null;
    setChatPhase('idle');
    setActiveMatch(null);
    setMessages([]);
    setPartnerTyping(false);
    setEndReason(null);
    setReportConfirmation(null);
    setChatError(null);
  }, []);

  const clearChatError = useCallback(() => setChatError(null), []);

  return {
    wsStatus,
    serverUnavailable,
    onlineCount,
    chatPhase,
    activeMatch,
    messages,
    partnerTyping,
    chatError,
    reportConfirmation,
    endReason,
    joinQueue,
    leaveQueue,
    sendMessage,
    sendTyping,
    leaveChat,
    reportChat,
    resetToIdle,
    clearChatError,
  };
}
