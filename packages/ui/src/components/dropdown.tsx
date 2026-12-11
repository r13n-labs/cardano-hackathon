import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ch/ui/components/select';
import type { ReactNode } from 'react';

export interface DropdownOption<Value extends string> {
  /** `null` is the "no filter" choice, such as "All categories". */
  value: Value | null;
  label: string;
  /** Shown muted at the end of the row, such as a count. */
  detail?: ReactNode;
}

/**
 * The app's single-choice dropdown: a themed trigger and a menu of options. Use it in place of a native
 * `<select>`, which the OS draws in its own style.
 */
export function Dropdown<Value extends string>({
  label,
  prefix,
  value,
  options,
  onChange,
  className,
}: {
  /** Accessible name, read by screen readers. */
  label: string;
  /** Optional muted text shown before the value in the trigger, such as "Sort". */
  prefix?: string;
  value: Value | null;
  options: readonly DropdownOption<Value>[];
  onChange(value: Value | null): void;
  className?: string;
}) {
  return (
    <Select
      items={options.map((option) => ({ value: option.value, label: option.label }))}
      value={value}
      onValueChange={(next) => onChange(options.find((option) => option.value === next)?.value ?? null)}
    >
      <SelectTrigger aria-label={label} className={className}>
        {prefix ? <span className="shrink-0 text-muted-foreground">{prefix}</span> : null}
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value ?? '∅'} value={option.value} detail={option.detail}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
