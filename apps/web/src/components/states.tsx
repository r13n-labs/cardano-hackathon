import { Button } from '@ch/ui/components/button';
import { Skeleton } from '@ch/ui/components/skeleton';
import { AlertTriangleIcon } from 'lucide-react';

import { ApiError } from '../lib/api.ts';
import { KeeperError } from '../lib/keeper.ts';

export function LoadingRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2" role="status" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-9 w-full" />
      ))}
    </div>
  );
}

/**
 * For a query with nothing to show: check `isLoadingError`, not `isError`. A failed refresh keeps the last good data on
 * screen, with its age, and the next one usually succeeds.
 */
export function ErrorNotice({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const readable = error instanceof ApiError || error instanceof KeeperError;
  const message = readable ? error.message : 'Something went wrong while loading this.';
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm"
    >
      <AlertTriangleIcon className="size-4 shrink-0 text-destructive" />
      <span className="min-w-0 flex-[1_1_9rem] wrap-anywhere">{message}</span>
      {onRetry ? (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
