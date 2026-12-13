import type { SourceRef } from '@ch/data/source';
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from '@ch/ui/components/popover';
import { cn } from 'cn';
import { InfoIcon } from 'lucide-react';

import type { Freshness } from '../lib/api.ts';
import { formatAge, formatDate } from '../lib/format.ts';

const PROVIDERS: Record<SourceRef['provider'], string> = {
  defillama: 'DefiLlama',
  kraken: 'Kraken',
  liqwid: 'Liqwid',
};

/** Where a figure came from and how old it is. Stale or bundled data is never shown as if it were live. */
export function FreshnessBadge({ freshness, source }: { freshness: Freshness; source?: SourceRef }) {
  const age = formatAge(freshness.ageSeconds);
  const label = freshness.stale
    ? `${freshness.origin === 'bundled' ? 'Stale snapshot' : 'Stale'} · ${age}`
    : freshness.origin === 'bundled'
      ? `Snapshot · ${age}`
      : `Live · ${age}`;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={150}
        className={cn(
          'tag transition-colors hover:border-foreground/40 hover:bg-secondary/50 aria-expanded:border-foreground/40',
          freshness.stale && 'text-warning',
        )}
        data-tone={freshness.stale ? 'warn' : undefined}
      >
        <span className="dot" />
        {label}
        <InfoIcon className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent className="gap-1">
        <PopoverTitle>{source ? PROVIDERS[source.provider] : 'Market data'}</PopoverTitle>
        <PopoverDescription>
          {freshness.origin === 'bundled' ? 'Snapshot bundled with the app. ' : ''}
          Fetched {formatDate(freshness.fetchedAt)}.
          {source?.asOf && source.asOf !== freshness.fetchedAt
            ? ` Market data as of ${formatDate(source.asOf)}.`
            : null}
        </PopoverDescription>
      </PopoverContent>
    </Popover>
  );
}
