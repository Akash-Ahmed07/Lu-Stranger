import { Moon, Sun, Users } from 'lucide-react';

interface TopBarControlsProps {
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenPrivateRoom: () => void;
}

export function TopBarControls({
  isDark,
  onToggleTheme,
  onOpenPrivateRoom,
}: TopBarControlsProps) {
  return (
    <div className="flex items-center justify-end gap-2">
      <button
        type="button"
        onClick={onOpenPrivateRoom}
        aria-label="Private room with friends"
        title="Private room with friends"
        className="min-h-[44px] min-w-[44px] px-3 rounded-xl inline-flex items-center justify-center gap-2 text-sm font-medium text-[#2c443d] dark:text-[#c7d6d1] hover:bg-[#e5ece9] dark:hover:bg-[#192320] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0b6e4f]"
      >
        <Users className="w-[18px] h-[18px]" aria-hidden="true" />
        <span className="hidden sm:inline whitespace-nowrap">Friends</span>
      </button>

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
