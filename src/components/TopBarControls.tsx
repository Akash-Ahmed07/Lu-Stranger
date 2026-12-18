import { Moon, Sun } from 'lucide-react';

interface TopBarControlsProps {
  isDark: boolean;
  onToggleTheme: () => void;
}

export function TopBarControls({
  isDark,
  onToggleTheme,
}: TopBarControlsProps) {
  return (
    <div className="flex items-center justify-end">
      <button
        type="button"
        onClick={onToggleTheme}
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        className="min-h-[44px] min-w-[44px] rounded-xl inline-flex items-center justify-center text-[#2c443d] dark:text-[#c7d6d1] hover:bg-[#e5ece9] dark:hover:bg-[#192320] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b6e4f]"
      >
        {isDark ? (
          <Sun className="w-[18px] h-[18px]" aria-hidden="true" />
        ) : (
          <Moon className="w-[18px] h-[18px]" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
