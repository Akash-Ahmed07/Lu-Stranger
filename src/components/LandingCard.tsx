import { ArrowRight, Check, Lock, Users } from 'lucide-react';
import { LuLogo } from './LuLogo';
import type { WsStatus } from '../hooks/useStrangerSocket';

interface LandingCardProps {
  onlineCount: number;
  wsStatus: WsStatus;
  onStartClick: () => void;
  onOpenPrivateRoom: () => void;
}

export function LandingCard({
  onlineCount,
  wsStatus,
  onStartClick,
  onOpenPrivateRoom,
}: LandingCardProps) {
  return (
    <section
      aria-labelledby="landing-heading"
      className="w-full max-w-[440px] bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-3xl p-7 sm:p-9 shadow-[0_18px_50px_-12px_rgba(12,35,28,0.08)] dark:shadow-[0_20px_50px_-12px_rgba(0,0,0,0.45)] flex flex-col items-center text-center"
    >
      <LuLogo size="lg" />

      <p className="mt-4 text-sm font-semibold tracking-tight text-[#455c55] dark:text-[#97ada6]">
        LU Strangers
      </p>

      <h1
        id="landing-heading"
        className="mt-2 font-display text-[2rem] sm:text-[2.25rem] font-extrabold leading-[1.12] tracking-[-0.025em] text-[#0b3b2c] dark:text-[#f0f7f4] text-balance"
      >
        Talk to one random stranger.
      </h1>

      <p className="mt-2.5 text-[15px] text-[#526962] dark:text-[#9cb2ab]">
        Text only. No signup. Leading University anonymous pairing.
      </p>

      <div className="mt-4 inline-flex items-center gap-2 text-sm text-[#354c45] dark:text-[#b6c9c3]">
        {wsStatus === 'connected' ? (
          <span
            className="w-2 h-2 rounded-full bg-[#10b981] shrink-0"
            aria-hidden="true"
          />
        ) : (
          <span
            className="w-2 h-2 rounded-full bg-[#94a3b8] shrink-0"
            aria-hidden="true"
          />
        )}
        <span className="font-semibold tabular-nums text-[#0f241e] dark:text-[#eef4f2]">
          {onlineCount.toLocaleString()}
        </span>
        <span>{onlineCount === 1 ? 'stranger online now' : 'strangers online now'}</span>
      </div>

      <div className="mt-6 w-full flex items-center gap-2.5">
        <button
          type="button"
          onClick={onStartClick}
          className="flex-1 min-h-[48px] px-6 py-3 rounded-2xl bg-[#0b6e4f] hover:bg-[#08583f] active:scale-[0.99] dark:bg-[#138a63] dark:hover:bg-[#169e72] text-white font-display font-semibold text-[15px] inline-flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b6e4f]"
        >
          <span>Start chatting</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onOpenPrivateRoom}
          aria-label="Pair with a friend via room code"
          title="Pair with a friend via room code"
          className="min-h-[48px] min-w-[48px] rounded-2xl bg-[#0b6e4f]/10 hover:bg-[#0b6e4f]/18 dark:bg-[#138a63]/20 dark:hover:bg-[#138a63]/30 text-[#0b6e4f] dark:text-[#5ed3aa] inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b6e4f]"
        >
          <Users className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-7 pt-6 border-t border-[#e8eeec] dark:border-[#1f2b28] w-full flex flex-col items-center">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0b6e4f] dark:text-[#5ed3aa]">
          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Zero history</span>
        </div>

        <ul className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs text-[#3b524b] dark:text-[#a8bdb6]">
          <li className="inline-flex items-center gap-1">
            <Check className="w-3.5 h-3.5 text-[#0b6e4f] dark:text-[#5ed3aa]" aria-hidden="true" />
            <span>No signup, no profile</span>
          </li>
          <li className="inline-flex items-center gap-1">
            <Check className="w-3.5 h-3.5 text-[#0b6e4f] dark:text-[#5ed3aa]" aria-hidden="true" />
            <span>Chats are temporary</span>
          </li>
          <li className="inline-flex items-center gap-1">
            <Check className="w-3.5 h-3.5 text-[#0b6e4f] dark:text-[#5ed3aa]" aria-hidden="true" />
            <span>Deleted when you leave</span>
          </li>
        </ul>

        <p className="mt-3.5 text-xs leading-relaxed text-[#627871] dark:text-[#849b94] max-w-[36ch]">
          We keep no chat history: a chat is deleted as soon as you both leave it. Only a reported
          chat is kept for safety review. You must be 18 or older to use this site.
        </p>
      </div>
    </section>
  );
}
