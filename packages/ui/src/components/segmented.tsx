import { cn } from 'cn';
import { useId } from 'react';

/** A choice between two or three options that should all stay visible. Native radios keep it keyboard-friendly. */
export function Segmented<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  /** Accessible name of the group. */
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange(value: Value): void;
  className?: string;
}) {
  const name = useId();
  return (
    <fieldset className={cn('grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-secondary p-1', className)}>
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className="flex h-8 cursor-pointer items-center justify-center rounded-lg px-3 text-[13px] text-muted-foreground transition-colors duration-150 select-none hover:text-foreground has-checked:bg-card has-checked:font-medium has-checked:text-foreground has-checked:shadow-[0_1px_2px_rgb(27_26_23/0.08)] has-focus-visible:ring-3 has-focus-visible:ring-ring/40"
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            className="sr-only"
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
