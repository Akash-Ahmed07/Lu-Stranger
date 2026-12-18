import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Users, X } from 'lucide-react';

interface PrivateRoomModalProps {
  isOpen: boolean;
  privateCode: string | null;
  privateError: string | null;
  initialJoinCode?: string;
  onClose: () => void;
  onCreateRoom: () => void;
  onCancelRoom: () => void;
  onJoinRoom: (code: string) => void;
  onClearError: () => void;
}

export function PrivateRoomModal({
  isOpen,
  privateCode,
  privateError,
  initialJoinCode = '',
  onClose,
  onCreateRoom,
  onCancelRoom,
  onJoinRoom,
  onClearError,
}: PrivateRoomModalProps) {
  const [joinInput, setJoinInput] = useState(initialJoinCode);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);

  useEffect(() => {
    if (initialJoinCode) {
      setJoinInput(initialJoinCode.toUpperCase());
    }
  }, [initialJoinCode]);

  if (!isOpen) return null;

  const handleCopy = async (kind: 'code' | 'link') => {
    if (!privateCode) return;
    const text =
      kind === 'code'
        ? privateCode
        : `${window.location.origin}/?room=${encodeURIComponent(privateCode)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      window.setTimeout(() => setCopiedType(null), 1800);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinInput.trim().toUpperCase();
    if (!cleaned) return;
    onJoinRoom(cleaned);
  };

  const handleClose = () => {
    if (privateCode) {
      onCancelRoom();
    }
    onClearError();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="private-room-title"
    >
      <div className="w-full max-w-[420px] bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-3xl p-6 shadow-xl">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0b6e4f]/10 dark:bg-[#138a63]/20 text-[#0b6e4f] dark:text-[#5ed3aa] flex items-center justify-center">
              <Users className="w-4 h-4" aria-hidden="true" />
            </div>
            <h2
              id="private-room-title"
              className="font-display text-lg font-bold text-[#0b3b2c] dark:text-[#f0f7f4]"
            >
              Private room
            </h2>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close private room dialog"
            className="min-h-[40px] min-w-[40px] rounded-xl inline-flex items-center justify-center text-[#526962] dark:text-[#9cb2ab] hover:bg-[#eef3f1] dark:hover:bg-[#1c2623] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2.5 text-sm text-[#526962] dark:text-[#9cb2ab]">
          Pair directly with someone you know using a temporary 6-character code. Still zero signup
          and zero history.
        </p>

        <div className="mt-5 p-4 rounded-2xl bg-[#f4f8f6] dark:bg-[#0e1513] border border-[#dce4e1] dark:border-[#222e2b]">
          <p className="text-xs font-semibold text-[#3b524b] dark:text-[#a8bdb6]">
            Create a room code
          </p>

          {!privateCode ? (
            <button
              type="button"
              onClick={onCreateRoom}
              className="mt-2.5 w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0b6e4f] hover:bg-[#08583f] dark:bg-[#138a63] dark:hover:bg-[#169e72] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Generate temporary code
            </button>
          ) : (
            <div className="mt-2.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#121918] border border-[#cfd9d6] dark:border-[#263430]">
                <span className="font-mono-code text-xl font-semibold tracking-[0.22em] text-[#0b3b2c] dark:text-[#f0f7f4]">
                  {privateCode}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopy('code')}
                    aria-label="Copy room code"
                    className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium bg-[#eef3f1] dark:bg-[#1c2623] text-[#1c332c] dark:text-[#d5e2dd] hover:opacity-85 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedType === 'code' ? (
                      <Check className="w-3.5 h-3.5 text-[#0b6e4f]" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedType === 'code' ? 'Copied' : 'Code'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy('link')}
                    aria-label="Copy invite link"
                    className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium bg-[#eef3f1] dark:bg-[#1c2623] text-[#1c332c] dark:text-[#d5e2dd] hover:opacity-85 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedType === 'link' ? (
                      <Check className="w-3.5 h-3.5 text-[#0b6e4f]" aria-hidden="true" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedType === 'link' ? 'Copied' : 'Link'}</span>
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between text-xs text-[#526962] dark:text-[#9cb2ab]">
                <span>Waiting for your friend to enter this code...</span>
                <button
                  type="button"
                  onClick={onCancelRoom}
                  className="text-[#b91c1c] dark:text-[#f87171] hover:underline cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        <form onSubmit={handleJoinSubmit} className="mt-4">
          <label
            htmlFor="friend-code-input"
            className="block text-xs font-semibold text-[#3b524b] dark:text-[#a8bdb6] mb-1.5"
          >
            Or enter a friend&apos;s code
          </label>
          <div className="flex items-center gap-2">
            <input
              id="friend-code-input"
              type="text"
              maxLength={8}
              value={joinInput}
              onChange={(e) => {
                onClearError();
                setJoinInput(e.target.value.toUpperCase());
              }}
              placeholder="ABC234"
              className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl border border-[#cfd9d6] dark:border-[#263430] bg-[#f8fbfa] dark:bg-[#0e1513] font-mono-code text-sm tracking-[0.18em] uppercase text-[#0f241e] dark:text-[#eef4f2] placeholder:tracking-normal placeholder:text-[#869c95] focus:outline-none focus:border-[#0b6e4f]"
            />
            <button
              type="submit"
              disabled={joinInput.trim().length < 4}
              className="min-h-[44px] px-4 rounded-xl bg-[#0f241e] hover:bg-[#193b31] dark:bg-[#e6efec] dark:hover:bg-white dark:text-[#0f241e] text-white text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              Join
            </button>
          </div>
          {privateError && (
            <p role="alert" className="mt-2 text-xs text-[#b91c1c] dark:text-[#f87171]">
              {privateError}
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
