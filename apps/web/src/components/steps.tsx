import { CheckIcon, LoaderIcon, XIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface Step {
  label: string;
  /** `waiting` steps have not started. `failed` ends the list: nothing after it will happen. */
  state: 'done' | 'active' | 'waiting' | 'failed';
  detail?: ReactNode;
}

const MARKS: Record<Step['state'], string> = {
  done: 'bg-foreground text-background',
  active: 'bg-primary text-primary-foreground',
  waiting: 'border border-border text-muted-foreground',
  failed: 'border border-destructive/40 text-destructive',
};

/** A process the user watches: what is done, what is happening now, and what is still to come. */
export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex flex-col gap-3 text-[13px]">
      {steps.map((step, index) => (
        <li
          key={step.label}
          className="flex items-start gap-3"
          aria-current={step.state === 'active' ? 'step' : undefined}
        >
          <span className={`grid size-5 shrink-0 place-items-center rounded-md ${MARKS[step.state]}`}>
            {step.state === 'done' ? (
              <CheckIcon className="size-3" strokeWidth={3} />
            ) : step.state === 'active' ? (
              <LoaderIcon className="size-3 animate-spin" />
            ) : step.state === 'failed' ? (
              <XIcon className="size-3" strokeWidth={3} />
            ) : (
              <span className="text-[11px]">{index + 1}</span>
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className={`leading-5 ${step.state === 'waiting' ? 'text-muted-foreground' : ''}`}>{step.label}</span>
            {step.detail ? <span className="text-xs leading-relaxed text-muted-foreground">{step.detail}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}
