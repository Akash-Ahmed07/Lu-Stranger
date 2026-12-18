import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  makeSafeId,
  OperationType,
  testConnection,
} from '../firebase';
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

interface QueueCandidate {
  sessionId: string;
  scope: MatchScope;
  topic: string;
  enqueuedAtMs: number;
}

const PRESENCE_STALE_MS = 45_000;
const PRESENCE_HEARTBEAT_MS = 18_000;
const QUEUE_STALE_MS = 90_000;
const FALLBACK_WAIT_MS = 3_000;

function normalizeTopic(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 24);
}

function makeSystemMessage(text: string): ChatMessage {
  return {
    id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    sender: 'system',
    text,
    timestamp: Date.now(),
  };
}

function pickBestCandidate(
  candidates: QueueCandidate[],
  myScope: MatchScope,
  myTopic: string,
  myEnqueuedAtMs: number,
  now: number,
): QueueCandidate | null {
  if (candidates.length === 0) return null;

  // 1. Exact scope + exact topic
  if (myTopic) {
    const exact = candidates.find((c) => c.scope === myScope && c.topic === myTopic);
    if (exact) return exact;
    // 2. Same scope untagged
    const sameUntagged = candidates.find((c) => c.scope === myScope && !c.topic);
    if (sameUntagged) return sameUntagged;
  } else {
    // 1. Same scope untagged
    const sameUntagged = candidates.find((c) => c.scope === myScope && !c.topic);
    if (sameUntagged) return sameUntagged;
    // 2. Any in same scope
    const sameAny = candidates.find((c) => c.scope === myScope);
    if (sameAny) return sameAny;
    // 3. Open Match also immediately matches untagged campus users
    if (myScope === 'open') {
      const campusUntagged = candidates.find((c) => c.scope === 'campus' && !c.topic);
      if (campusUntagged) return campusUntagged;
    }
  }

  // 4. Progressive fallback: anyone waiting >= 3s (or if we have waited >= 3s)
  const iWaited = now - myEnqueuedAtMs >= FALLBACK_WAIT_MS;
  const fallback = candidates.find(
    (c) => iWaited || now - c.enqueuedAtMs >= FALLBACK_WAIT_MS,
  );
  return fallback ?? null;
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

  const sessionIdRef = useRef<string>(makeSafeId('ses'));
  const mountedRef = useRef<boolean>(true);
  const chatPhaseRef = useRef<ChatPhase>('idle');
  const activeRoomRef = useRef<{ roomId: string; role: 'A' | 'B' } | null>(null);
  const introMessageRef = useRef<ChatMessage | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const presenceDocsRef = useRef<Array<{ id: string; lastSeenMs: number }>>([]);

  const queueUnsubRef = useRef<(() => void) | null>(null);
  const roomUnsubRef = useRef<(() => void) | null>(null);
  const messagesUnsubRef = useRef<(() => void) | null>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const searchInfoRef = useRef<{ scope: MatchScope; topic: string; enqueuedAtMs: number } | null>(null);

  useEffect(() => {
    chatPhaseRef.current = chatPhase;
  }, [chatPhase]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const stopQueueListeners = useCallback(() => {
    if (queueUnsubRef.current) {
      queueUnsubRef.current();
      queueUnsubRef.current = null;
    }
    if (fallbackTimerRef.current !== null) {
      window.clearInterval(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const stopRoomListeners = useCallback(() => {
    if (roomUnsubRef.current) {
      roomUnsubRef.current();
      roomUnsubRef.current = null;
    }
    if (messagesUnsubRef.current) {
      messagesUnsubRef.current();
      messagesUnsubRef.current = null;
    }
  }, []);

  const purgeRoomDocs = useCallback(async (roomId: string) => {
    try {
      const msgSnap = await getDocs(query(collection(db, 'rooms', roomId, 'messages'), limit(250)));
      if (!msgSnap.empty) {
        const batch = writeBatch(db);
        for (const d of msgSnap.docs) {
          batch.delete(d.ref);
        }
        await batch.commit();
      }
      await deleteDoc(doc(db, 'rooms', roomId));
    } catch {
      // Partner may have already deleted the room
    }
  }, []);

  const attachRoom = useCallback(
    (roomId: string, scope: MatchScope, topic: string, initialRole: 'A' | 'B') => {
      if (!mountedRef.current) return;
      stopQueueListeners();
      stopRoomListeners();

      const sessionId = sessionIdRef.current;
      activeRoomRef.current = { roomId, role: initialRole };

      const introText = topic
        ? `Connected to a stranger interested in "${topic}". Say hi!`
        : scope === 'campus'
          ? 'Connected to a Leading University stranger. Say hi!'
          : 'Connected to a random stranger. Say hi!';
      const introMsg = makeSystemMessage(introText);
      introMessageRef.current = introMsg;

      setChatError(null);
      setReportConfirmation(null);
      setEndReason(null);
      setPartnerTyping(false);
      setActiveMatch({ roomId, scope, topic });
      setMessages([introMsg]);
      setChatPhase('connected');

      let endedHandled = false;

      roomUnsubRef.current = onSnapshot(
        doc(db, 'rooms', roomId),
        (snap) => {
          if (!mountedRef.current) return;
          if (!snap.exists()) {
            if (!endedHandled && chatPhaseRef.current === 'connected') {
              endedHandled = true;
              setPartnerTyping(false);
              setChatPhase('ended');
              setEndReason('left');
              setMessages((prev) => [
                ...prev,
                makeSystemMessage('Stranger has left the chat. This chat has been cleared.'),
              ]);
              stopRoomListeners();
              activeRoomRef.current = null;
            }
            return;
          }

          const data = snap.data() as {
            participantA?: string;
            participantB?: string;
            status?: string;
            leftBy?: string;
            typingA?: boolean;
            typingB?: boolean;
            scope?: MatchScope;
            topic?: string;
          };

          const myRole: 'A' | 'B' = data.participantA === sessionId ? 'A' : 'B';
          if (activeRoomRef.current) {
            activeRoomRef.current.role = myRole;
          }
          setPartnerTyping(myRole === 'A' ? Boolean(data.typingB) : Boolean(data.typingA));

          if (data.status === 'ended' && !endedHandled) {
            endedHandled = true;
            setPartnerTyping(false);
            setChatPhase('ended');
            stopRoomListeners();
            activeRoomRef.current = null;

            if (data.leftBy && data.leftBy !== sessionId) {
              setEndReason('left');
              setMessages((prev) => [
                ...prev,
                makeSystemMessage('Stranger has left the chat. This chat has been cleared.'),
              ]);
              // Both participants have now observed end -> purge room & messages completely
              void purgeRoomDocs(roomId);
            }
          }
        },
        (error) => {
          if (!mountedRef.current) return;
          handleFirestoreError(error, OperationType.GET, `rooms/${roomId}`);
        },
      );

      messagesUnsubRef.current = onSnapshot(
        query(collection(db, 'rooms', roomId, 'messages'), orderBy('createdAtMs', 'asc'), limit(250)),
        (snapshot) => {
          if (!mountedRef.current) return;
          const liveMessages: ChatMessage[] = snapshot.docs.map((d) => {
            const m = d.data() as {
              id?: string;
              senderId?: string;
              text?: string;
              createdAtMs?: number;
              clientMsgId?: string;
            };
            return {
              id: m.id || d.id,
              sender: m.senderId === sessionId ? ('you' as const) : ('stranger' as const),
              text: m.text || '',
              timestamp: typeof m.createdAtMs === 'number' ? m.createdAtMs : Date.now(),
              clientMsgId: m.clientMsgId || undefined,
            };
          });

          setMessages((prev) => {
            const systemMessages = prev.filter((msg) => msg.sender === 'system');
            const intro = introMessageRef.current ? [introMessageRef.current] : [];
            const trailingSystem = systemMessages.filter((msg) => msg.id !== introMessageRef.current?.id);
            return [...intro, ...liveMessages, ...trailingSystem];
          });
        },
        (error) => {
          if (!mountedRef.current) return;
          handleFirestoreError(error, OperationType.LIST, `rooms/${roomId}/messages`);
        },
      );
    },
    [purgeRoomDocs, stopQueueListeners, stopRoomListeners],
  );

  // Presence & connection lifecycle
  useEffect(() => {
    mountedRef.current = true;
    const sessionId = sessionIdRef.current;
    const presenceRef = doc(db, 'presence', sessionId);

    const recomputeOnlineCount = () => {
      const cutoff = Date.now() - PRESENCE_STALE_MS;
      const active = presenceDocsRef.current.filter((d) => d.lastSeenMs >= cutoff).length;
      setOnlineCount(Math.max(1, active));
    };

    const writePresence = async () => {
      try {
        await setDoc(presenceRef, {
          sessionId,
          active: true,
          lastSeenMs: Date.now(),
          updatedAt: serverTimestamp(),
        });
        if (mountedRef.current) {
          setServerUnavailable(false);
          setWsStatus('connected');
        }
      } catch (error) {
        if (mountedRef.current) {
          setWsStatus('reconnecting');
        }
        handleFirestoreError(error, OperationType.WRITE, `presence/${sessionId}`);
      }
    };

    void testConnection().then((ok) => {
      if (!ok && mountedRef.current) {
        setServerUnavailable(true);
        setWsStatus('disconnected');
      }
    });

    void writePresence();

    const heartbeatTimer = window.setInterval(() => {
      void writePresence();
    }, PRESENCE_HEARTBEAT_MS);

    const staleRecomputeTimer = window.setInterval(() => {
      if (presenceDocsRef.current.length > 0) {
        recomputeOnlineCount();
      }
    }, 10_000);

    const presenceQuery = query(
      collection(db, 'presence'),
      where('active', '==', true),
      limit(100),
    );

    const unsubPresence = onSnapshot(
      presenceQuery,
      (snapshot) => {
        if (!mountedRef.current) return;
        presenceDocsRef.current = snapshot.docs.map((d) => ({
          id: d.id,
          lastSeenMs: Number((d.data() as { lastSeenMs?: number }).lastSeenMs || 0),
        }));
        setServerUnavailable(false);
        setWsStatus('connected');
        recomputeOnlineCount();
      },
      (error) => {
        if (!mountedRef.current) return;
        handleFirestoreError(error, OperationType.LIST, 'presence');
      },
    );

    const cleanupOnExit = () => {
      void deleteDoc(presenceRef).catch(() => {});
      void deleteDoc(doc(db, 'queue', sessionId)).catch(() => {});
      if (activeRoomRef.current) {
        const { roomId } = activeRoomRef.current;
        void updateDoc(doc(db, 'rooms', roomId), {
          status: 'ended',
          leftBy: sessionId,
          typingA: false,
          typingB: false,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    };

    window.addEventListener('pagehide', cleanupOnExit);

    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', cleanupOnExit);
      window.clearInterval(heartbeatTimer);
      window.clearInterval(staleRecomputeTimer);
      unsubPresence();
      stopQueueListeners();
      stopRoomListeners();
      cleanupOnExit();
    };
  }, [stopQueueListeners, stopRoomListeners]);

  const tryClaimCandidate = useCallback(
    async (
      candidate: QueueCandidate,
      myScope: MatchScope,
      myTopic: string,
      alsoUpdateMyTicket: boolean,
    ): Promise<{ roomId: string; scope: MatchScope; topic: string } | null> => {
      const sessionId = sessionIdRef.current;
      const roomId = makeSafeId('room');
      const effectiveScope: MatchScope = candidate.scope === myScope ? myScope : 'open';
      const effectiveTopic = myTopic && myTopic === candidate.topic ? myTopic : '';

      try {
        const matched = await runTransaction(db, async (tx) => {
          const partnerRef = doc(db, 'queue', candidate.sessionId);
          const partnerSnap = await tx.get(partnerRef);
          if (!partnerSnap.exists() || partnerSnap.data().status !== 'waiting') {
            return false;
          }

          if (alsoUpdateMyTicket) {
            const myRef = doc(db, 'queue', sessionId);
            const mySnap = await tx.get(myRef);
            if (!mySnap.exists() || mySnap.data().status !== 'waiting') {
              return false;
            }
            tx.update(myRef, {
              status: 'matched',
              roomId,
              updatedAt: serverTimestamp(),
            });
          }

          tx.set(doc(db, 'rooms', roomId), {
            roomId,
            participantA: candidate.sessionId,
            participantB: sessionId,
            scope: effectiveScope,
            topic: effectiveTopic,
            status: 'active',
            leftBy: '',
            typingA: false,
            typingB: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.update(partnerRef, {
            status: 'matched',
            roomId,
            updatedAt: serverTimestamp(),
          });

          return true;
        });

        if (matched) {
          return { roomId, scope: effectiveScope, topic: effectiveTopic };
        }
        return null;
      } catch {
        return null;
      }
    },
    [],
  );

  const fetchWaitingCandidates = useCallback(async (): Promise<QueueCandidate[]> => {
    const sessionId = sessionIdRef.current;
    const now = Date.now();
    try {
      const snap = await getDocs(
        query(collection(db, 'queue'), where('status', '==', 'waiting'), limit(25)),
      );
      const list: QueueCandidate[] = [];
      for (const d of snap.docs) {
        if (d.id === sessionId) continue;
        const data = d.data() as {
          sessionId?: string;
          scope?: MatchScope;
          topic?: string;
          enqueuedAtMs?: number;
        };
        const enqueuedAtMs = Number(data.enqueuedAtMs || 0);
        if (now - enqueuedAtMs > QUEUE_STALE_MS) continue;
        list.push({
          sessionId: data.sessionId || d.id,
          scope: data.scope === 'campus' ? 'campus' : 'open',
          topic: data.topic || '',
          enqueuedAtMs,
        });
      }
      return list;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'queue');
    }
  }, []);

  const joinQueue = useCallback(
    (scope: MatchScope, rawTopic: string) => {
      const sessionId = sessionIdRef.current;
      const topic = normalizeTopic(rawTopic);
      const enqueuedAtMs = Date.now();

      stopQueueListeners();
      stopRoomListeners();
      activeRoomRef.current = null;
      searchInfoRef.current = { scope, topic, enqueuedAtMs };

      setChatPhase('waiting');
      setActiveMatch(null);
      setMessages([]);
      setPartnerTyping(false);
      setEndReason(null);
      setReportConfirmation(null);
      setChatError(null);

      void (async () => {
        try {
          await deleteDoc(doc(db, 'queue', sessionId)).catch(() => {});

          // Immediate search for waiting partners
          const candidates = await fetchWaitingCandidates();
          const now = Date.now();
          for (let attempt = 0; attempt < 3; attempt++) {
            const best = pickBestCandidate(candidates, scope, topic, enqueuedAtMs, now);
            if (!best) break;
            const claimed = await tryClaimCandidate(best, scope, topic, false);
            if (claimed) {
              if (!mountedRef.current || chatPhaseRef.current !== 'waiting') return;
              attachRoom(claimed.roomId, claimed.scope, claimed.topic, 'B');
              return;
            }
            const idx = candidates.findIndex((c) => c.sessionId === best.sessionId);
            if (idx !== -1) candidates.splice(idx, 1);
          }

          if (!mountedRef.current || chatPhaseRef.current !== 'waiting') return;

          // Enqueue self cleanly and listen for an incoming match
          const myQueueRef = doc(db, 'queue', sessionId);
          await setDoc(myQueueRef, {
            sessionId,
            scope,
            topic,
            status: 'waiting',
            roomId: '',
            enqueuedAtMs,
            updatedAt: serverTimestamp(),
          });

          if (!mountedRef.current || chatPhaseRef.current !== 'waiting') {
            await deleteDoc(myQueueRef).catch(() => {});
            return;
          }

          queueUnsubRef.current = onSnapshot(
            myQueueRef,
            (snap) => {
              if (!mountedRef.current || !snap.exists()) return;
              const data = snap.data() as {
                status?: string;
                roomId?: string;
                scope?: MatchScope;
                topic?: string;
              };
              if (data.status === 'matched' && data.roomId) {
                stopQueueListeners();
                void deleteDoc(myQueueRef).catch(() => {});
                attachRoom(data.roomId, data.scope === 'campus' ? 'campus' : 'open', data.topic || '', 'A');
              }
            },
            (error) => {
              if (!mountedRef.current) return;
              handleFirestoreError(error, OperationType.GET, `queue/${sessionId}`);
            },
          );

          // Progressive fallback check every 2 seconds while waiting
          fallbackTimerRef.current = window.setInterval(() => {
            void (async () => {
              if (!mountedRef.current || chatPhaseRef.current !== 'waiting') return;
              const waiting = await fetchWaitingCandidates();
              const checkNow = Date.now();
              const candidate = pickBestCandidate(waiting, scope, topic, enqueuedAtMs, checkNow);
              if (!candidate) return;

              // Deterministic tie-breaker prevents simultaneous collision
              const canInitiate =
                sessionId < candidate.sessionId || checkNow - candidate.enqueuedAtMs >= 5000;
              if (!canInitiate) return;

              const claimed = await tryClaimCandidate(candidate, scope, topic, true);
              if (claimed && mountedRef.current && chatPhaseRef.current === 'waiting') {
                stopQueueListeners();
                void deleteDoc(myQueueRef).catch(() => {});
                attachRoom(claimed.roomId, claimed.scope, claimed.topic, 'B');
              }
            })();
          }, 2_000);
        } catch (error) {
          if (!mountedRef.current) return;
          setChatError('Unable to join the matching queue. Retrying...');
          handleFirestoreError(error, OperationType.WRITE, `queue/${sessionId}`);
        }
      })();
    },
    [attachRoom, fetchWaitingCandidates, stopQueueListeners, stopRoomListeners, tryClaimCandidate],
  );

  const leaveQueue = useCallback(() => {
    const sessionId = sessionIdRef.current;
    searchInfoRef.current = null;
    stopQueueListeners();
    setChatPhase('idle');
    void deleteDoc(doc(db, 'queue', sessionId)).catch(() => {});
  }, [stopQueueListeners]);

  const sendMessage = useCallback(
    (rawText: string): boolean => {
      const text = rawText.trim().slice(0, 1000);
      const room = activeRoomRef.current;
      if (!text || chatPhaseRef.current !== 'connected' || !room) return false;

      const sessionId = sessionIdRef.current;
      const msgId = makeSafeId('msg');
      const clientMsgId = makeSafeId('tmp');

      void setDoc(doc(db, 'rooms', room.roomId, 'messages', msgId), {
        id: msgId,
        senderId: sessionId,
        text,
        clientMsgId,
        createdAtMs: Date.now(),
        createdAt: serverTimestamp(),
      }).catch((error) => {
        if (mountedRef.current) {
          setChatError('Message could not be sent.');
        }
        handleFirestoreError(
          error,
          OperationType.CREATE,
          `rooms/${room.roomId}/messages/${msgId}`,
        );
      });

      return true;
    },
    [],
  );

  const sendTyping = useCallback((isTyping: boolean) => {
    const room = activeRoomRef.current;
    if (chatPhaseRef.current !== 'connected' || !room) return;
    const field = room.role === 'A' ? 'typingA' : 'typingB';
    void updateDoc(doc(db, 'rooms', room.roomId), {
      [field]: isTyping,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }, []);

  const leaveChat = useCallback(() => {
    const room = activeRoomRef.current;
    const sessionId = sessionIdRef.current;
    stopRoomListeners();
    activeRoomRef.current = null;
    setPartnerTyping(false);
    setChatPhase('ended');
    setEndReason('you_left');
    setMessages((prev) => [
      ...prev,
      makeSystemMessage('You left the chat. No conversation history was saved.'),
    ]);

    if (room) {
      void updateDoc(doc(db, 'rooms', room.roomId), {
        status: 'ended',
        leftBy: sessionId,
        typingA: false,
        typingB: false,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }, [stopRoomListeners]);

  const reportChat = useCallback(
    (reason: string, details: string) => {
      const room = activeRoomRef.current;
      const sessionId = sessionIdRef.current;
      if (!room) return;

      const reportId = makeSafeId('rep');
      const transcript = messagesRef.current
        .filter((m) => m.sender === 'you' || m.sender === 'stranger')
        .slice(-250)
        .map((m) => ({
          senderRole: m.sender === 'you' ? 'reporter' : 'partner',
          text: m.text.slice(0, 1000),
          timestamp: m.timestamp,
        }));

      void (async () => {
        try {
          await setDoc(doc(db, 'reports', reportId), {
            reportId,
            roomId: room.roomId,
            reporterId: sessionId,
            reason: reason.trim().slice(0, 80) || 'Safety concern',
            details: details.trim().slice(0, 400),
            transcript,
            createdAt: serverTimestamp(),
          });

          stopRoomListeners();
          activeRoomRef.current = null;
          setPartnerTyping(false);
          setChatPhase('ended');
          setEndReason('reported');
          setReportConfirmation(`Report ${reportId} submitted for safety review. Chat ended.`);
          setMessages((prev) => [
            ...prev,
            makeSystemMessage('Report submitted. This session has ended.'),
          ]);

          await updateDoc(doc(db, 'rooms', room.roomId), {
            status: 'ended',
            leftBy: sessionId,
            typingA: false,
            typingB: false,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `reports/${reportId}`);
        }
      })();
    },
    [stopRoomListeners],
  );

  const resetToIdle = useCallback(() => {
    const sessionId = sessionIdRef.current;
    stopQueueListeners();
    stopRoomListeners();
    activeRoomRef.current = null;
    searchInfoRef.current = null;
    void deleteDoc(doc(db, 'queue', sessionId)).catch(() => {});
    setChatPhase('idle');
    setActiveMatch(null);
    setMessages([]);
    setPartnerTyping(false);
    setEndReason(null);
    setReportConfirmation(null);
    setChatError(null);
  }, [stopQueueListeners, stopRoomListeners]);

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
