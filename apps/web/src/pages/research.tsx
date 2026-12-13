import type { ProtocolRow } from '@ch/data/defillama';
import { Button } from '@ch/ui/components/button';
import { Dropdown } from '@ch/ui/components/dropdown';
import { Input } from '@ch/ui/components/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { cn } from 'cn';
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, SearchIcon } from 'lucide-react';
import { useMemo } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { CategoryChip, Change, ProtocolName, ShareBar } from '../components/data-cells.tsx';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { formatUsd } from '../lib/format.ts';
import { useProtocols } from '../lib/queries.ts';
import { categoryLabel, matchingProtocols, parseResearchSearch, type SortKey, trackedTvl } from '../lib/research.ts';

const COLUMNS: { key: SortKey; label: string; numeric: boolean }[] = [
  { key: 'name', label: 'Protocol', numeric: false },
  { key: 'cardanoTvlUsd', label: 'Cardano TVL', numeric: true },
  { key: 'change1dPct', label: '1d', numeric: true },
  { key: 'change7dPct', label: '7d', numeric: true },
];

export function ResearchPage() {
  const protocols = useProtocols();
  // The router preserves raw URL parameters omitted by a validator, so select only known values.
  const search = useSearch({ from: '/research', select: (input) => parseResearchSearch({ ...input }) });
  const navigate = useNavigate({ from: '/research' });
  const { q, category, sort = 'cardanoTvlUsd', asc } = search;
  function updateSearch(changes: Record<string, unknown>) {
    void navigate({ search: parseResearchSearch({ ...search, ...changes }), replace: true, resetScroll: false });
  }
  const rows = useMemo(() => matchingProtocols(protocols.data?.rows ?? [], search), [protocols.data, search]);
  const totalUsd = trackedTvl(protocols.data?.rows ?? []);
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
        description="Compare total value locked (TVL) on Cardano mainnet. Each protocol’s 1d and 7d changes cover all its chains."
        actions={
          protocols.data ? <FreshnessBadge freshness={protocols.data.freshness} source={protocols.data.source} /> : null
        }
      />
      <div className="enter-2 mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q ?? ''}
            onChange={(event) => updateSearch({ q: event.target.value })}
            placeholder="Search name or symbol"
            aria-label="Search protocols by name or symbol"
            className="pl-9"
          />
        </div>
        <Dropdown
          label="Category"
          value={category ?? null}
          onChange={(category) => updateSearch({ category })}
          className="w-full sm:w-64"
          options={[
            { value: null, label: 'All categories', detail: protocols.data?.rows.length },
            ...(protocols.data?.categories ?? []).map((entry) => ({
              value: entry.category,
              label: categoryLabel(entry.category),
              detail: entry.protocolCount,
            })),
          ]}
        />
        {q || category ? (
          <Button variant="ghost" size="sm" onClick={() => updateSearch({ q: '', category: null })}>
            Clear filters
          </Button>
        ) : null}
      </div>
      {protocols.isLoadingError ? (
        <ErrorNotice error={protocols.error} onRetry={() => void protocols.refetch()} />
      ) : (
        <section className="enter-3 overflow-hidden rounded-2xl max-[360px]:-mx-2 bg-card ring-1 ring-border">
          {protocols.data ? (
            <header className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-2 text-xs text-muted-foreground">
              <span aria-live="polite">
                {rows.length} of {protocols.data.rows.length} protocols
              </span>
              <span className="hidden xl:inline">Share of {formatUsd(totalUsd)} across tracked protocols</span>
            </header>
          ) : null}
          {protocols.isPending ? (
            <div className="px-5 pb-5">
              <LoadingRows rows={10} />
            </div>
          ) : (
            <Table
              aria-label="Cardano protocols"
              className="max-sm:text-xs max-sm:[&_td]:px-1.5 max-sm:[&_th]:px-1.5 max-[360px]:[&_td]:px-0.5 max-[360px]:[&_th]:px-0.5 sm:[&_td:first-child]:pl-5 sm:[&_td:last-child]:pr-5 sm:[&_th:first-child]:pl-5 sm:[&_th:last-child]:pr-5"
            >
              <TableHeader>
                <TableRow>
                  {COLUMNS.map((column) => (
                    <TableHead
                      key={column.key}
                      className={cn(column.numeric && 'text-right')}
                      aria-sort={sort === column.key ? (asc ? 'ascending' : 'descending') : undefined}
                    >
                      <button
                        type="button"
                        className={cn(
                          'group/sort -mx-1 inline-flex h-9 items-center gap-1 rounded-md px-1 transition-colors hover:bg-secondary hover:text-foreground',
                          sort === column.key && 'text-foreground',
                        )}
                        onClick={() =>
                          updateSearch({ sort: column.key, asc: sort === column.key ? !asc : !column.numeric })
                        }
                      >
                        {column.key === 'cardanoTvlUsd' ? (
                          <span>
                            <span className="sr-only sm:not-sr-only">Cardano </span>TVL
                          </span>
                        ) : (
                          column.label
                        )}
                        {sort === column.key ? (
                          asc ? (
                            <ArrowUpIcon className="size-3" />
                          ) : (
                            <ArrowDownIcon className="size-3" />
                          )
                        ) : (
                          <ArrowUpDownIcon className="size-3 opacity-60 group-hover/sort:opacity-100" />
                        )}
                      </button>
                    </TableHead>
                  ))}
                  <TableHead className="hidden w-36 xl:table-cell">Share</TableHead>
                  <TableHead className="hidden lg:table-cell">Category</TableHead>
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
                    <TableRow key={row.slug} className="relative">
                      <TableCell>
                        <ProtocolName slug={row.slug} name={row.name} logoUrl={row.logoUrl} search={search} />
                      </TableCell>
                      <TableCell className="text-right">{formatUsd(row.cardanoTvlUsd)}</TableCell>
                      <TableCell className="text-right">
                        <Change value={row.change1dPct} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Change value={row.change7dPct} />
                      </TableCell>
                      <TableCell className="hidden xl:table-cell">
                        <ShareBar
                          share={totalUsd ? ((row.cardanoTvlUsd ?? 0) / totalUsd) * 100 : 0}
                          lead={row.slug === leaderSlug}
                        />
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <CategoryChip category={row.category} />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </section>
      )}
    </>
  );
}
