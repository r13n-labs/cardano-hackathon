import type { ProtocolRow } from '@ch/data/defillama';
import { Dropdown } from '@ch/ui/components/dropdown';
import { Input } from '@ch/ui/components/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { cn } from 'cn';
import { ArrowDownIcon, ArrowUpIcon, SearchIcon } from 'lucide-react';
import { useMemo, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { CategoryChip, Change, ProtocolName, ShareBar } from '../components/data-cells.tsx';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { formatUsd } from '../lib/format.ts';
import { useProtocols } from '../lib/queries.ts';

type SortKey = 'name' | 'cardanoTvlUsd' | 'change1dPct' | 'change7dPct';

const COLUMNS: { key: SortKey; label: string; numeric: boolean }[] = [
  { key: 'name', label: 'Protocol', numeric: false },
  { key: 'cardanoTvlUsd', label: 'Cardano TVL', numeric: true },
  { key: 'change1dPct', label: '1d', numeric: true },
  { key: 'change7dPct', label: '7d', numeric: true },
];

export function ResearchPage() {
  const protocols = useProtocols();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: 'cardanoTvlUsd', descending: true });

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = (protocols.data?.rows ?? []).filter(
      (row) => (!category || row.category === category) && (!needle || row.name.toLowerCase().includes(needle)),
    );
    return filtered.sort((a, b) => compare(a, b, sort.key) * (sort.descending ? -1 : 1));
  }, [protocols.data, query, category, sort]);
  const totalUsd = useMemo(
    () => (protocols.data?.rows ?? []).reduce((sum, row) => sum + (row.cardanoTvlUsd ?? 0), 0),
    [protocols.data],
  );
  const leaderSlug = useMemo(
    () =>
      (protocols.data?.rows ?? []).reduce<ProtocolRow | null>(
        (best, row) => ((row.cardanoTvlUsd ?? 0) > (best?.cardanoTvlUsd ?? 0) ? row : best),
        null,
      )?.slug,
    [protocols.data],
  );

  return (
    <>
      <PageHeader
        title="Research"
        description="Every Cardano DeFi protocol DefiLlama tracks, with TVL on Cardano only."
        actions={
          protocols.data ? <FreshnessBadge freshness={protocols.data.freshness} source={protocols.data.source} /> : null
        }
      />
      <div className="enter-2 mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search protocols"
            aria-label="Search protocols"
            className="pl-9"
          />
        </div>
        <Dropdown
          label="Category"
          value={category}
          onChange={setCategory}
          className="w-full sm:w-64"
          options={[
            { value: null, label: 'All categories', detail: protocols.data?.rows.length },
            ...(protocols.data?.categories ?? []).map((entry) => ({
              value: entry.category,
              label: entry.category,
              detail: entry.protocolCount,
            })),
          ]}
        />
      </div>
      {protocols.isLoadingError ? (
        <ErrorNotice error={protocols.error} onRetry={() => void protocols.refetch()} />
      ) : null}
      <section className="enter-3 overflow-hidden rounded-2xl bg-card ring-1 ring-border">
        <header className="flex items-baseline justify-between gap-3 px-5 pt-4 pb-2 text-xs text-muted-foreground">
          <span>
            {rows.length} of {protocols.data?.rows.length ?? 0} protocols
          </span>
          <span>Sorted by {COLUMNS.find((column) => column.key === sort.key)?.label.toLowerCase()}</span>
        </header>
        {protocols.isPending ? (
          <div className="px-5 pb-5">
            <LoadingRows rows={10} />
          </div>
        ) : (
          <Table className="[&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
            <TableHeader>
              <TableRow>
                {COLUMNS.map((column) => (
                  <TableHead
                    key={column.key}
                    className={cn(column.numeric && 'text-right')}
                    aria-sort={sort.key === column.key ? (sort.descending ? 'descending' : 'ascending') : undefined}
                  >
                    <button
                      type="button"
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-md transition-colors hover:text-foreground',
                        sort.key === column.key && 'text-foreground',
                      )}
                      onClick={() =>
                        setSort((current) => ({
                          key: column.key,
                          descending: current.key === column.key ? !current.descending : column.numeric,
                        }))
                      }
                    >
                      {column.label}
                      {sort.key === column.key ? (
                        sort.descending ? (
                          <ArrowDownIcon className="size-3" />
                        ) : (
                          <ArrowUpIcon className="size-3" />
                        )
                      ) : null}
                    </button>
                  </TableHead>
                ))}
                <TableHead className="hidden w-36 lg:table-cell">Share</TableHead>
                <TableHead className="hidden md:table-cell">Category</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                    No protocols match these filters.
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow key={row.slug}>
                    <TableCell>
                      <ProtocolName slug={row.slug} name={row.name} logoUrl={row.logoUrl} />
                    </TableCell>
                    <TableCell className="text-right">{formatUsd(row.cardanoTvlUsd)}</TableCell>
                    <TableCell className="text-right">
                      <Change value={row.change1dPct} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Change value={row.change7dPct} />
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <ShareBar
                        share={totalUsd ? ((row.cardanoTvlUsd ?? 0) / totalUsd) * 100 : 0}
                        lead={row.slug === leaderSlug}
                      />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <CategoryChip category={row.category} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        )}
      </section>
    </>
  );
}

/** Unknown values sort last in either direction. */
function compare(a: ProtocolRow, b: ProtocolRow, key: SortKey): number {
  if (key === 'name') return a.name.localeCompare(b.name);
  const left = a[key];
  const right = b[key];
  if (left === null && right === null) return 0;
  if (left === null) return -1;
  if (right === null) return 1;
  return left - right;
}
