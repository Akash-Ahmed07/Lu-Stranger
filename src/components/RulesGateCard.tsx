import { useState } from 'react';
import { ChevronLeft, Globe, GraduationCap } from 'lucide-react';
import type { InfoModalType, MatchScope } from '../types/chat';

interface RulesGateCardProps {
  initialScope: MatchScope;
  initialTopic: string;
  onBack: () => void;
  onAgreeAndStart: (scope: MatchScope, topic: string) => void;
  onOpenInfo: (type: Exclude<InfoModalType, null>) => void;
}

const COMMUNITY_RULES = [
  { label: 'Age 18', detail: 'You must be 18 or older. If you are younger, please leave.' },
  { label: 'Respect', detail: 'No harassment, threats, bullying, or hate speech.' },
  { label: 'Clean', detail: 'No sexual content. Do not send or ask for it.' },
  { label: 'Private', detail: 'Do not share phone numbers, links, or personal social media.' },
  { label: 'No ads', detail: 'No promoting, selling, or scams. Nothing illegal.' },
  { label: 'Humans only', detail: 'No bots or automated scripts chatting for you.' },
  { label: 'Report', detail: 'Report rule breakers. Reported transcripts are saved for review.' },
];

export function RulesGateCard({
  initialScope,
  initialTopic,
  onBack,
  onAgreeAndStart,
  onOpenInfo,
}: RulesGateCardProps) {
  const [scope, setScope] = useState<MatchScope>(initialScope);
  const [topic, setTopic] = useState<string>(initialTopic);
  const [agreed, setAgreed] = useState<boolean>(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!agreed) return;
    onAgreeAndStart(scope, topic.trim());
  };

  return (
    <section
      aria-labelledby="rules-heading"
      className="animate-view-enter w-full max-w-[480px] flex flex-col gap-3"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to home"
          className="min-h-[40px] px-2 -ml-2 rounded-xl inline-flex items-center gap-1 text-sm font-medium text-[#3b524b] dark:text-[#a8bdb6] hover:bg-[#e5ece9] dark:hover:bg-[#192320] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b6e4f]"
        >
          <ChevronLeft className="w-5 h-5" aria-hidden="true" />
          <span>Back</span>
        </button>
        <h1
          id="rules-heading"
          className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#0b3b2c] dark:text-[#f0f7f4]"
        >
          Before you start
        </h1>
      </div>

      <div className="bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-2xl p-3.5 sm:p-4 shadow-sm">
        <ul className="divide-y divide-[#eef3f1] dark:divide-[#1d2724]">
          {COMMUNITY_RULES.map((rule) => (
            <li
              key={rule.label}
              className="py-1.5 first:pt-0 last:pb-0 flex items-baseline gap-3 text-[13px] sm:text-sm"
            >
              <span className="w-22 shrink-0 text-xs font-bold tracking-wide text-[#0b6e4f] dark:text-[#5ed3aa]">
                {rule.label}
              </span>
              <span className="text-[#233832] dark:text-[#cfddd8] leading-snug">
                {rule.detail}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <p className="text-xs text-[#597069] dark:text-[#8ea39c] px-1">
        Chats are deleted when they end. Only reported chats are kept so we can review them.
      </p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div className="bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-2xl p-3.5 sm:p-4 shadow-sm">
          <fieldset>
            <legend className="text-sm font-semibold text-[#132922] dark:text-[#e6efec] mb-2">
              Who do you want to meet?
            </legend>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                role="radio"
                aria-checked={scope === 'campus'}
                onClick={() => setScope('campus')}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  scope === 'campus'
                    ? 'border-[#0b6e4f] bg-[#0b6e4f]/8 text-[#0b3b2c] dark:border-[#138a63] dark:bg-[#138a63]/18 dark:text-[#f0f7f4]'
                    : 'border-[#d6e0dd] dark:border-[#263430] text-[#455c55] dark:text-[#a8bdb6] hover:bg-[#f4f8f6] dark:hover:bg-[#17211e]'
                }`}
              >
                <GraduationCap className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>LU Campus</span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={scope === 'open'}
                onClick={() => setScope('open')}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  scope === 'open'
                    ? 'border-[#0b6e4f] bg-[#0b6e4f]/8 text-[#0b3b2c] dark:border-[#138a63] dark:bg-[#138a63]/18 dark:text-[#f0f7f4]'
                    : 'border-[#d6e0dd] dark:border-[#263430] text-[#455c55] dark:text-[#a8bdb6] hover:bg-[#f4f8f6] dark:hover:bg-[#17211e]'
                }`}
              >
                <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Open Match</span>
              </button>
            </div>
          </fieldset>

          <div className="mt-2.5 pt-2.5 border-t border-[#eef3f1] dark:border-[#1d2724]">
            <label
              htmlFor="topic-input"
              className="block text-xs font-medium text-[#4d645d] dark:text-[#98ada6] mb-1"
            >
              Shared topic (optional, leave blank to match anyone)
            </label>
            <input
              id="topic-input"
              type="text"
              maxLength={24}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. cse, music, cricket"
              className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#d6e0dd] dark:border-[#283632] bg-[#f8fbfa] dark:bg-[#0e1513] text-sm text-[#0f241e] dark:text-[#eef4f2] placeholder:text-[#869c95] focus:outline-none focus:border-[#0b6e4f] dark:focus:border-[#138a63]"
            />
          </div>
        </div>

        <label className="bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-2xl p-3.5 shadow-sm flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 w-5 h-5 rounded border-[#9bb0a9] text-[#0b6e4f] accent-[#0b6e4f] shrink-0 cursor-pointer"
          />
          <span className="text-[13px] sm:text-sm text-[#1c332c] dark:text-[#d5e2dd] leading-snug">
            I am <strong>18 or older</strong> and agree to the rules,{' '}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                onOpenInfo('terms');
              }}
              className="underline text-[#0b6e4f] dark:text-[#5ed3aa] hover:opacity-80 cursor-pointer"
            >
              Terms
            </button>{' '}
            and{' '}
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                onOpenInfo('privacy');
              }}
              className="underline text-[#0b6e4f] dark:text-[#5ed3aa] hover:opacity-80 cursor-pointer"
            >
              Privacy Policy
            </button>
            .
          </span>
        </label>

        <button
          type="submit"
          disabled={!agreed}
          className="w-full min-h-[46px] px-6 py-2.5 rounded-2xl font-display font-semibold text-[15px] text-white bg-[#0b6e4f] hover:bg-[#08583f] dark:bg-[#138a63] dark:hover:bg-[#169e72] disabled:bg-[#91beb0] dark:disabled:bg-[#1d483b] disabled:cursor-not-allowed transition-colors cursor-pointer shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b6e4f]"
        >
          Start chatting
        </button>
      </form>
    </section>
  );
}
