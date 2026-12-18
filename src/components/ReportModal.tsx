import { useState } from 'react';
import { Flag, X } from 'lucide-react';

interface ReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (reason: string, details: string) => void;
}

const REPORT_REASONS = [
  'Harassment, bullying, or hate speech',
  'Sexual content or solicitation',
  'Spam, scam, or commercial promotion',
  'Sharing phone numbers or social links',
  'Underage or safety concern',
];

export function ReportModal({ isOpen, onClose, onSubmit }: ReportModalProps) {
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(reason, details.trim());
    setDetails('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-title"
    >
      <div className="w-full max-w-[420px] bg-white dark:bg-[#121918] border border-[#dce4e1] dark:border-[#222e2b] rounded-3xl p-6 shadow-xl">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#fee2e2] dark:bg-[#3f1717] text-[#b91c1c] dark:text-[#f87171] flex items-center justify-center">
              <Flag className="w-4 h-4" aria-hidden="true" />
            </div>
            <h2
              id="report-modal-title"
              className="font-display text-lg font-bold text-[#0b3b2c] dark:text-[#f0f7f4]"
            >
              Report this chat
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close report dialog"
            className="min-h-[40px] min-w-[40px] rounded-xl inline-flex items-center justify-center text-[#526962] dark:text-[#9cb2ab] hover:bg-[#eef3f1] dark:hover:bg-[#1c2623] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2.5 text-sm text-[#526962] dark:text-[#9cb2ab]">
          Submitting a report ends the chat and saves only this conversation transcript for safety
          review.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3">
          <fieldset className="flex flex-col gap-2">
            <legend className="text-xs font-semibold text-[#3b524b] dark:text-[#a8bdb6] mb-1">
              Select a reason
            </legend>
            {REPORT_REASONS.map((item) => (
              <label
                key={item}
                className={`px-3.5 py-2.5 rounded-xl border text-sm flex items-center gap-2.5 cursor-pointer transition-colors ${
                  reason === item
                    ? 'border-[#b91c1c] bg-[#fef2f2] dark:border-[#f87171] dark:bg-[#2b1414] text-[#7f1d1d] dark:text-[#fecaca]'
                    : 'border-[#dce4e1] dark:border-[#263430] text-[#233832] dark:text-[#cfddd8] hover:bg-[#f6f9f8] dark:hover:bg-[#17211e]'
                }`}
              >
                <input
                  type="radio"
                  name="report-reason"
                  value={item}
                  checked={reason === item}
                  onChange={() => setReason(item)}
                  className="accent-[#b91c1c] cursor-pointer"
                />
                <span>{item}</span>
              </label>
            ))}
          </fieldset>

          <div>
            <label
              htmlFor="report-details"
              className="block text-xs font-semibold text-[#3b524b] dark:text-[#a8bdb6] mb-1.5"
            >
              Additional context (optional)
            </label>
            <textarea
              id="report-details"
              rows={2}
              maxLength={400}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Briefly describe what happened..."
              className="w-full px-3 py-2 rounded-xl border border-[#cfd9d6] dark:border-[#263430] bg-[#f8fbfa] dark:bg-[#0e1513] text-sm text-[#0f241e] dark:text-[#eef4f2] focus:outline-none focus:border-[#b91c1c]"
            />
          </div>

          <div className="mt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl border border-[#cfd9d6] dark:border-[#263430] text-sm font-medium text-[#2c443d] dark:text-[#c7d6d1] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-xl bg-[#b91c1c] hover:bg-[#991b1b] text-white text-sm font-semibold cursor-pointer"
            >
              Submit report
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
