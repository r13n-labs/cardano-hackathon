import { Button } from '@ch/ui/components/button';
import { Skeleton } from '@ch/ui/components/skeleton';
import { AlertTriangleIcon } from 'lucide-react';

import { ApiError } from '../lib/api.ts';

export function LoadingRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2" role="status" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-9 w-full" />
      ))}
    </div>
  );
}

export function ErrorNotice({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof ApiError ? error.message : 'Something went wrong while loading this.';
  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm"
    >
      <AlertTriangleIcon className="size-4 shrink-0 text-destructive" />
      <span className="flex-1">{message}</span>
      {onRetry ? (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export const selectClass =
  'h-9 rounded-[10px] border border-input bg-card px-3 text-sm outline-none transition-colors duration-150 ' +
  'hover:border-[#1b1a1740] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25';
