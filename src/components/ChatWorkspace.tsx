import { useEffect, useRef, useState } from 'react';
import {
  Flag,
  LogOut,
  RefreshCw,
  Send,
  ShieldAlert,
  SkipForward,
  X,
} from 'lucide-react';
import { LuLogo } from './LuLogo';
import type { WsStatus } from '../hooks/useStrangerSocket';
import type { ActiveMatchInfo, ChatMessage, ChatPhase, MatchScope } from '../types/chat';

interface ChatWorkspaceProps {
  wsStatus: WsStatus;
  serverUnavailable: boolean;
  chatPhase: ChatPhase;
  activeMatch: ActiveMatchInfo | null;
  messages: ChatMessage[];
  partnerTyping: boolean;
  onlineCount: number | null;
  selectedScope: MatchScope;
  selectedTopic: string;
  chatError: string | null;
  reportConfirmation: string | null;
  onCancelSearch: () => void;
  onBroadenSearch: () => void;
  onSendMessage: (text: string) => boolean;
  onSendTyping: (isTyping: boolean) => void;
  onLeaveChat: () => void;
  onSkipChat: () => void;
  onFindNew: () => void;
  onBackHome: () => void;
  onOpenReport: () => void;
  onDismissError: () => void;
}

function formatMessageTime(ts: number): string {
  const date = new Date(ts);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatWorkspace({
  wsStatus,
  serverUnavailable,
  chatPhase,
  activeMatch,
  messages,
  partnerTyping,
  onlineCount,
  selectedScope,
  selectedTopic,
  chatError,
  reportConfirmation,
  onCancelSearch,
  onBroadenSearch,
  onSendMessage,
  onSendTyping,
  onLeaveChat,
  onSkipChat,
  onFindNew,
  onBackHome,
  onOpenReport,
  onDismissError,
}: ChatWorkspaceProps) {
  const [draft, setDraft] = useState('');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [isSkipping, setIsSkipping] = useState(false);
  const [showBroadenHint, setShowBroadenHint] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const skipTimerRef = useRef<number | null>(null);
  const isTypingSentRef = useRef<boolean>(false);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, partnerTyping, chatPhase]);

  useEffect(() => {
    if (chatPhase === 'waiting') {
      setShowBroadenHint(false);
      const timer = window.setTimeout(() => setShowBroadenHint(true), 4000);
      return () => window.clearTimeout(timer);
    }
    setShowBroadenHint(false);
  }, [chatPhase, selectedScope, selectedTopic]);

  useEffect(() => {
    setIsSkipping(false);
    if (skipTimerRef.current !== null) {
      window.clearTimeout(skipTimerRef.current);
      skipTimerRef.current = null;
    }

    if (chatPhase === 'connected') {
      setConfirmLeave(false);
      setDraft('');
      inputRef.current?.focus();
    } else {
      setConfirmLeave(false);
      if (isTypingSentRef.current) {
        isTypingSentRef.current = false;
      }
    }
  }, [chatPhase]);

  useEffect(() => {
    return () => {
      if (skipTimerRef.current !== null) {
        window.clearTimeout(skipTimerRef.current);
      }
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!confirmLeave) return;
    const timer = window.setTimeout(() => setConfirmLeave(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmLeave]);

  const stopTypingSignal = () => {
    if (typingTimerRef.current !== null) {
      window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    if (isTypingSentRef.current) {
      isTypingSentRef.current = false;
      onSendTyping(false);
    }
  };

  const triggerSmoothTransition = (callback: () => void) => {
    if (isSkipping) return;
    setConfirmLeave(false);
    stopTypingSignal();
    setDraft('');
    setIsSkipping(true);
    skipTimerRef.current = window.setTimeout(() => {
      skipTimerRef.current = null;
      setIsSkipping(false);
      callback();
    }, 200);
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    if (chatPhase !== 'connected') return;

    if (value.trim().length > 0) {
      if (!isTypingSentRef.current) {
        isTypingSentRef.current = true;
        onSendTyping(true);
      }
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
      typingTimerRef.current = window.setTimeout(() => {
        isTypingSentRef.current = false;
        onSendTyping(false);
      }, 1600);
    } else {
      stopTypingSignal();
    }
  };

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed || chatPhase !== 'connected' || isSkipping) return;
    const sent = onSendMessage(trimmed);
    if (sent) {
      setDraft('');
      stopTypingSignal();
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  if (chatPhase === 'waiting') {
    const canBroaden = showBroadenHint && (selectedScope === 'campus' || Boolean(selectedTopic));

    return (
      <section
        aria-live="polite"
        aria-label="Finding a stranger"
        className="animate-view-enter w-full max-w-[440px] bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-3xl p-8 shadow-[0_18px_50px_-12px_rgba(12,35,28,0.08)] flex flex-col items-center text-center"
      >
        <div className="relative flex items-center justify-center w-32 h-32">
          <div
            className="absolute inset-0 rounded-3xl border-2 border-[#0b6e4f]/30 dark:border-[#138a63]/40 animate-radar-ring"
            aria-hidden="true"
          />
          <div
            className="absolute inset-0 rounded-3xl border-2 border-[#0b6e4f]/20 dark:border-[#138a63]/30 animate-radar-ring [animation-delay:0.85s]"
            aria-hidden="true"
          />
          <div
            className="absolute inset-1 rounded-3xl bg-[#0b6e4f]/10 dark:bg-[#138a63]/20 animate-pulse"
            aria-hidden="true"
          />
          <div className="relative z-10">
            <LuLogo size="lg" />
          </div>
        </div>

        <h1 className="mt-6 font-display text-xl font-bold text-[#0b3b2c] dark:text-[#f0f7f4]">
          {serverUnavailable
            ? 'Match server unreachable'
            : wsStatus === 'connected'
              ? 'Looking for a stranger...'
              : 'Connecting to match server...'}
        </h1>

        <p className="mt-2 text-sm text-[#526962] dark:text-[#9cb2ab]">
          {selectedScope === 'campus' ? 'LU Campus matching' : 'Open matching'}
          {selectedTopic ? ` · Topic: ${selectedTopic}` : ''}
        </p>

        {serverUnavailable ? (
          <p className="mt-2 text-xs text-[#b91c1c] dark:text-[#f87171] max-w-[34ch]">
            Could not reach the real-time match service. Check your connection, retrying
            automatically...
          </p>
        ) : (
          onlineCount !== null && (
            <p className="mt-1.5 text-xs text-[#698079] dark:text-[#849b94] tabular-nums">
              {onlineCount.toLocaleString()} {onlineCount === 1 ? 'person' : 'people'} online now
            </p>
          )
        )}

        {chatError && (
          <p role="alert" className="mt-3 text-xs text-[#b91c1c] dark:text-[#f87171]">
            {chatError}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {canBroaden && !serverUnavailable && (
            <button
              type="button"
              onClick={onBroadenSearch}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0b6e4f] hover:bg-[#08583f] dark:bg-[#138a63] dark:hover:bg-[#169e72] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Try Open Match
            </button>
          )}
          <button
            type="button"
            onClick={onCancelSearch}
            className="min-h-[44px] px-6 py-2.5 rounded-xl border border-[#cfd9d6] dark:border-[#263430] text-sm font-medium text-[#2c443d] dark:text-[#c7d6d1] hover:bg-[#f2f6f5] dark:hover:bg-[#192320] transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Anonymous chat room"
      className={`${
        isSkipping ? 'animate-skip-out pointer-events-none' : 'animate-view-enter'
      } w-full max-w-[760px] h-[calc(100dvh-5.5rem)] sm:h-[min(700px,calc(100dvh-6rem))] bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-3xl shadow-[0_18px_50px_-12px_rgba(12,35,28,0.08)] dark:shadow-[0_20px_50px_-12px_rgba(0,0,0,0.5)] flex flex-col overflow-hidden`}
    >
      {/* Chat Header */}
      <header className="px-4 sm:px-5 py-3 border-b border-[#e5ece9] dark:border-[#1f2b28] flex items-center justify-between gap-3 shrink-0 bg-white/95 dark:bg-[#121918]/95">
        <div className="flex items-center gap-3 min-w-0">
          <LuLogo size="sm" />
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold text-[#0b3b2c] dark:text-[#f0f7f4] truncate">
              Stranger
            </h1>
            <p className="text-xs text-[#526962] dark:text-[#9cb2ab] truncate">
              {chatPhase === 'connected'
                ? partnerTyping
                  ? 'Typing...'
                  : activeMatch?.topic
                    ? `Connected · ${activeMatch.topic}`
                    : 'Connected · Zero history'
                : 'Chat ended'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!reportConfirmation && (
            <button
              type="button"
              onClick={onOpenReport}
              disabled={isSkipping}
              aria-label="Report stranger"
              className="min-h-[40px] px-3 rounded-xl border border-[#e2e8e6] dark:border-[#263430] text-xs font-medium text-[#526962] dark:text-[#a8bdb6] hover:text-[#b91c1c] dark:hover:text-[#f87171] hover:border-[#fca5a5] dark:hover:border-[#7f1d1d] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Flag className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Report</span>
            </button>
          )}

          {chatPhase === 'connected' ? (
            <>
              <button
                type="button"
                onClick={() => triggerSmoothTransition(onSkipChat)}
                disabled={isSkipping}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#0b6e4f] hover:bg-[#08583f] active:scale-[0.97] dark:bg-[#138a63] dark:hover:bg-[#169e72] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Skip</span>
              </button>

              <button
                type="button"
                disabled={isSkipping}
                onClick={() => {
                  if (!confirmLeave) {
                    setConfirmLeave(true);
                  } else {
                    setConfirmLeave(false);
                    stopTypingSignal();
                    onLeaveChat();
                  }
                }}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  confirmLeave
                    ? 'bg-[#b91c1c] hover:bg-[#991b1b] text-white'
                    : 'bg-[#eef3f1] hover:bg-[#e1eae7] dark:bg-[#1c2623] dark:hover:bg-[#24322e] text-[#1c332c] dark:text-[#e1ece8]'
                }`}
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{confirmLeave ? 'Sure? Leave' : 'Leave'}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => triggerSmoothTransition(onFindNew)}
              disabled={isSkipping}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#0b6e4f] hover:bg-[#08583f] active:scale-[0.97] dark:bg-[#138a63] dark:hover:bg-[#169e72] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New chat</span>
            </button>
          )}
        </div>
      </header>

      {/* Error / Report Notification Banner */}
      {(chatError || reportConfirmation) && (
        <div
          role="status"
          className={`px-4 py-2.5 text-xs flex items-center justify-between gap-2 border-b ${
            reportConfirmation
              ? 'bg-[#ecfdf5] dark:bg-[#0e2920] text-[#065f46] dark:text-[#6ee7b7] border-[#a7f3d0] dark:border-[#14533e]'
              : 'bg-[#fef2f2] dark:bg-[#2b1414] text-[#991b1b] dark:text-[#fca5a5] border-[#fecaca] dark:border-[#5c1f1f]'
          }`}
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{reportConfirmation || chatError}</span>
          </div>
          {chatError && (
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss error"
              className="p-1 rounded hover:bg-black/5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Messages Feed */}
      <div
        data-testid="chat-messages"
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3 bg-[#f9fbfa] dark:bg-[#0e1413]"
      >
        {messages.map((msg) => {
          if (msg.sender === 'system') {
            return (
              <div key={msg.id} className="animate-msg-in py-1.5 flex justify-center">
                <p className="text-xs text-center text-[#5c736c] dark:text-[#8ea39c] max-w-md px-3">
                  {msg.text}
                </p>
              </div>
            );
          }

          const isYou = msg.sender === 'you';
          return (
            <div
              key={msg.id}
              className={`animate-msg-in flex flex-col ${isYou ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[82%] sm:max-w-[72%] rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words ${
                  isYou
                    ? 'bg-[#0b6e4f] dark:bg-[#138a63] text-white rounded-br-md'
                    : 'bg-white dark:bg-[#18221f] border border-[#dfe7e4] dark:border-[#24322e] text-[#102620] dark:text-[#ecf3f0] rounded-bl-md'
                }`}
              >
                {msg.text}
              </div>
              <span className="mt-1 px-1 text-[11px] text-[#748a83] dark:text-[#7c928b] tabular-nums">
                {isYou ? 'You' : 'Stranger'} · {formatMessageTime(msg.timestamp)}
              </span>
            </div>
          );
        })}

        {partnerTyping && chatPhase === 'connected' && (
          <div className="animate-msg-in flex items-start">
            <div className="bg-white dark:bg-[#18221f] border border-[#dfe7e4] dark:border-[#24322e] rounded-2xl rounded-bl-md px-4 py-2.5 text-xs text-[#526962] dark:text-[#9cb2ab]">
              Stranger is typing...
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Bottom Composer or Ended Actions */}
      {chatPhase === 'connected' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="p-3 sm:p-4 border-t border-[#e5ece9] dark:border-[#1f2b28] bg-white dark:bg-[#121918] flex items-end gap-2.5 shrink-0"
        >
          <label htmlFor="chat-message-input" className="sr-only">
            Type a message
          </label>
          <textarea
            ref={inputRef}
            id="chat-message-input"
            rows={1}
            maxLength={1000}
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a message..."
            className="flex-1 min-h-[44px] max-h-28 resize-none px-4 py-2.5 rounded-2xl border border-[#d6e0dd] dark:border-[#283632] bg-[#f7faf9] dark:bg-[#0e1513] text-[15px] text-[#0f241e] dark:text-[#eef4f2] placeholder:text-[#7d938c] focus:outline-none focus:border-[#0b6e4f] dark:focus:border-[#138a63]"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send message"
            className="min-h-[44px] min-w-[44px] px-4 rounded-2xl bg-[#0b6e4f] hover:bg-[#08583f] dark:bg-[#138a63] dark:hover:bg-[#169e72] disabled:bg-[#a6ccc0] dark:disabled:bg-[#1d483b] text-white inline-flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
          >
            <Send className="w-[18px] h-[18px]" aria-hidden="true" />
          </button>
        </form>
      ) : (
        <div className="p-4 border-t border-[#e5ece9] dark:border-[#1f2b28] bg-white dark:bg-[#121918] flex flex-wrap items-center justify-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => triggerSmoothTransition(onFindNew)}
            disabled={isSkipping}
            className="min-h-[44px] px-6 py-2.5 rounded-2xl bg-[#0b6e4f] hover:bg-[#08583f] active:scale-[0.98] dark:bg-[#138a63] dark:hover:bg-[#169e72] text-white font-display font-semibold text-sm inline-flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Find a new stranger</span>
          </button>
          <button
            type="button"
            onClick={onBackHome}
            disabled={isSkipping}
            className="min-h-[44px] px-5 py-2.5 rounded-2xl border border-[#cfd9d6] dark:border-[#263430] text-sm font-medium text-[#2c443d] dark:text-[#c7d6d1] hover:bg-[#f2f6f5] dark:hover:bg-[#192320] transition-colors cursor-pointer disabled:opacity-60"
          >
            Back to home
          </button>
        </div>
      )}
    </section>
  );
}
