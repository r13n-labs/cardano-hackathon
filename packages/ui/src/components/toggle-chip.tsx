import { cn } from 'cn';
import { CheckIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** An on/off filter drawn like the other controls; replaces a native checkbox, which the OS styles itself. */
export function ToggleChip({
  pressed,
  onPressedChange,
  children,
  className,
  disabled = false,
}: {
  pressed: boolean;
  onPressedChange(pressed: boolean): void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        'group/chip inline-flex h-9 items-center gap-2.5 rounded-[10px] border border-input bg-card px-3 text-sm whitespace-nowrap outline-none transition-[transform,background-color,border-color] duration-150 ease-out hover:-translate-y-px hover:border-[#1b1a1740] hover:bg-[#fbfaf6] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 active:translate-y-0 disabled:pointer-events-none disabled:opacity-55 aria-pressed:border-[#1b1a1740] aria-pressed:bg-accent',
        className,
      )}
    >
      <span className="grid size-4 place-items-center rounded-[5px] border border-[#1b1a1740] bg-background transition-colors group-aria-pressed/chip:border-primary group-aria-pressed/chip:bg-primary">
        {pressed ? <CheckIcon className="size-3 text-primary-foreground" strokeWidth={3} /> : null}
      </span>
      {children}
    </button>
  );
}
