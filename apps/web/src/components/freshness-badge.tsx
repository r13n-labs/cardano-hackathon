import type { SourceRef } from '@harness/data/source';
import { Badge } from '@harness/ui/components/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@harness/ui/components/tooltip';
import { cn } from 'cn';

import type { Freshness } from '../lib/api.ts';
import { formatAge, formatDate } from '../lib/format.ts';

/** Where a figure came from and how old it is. Stale or bundled data is never shown as if it were live. */
export function FreshnessBadge({ freshness, source }: { freshness: Freshness; source?: SourceRef }) {
  const label =
    freshness.origin === 'bundled'
      ? `Snapshot · ${formatAge(freshness.ageSeconds)}`
      : `Live · ${formatAge(freshness.ageSeconds)}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            variant="outline"
            className={cn('cursor-default font-normal', freshness.stale && 'border-warning/50 text-warning')}
          />
        }
      >
        <span className={cn('size-1.5 rounded-full', freshness.stale ? 'bg-warning' : 'bg-positive')} />
        {freshness.stale ? `Stale · ${formatAge(freshness.ageSeconds)}` : label}
      </TooltipTrigger>
      <TooltipContent>
        <p>
          {source ? 'DefiLlama' : 'Source'} {freshness.origin === 'bundled' ? 'snapshot bundled with the app' : 'data'},
          fetched {formatDate(freshness.fetchedAt)}.
        </p>
        {source?.asOf ? <p>Describes the market as of {formatDate(source.asOf)}.</p> : null}
      </TooltipContent>
    </Tooltip>
  );
}
