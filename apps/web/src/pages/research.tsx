import type { ProtocolRow } from '@harness/data/defillama';
import { Card, CardContent } from '@harness/ui/components/card';
import { Input } from '@harness/ui/components/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@harness/ui/components/table';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react';
import { useMemo, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { ErrorNotice, LoadingRows, selectClass } from '../components/states.tsx';
import { changeTone, formatPct, formatUsd } from '../lib/format.ts';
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
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: 'cardanoTvlUsd', descending: true });

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = (protocols.data?.rows ?? []).filter(
      (row) => (!category || row.category === category) && (!needle || row.name.toLowerCase().includes(needle)),
    );
    return filtered.sort((a, b) => compare(a, b, sort.key) * (sort.descending ? -1 : 1));
  }, [protocols.data, query, category, sort]);

  return (
    <>
      <PageHeader
        title="Research"
        description="Every Cardano DeFi protocol DefiLlama tracks, with TVL on Cardano only."
        actions={
          protocols.data ? <FreshnessBadge freshness={protocols.data.freshness} source={protocols.data.source} /> : null
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search protocols"
          aria-label="Search protocols"
          className="w-56"
        />
        <select
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          aria-label="Category"
          className={selectClass}
        >
          <option value="">All categories</option>
          {protocols.data?.categories.map((entry) => (
            <option key={entry.category} value={entry.category}>
              {entry.category} ({entry.protocolCount})
            </option>
          ))}
        </select>
      </div>
      {protocols.isError ? <ErrorNotice error={protocols.error} onRetry={() => void protocols.refetch()} /> : null}
      <Card>
        <CardContent>
          {protocols.isPending ? (
            <LoadingRows rows={10} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  {COLUMNS.map((column) => (
                    <TableHead key={column.key} className={cn(column.numeric && 'text-right')}>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-foreground"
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
                  <TableHead>Category</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      No protocols match these filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <TableRow key={row.slug}>
                      <TableCell>
                        <Link to="/research/$slug" params={{ slug: row.slug }} className="font-medium hover:underline">
                          {row.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right">{formatUsd(row.cardanoTvlUsd)}</TableCell>
                      <TableCell className={cn('text-right', changeTone(row.change1dPct))}>
                        {formatPct(row.change1dPct)}
                      </TableCell>
                      <TableCell className={cn('text-right', changeTone(row.change7dPct))}>
                        {formatPct(row.change7dPct)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{row.category ?? '—'}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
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
