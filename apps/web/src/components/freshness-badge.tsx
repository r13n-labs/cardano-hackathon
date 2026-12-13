import type { SourceRef } from '@ch/data/source';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ch/ui/components/tooltip';
import { cn } from 'cn';

import type { Freshness } from '../lib/api.ts';
import { formatAge, formatDate } from '../lib/format.ts';

const PROVIDERS: Record<SourceRef['provider'], string> = {
  defillama: 'DefiLlama',
  geckoterminal: 'GeckoTerminal',
  liqwid: 'Liqwid',
};

/** Where a figure came from and how old it is. Stale or bundled data is never shown as if it were live. */
export function FreshnessBadge({ freshness, source }: { freshness: Freshness; source?: SourceRef }) {
  const age = formatAge(freshness.ageSeconds);
  const label = freshness.stale
    ? `Stale · ${age}`
    : freshness.origin === 'bundled'
      ? `Snapshot · ${age}`
      : `Live · ${age}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn('tag cursor-default', freshness.stale && 'text-warning')}
            data-tone={freshness.stale ? 'warn' : undefined}
          />
        }
      >
        <span className="dot" />
        {label}
      </TooltipTrigger>
      <TooltipContent>
        <p>
          {source ? PROVIDERS[source.provider] : 'Source'}{' '}
          {freshness.origin === 'bundled' ? 'snapshot bundled with the app' : 'data'}, fetched{' '}
          {formatDate(freshness.fetchedAt)}.
        </p>
        {source?.asOf ? <p>Describes the market as of {formatDate(source.asOf)}.</p> : null}
      </TooltipContent>
    </Tooltip>
  );
}
