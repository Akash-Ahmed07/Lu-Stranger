import { useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import type { InfoModalType } from '../types/chat';

interface InfoModalProps {
  type: InfoModalType;
  onClose: () => void;
}

export function InfoModal({ type, onClose }: InfoModalProps) {
  const [category, setCategory] = useState('Suggestion');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!type) return null;

  const titles: Record<Exclude<InfoModalType, null>, string> = {
    help: 'Help & How It Works',
    feedback: 'Send Feedback',
    updates: "What's New on LU Strangers",
    terms: 'Terms of Use',
    privacy: 'Zero-History Privacy Policy',
  };

  const handleFeedbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (message.trim().length < 3) {
      setError('Please write at least 3 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, message: message.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not send feedback right now.');
      } else {
        setSubmitted(true);
        setMessage('');
      }
    } catch {
      setError('Network error while sending feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="info-modal-title"
    >
      <div className="w-full max-w-[480px] max-h-[85vh] overflow-y-auto bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-3xl p-6 shadow-xl">
        <div className="flex items-center justify-between gap-4">
          <h2
            id="info-modal-title"
            className="font-display text-lg font-bold text-[#0b3b2c] dark:text-[#f0f7f4]"
          >
            {titles[type]}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[40px] min-w-[40px] rounded-xl inline-flex items-center justify-center text-[#526962] dark:text-[#9cb2ab] hover:bg-[#eef3f1] dark:hover:bg-[#1c2623] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 text-sm leading-relaxed text-[#2e453e] dark:text-[#c7d6d1] space-y-3">
          {type === 'help' && (
            <>
              <p>
                <strong>LU Strangers</strong> connects two people in real time for a 1-on-1
                text-only chat without accounts, profiles, or saved history.
              </p>
              <p>
                <strong>Random matching:</strong> Click Start chatting, confirm the community rules,
                choose LU Campus or Open Match, and optionally enter a shared topic.
              </p>
              <p>
                <strong>Private rooms:</strong> Click the Friends icon to generate a temporary
                6-character room code and share it with a classmate or friend.
              </p>
            </>
          )}

          {type === 'updates' && (
            <>
              <p>
                <strong>LU Strangers Launch:</strong> Real-time WebSocket pairing tailored for
                Leading University students and open campus conversations.
              </p>
              <p>
                <strong>Shared Topics &amp; Private Codes:</strong> Match with someone interested in
                the same subject or invite a friend with a one-time 6-character code.
              </p>
              <p>
                <strong>True Zero History:</strong> Ephemeral in-memory sessions are purged the
                moment both participants leave.
              </p>
            </>
          )}

          {type === 'terms' && (
            <>
              <p>
                You must be <strong>18 years or older</strong> to use LU Strangers. By starting a
                chat, you agree to treat strangers with respect.
              </p>
              <p>
                Harassment, hate speech, sexual content, sharing personal contact info, commercial
                spam, and automated bots are strictly prohibited.
              </p>
              <p>
                Conversations are ephemeral and unmoderated in advance; please use the Report
                button immediately if someone breaks the rules.
              </p>
            </>
          )}

          {type === 'privacy' && (
            <>
              <p>
                <strong>No accounts, no profiles, no history:</strong> We do not ask for your name,
                student ID, email, or password.
              </p>
              <p>
                <strong>Ephemeral memory only:</strong> Messages exist only in server RAM while your
                room is active and are permanently discarded as soon as both participants leave.
              </p>
              <p>
                <strong>Safety exceptions:</strong> Only if a user submits a safety report is the
                reported chat transcript retained for moderation review. Theme preference is stored
                locally in your browser.
              </p>
            </>
          )}

          {type === 'feedback' && (
            <>
              {submitted ? (
                <div className="py-4 flex flex-col items-center text-center gap-2">
                  <CheckCircle2 className="w-8 h-8 text-[#0b6e4f] dark:text-[#5ed3aa]" aria-hidden="true" />
                  <p className="font-semibold text-[#0b3b2c] dark:text-[#f0f7f4]">
                    Thanks for your feedback!
                  </p>
                  <p className="text-xs text-[#526962] dark:text-[#9cb2ab]">
                    Your note was received anonymously.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleFeedbackSubmit} className="flex flex-col gap-3">
                  <div>
                    <label
                      htmlFor="feedback-category"
                      className="block text-xs font-semibold text-[#3b524b] dark:text-[#a8bdb6] mb-1.5"
                    >
                      Category
                    </label>
                    <select
                      id="feedback-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-[#cfd9d6] dark:border-[#263430] bg-[#f8fbfa] dark:bg-[#0e1513] text-sm text-[#0f241e] dark:text-[#eef4f2]"
                    >
                      <option value="Suggestion">Suggestion</option>
                      <option value="Bug report">Bug report</option>
                      <option value="Safety">Safety &amp; moderation</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="feedback-message"
                      className="block text-xs font-semibold text-[#3b524b] dark:text-[#a8bdb6] mb-1.5"
                    >
                      Message
                    </label>
                    <textarea
                      id="feedback-message"
                      rows={3}
                      maxLength={500}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder="Share an idea or report an issue..."
                      className="w-full px-3 py-2 rounded-xl border border-[#cfd9d6] dark:border-[#263430] bg-[#f8fbfa] dark:bg-[#0e1513] text-sm text-[#0f241e] dark:text-[#eef4f2] focus:outline-none focus:border-[#0b6e4f]"
                    />
                  </div>

                  {error && (
                    <p role="alert" className="text-xs text-[#b91c1c] dark:text-[#f87171]">
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] px-5 rounded-xl bg-[#0b6e4f] hover:bg-[#08583f] dark:bg-[#138a63] dark:hover:bg-[#169e72] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? 'Sending...' : 'Send feedback'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
