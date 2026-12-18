import { useState } from 'react';

interface LuLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export function LuLogo({ size = 'lg' }: LuLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'w-11 h-11 rounded-xl'
      : size === 'md'
        ? 'w-16 h-16 rounded-2xl'
        : 'w-28 h-28 rounded-2xl';

  return (
    <div
      className={`${dims} bg-[#4c5963] ring-1 ring-black/10 dark:ring-white/15 shadow-md flex items-center justify-center shrink-0 overflow-hidden select-none`}
    >
      {!imgFailed ? (
        <img
          src="/assets/aistudio/image_24a82c83.png"
          alt="Leading University logo"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-contain contrast-115 brightness-105"
        />
      ) : (
        <svg
          viewBox="0 0 40 40"
          className="w-4/5 h-4/5 text-white"
          fill="none"
          aria-label="Leading University logo"
        >
          <rect x="7" y="8" width="12" height="12" fill="#DC2626" rx="1" />
          <rect x="21" y="8" width="12" height="12" fill="#16A34A" rx="1" />
          <rect x="7" y="22" width="12" height="12" fill="#785A46" rx="1" />
          <rect x="21" y="22" width="12" height="12" fill="#9CA3AF" rx="1" />
          <path
            d="M14 4h12l-2 3h-8l-2-3z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}
