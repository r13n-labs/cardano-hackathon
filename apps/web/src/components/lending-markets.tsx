import type { LendingRow } from '@ch/data/liqwid';
import { Badge } from '@ch/ui/components/badge';
import { Button } from '@ch/ui/components/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { ToggleChip } from '@ch/ui/components/toggle-chip';
import { useState } from 'react';

import { formatPct, formatUsd } from '../lib/format.ts';
import { useLending } from '../lib/queries.ts';
import { ShareBar } from './data-cells.tsx';
import { FreshnessBadge } from './freshness-badge.tsx';
import { ErrorNotice, LoadingRows } from './states.tsx';

/** Rows shown before "Show all". */
const PREVIEW = 8;
/** Above this, so little is left in the market that lenders may have to wait for borrowers before withdrawing. */
const TIGHT_UTILIZATION_PCT = 95;

/** Liqwid's lending markets. Markets being wound down are hidden until asked for: their rates look like bargains. */
export function LendingMarkets() {
  const lending = useLending();
  const [showClosing, setShowClosing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const all = lending.data?.rows ?? [];
  const closing = all.filter((row) => row.delisting).length;
  const matching = all.filter((row) => showClosing || !row.delisting);
  const rows = showAll || showClosing ? matching : matching.slice(0, PREVIEW);

  return (
    <section className="enter-2 rounded-2xl bg-card ring-1 ring-border">
      <header className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 pb-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-[15px]">Lending on Liqwid</h2>
          <p className="max-w-[60ch] text-xs leading-relaxed text-muted-foreground">
            What lenders earn and borrowers pay on mainnet. A very high rate usually means almost everything is lent
            out, so withdrawals can wait on borrowers. Rates only: you cannot lend from this app.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {closing > 0 ? (
            <ToggleChip pressed={showClosing} onPressedChange={setShowClosing} className="h-8 text-xs">
              Closing markets ({closing})
            </ToggleChip>
          ) : null}
          {lending.data ? <FreshnessBadge freshness={lending.data.freshness} source={lending.data.source} /> : null}
        </div>
      </header>
      {lending.isLoadingError ? (
        <div className="px-5 pb-5">
          <ErrorNotice error={lending.error} onRetry={() => void lending.refetch()} />
        </div>
      ) : lending.isPending ? (
        <div className="px-5 pb-5">
          <LoadingRows rows={6} />
        </div>
      ) : (
        <Table className="[&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
          <TableHeader>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead className="text-right">Lend APY</TableHead>
              <TableHead className="text-right">Borrow APY</TableHead>
              <TableHead className="text-right">Supplied</TableHead>
              <TableHead className="hidden text-right sm:table-cell">Available</TableHead>
              <TableHead className="hidden w-44 md:table-cell">Lent out</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <MarketRow key={row.id} row={row} />
            ))}
          </TableBody>
        </Table>
      )}
      {lending.data && rows.length < matching.length ? (
        <div className="border-t border-border/70 px-5 py-3">
          <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
            Show all {matching.length} markets
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function MarketRow({ row }: { row: LendingRow }) {
  return (
    <TableRow>
      <TableCell>
        <span className="flex items-center gap-2">
          <span className="font-medium">{row.symbol}</span>
          {row.delisting ? (
            <Badge variant="outline" className="border-warning/50 text-warning">
              Closing
            </Badge>
          ) : null}
          {row.frozen ? <Badge variant="secondary">Frozen</Badge> : null}
          {(row.utilizationPct ?? 0) >= TIGHT_UTILIZATION_PCT ? (
            <Badge variant="outline" className="border-warning/50 text-warning">
              Hard to withdraw
            </Badge>
          ) : null}
        </span>
      </TableCell>
      <TableCell className="text-right font-medium">
        {formatPct(row.supplyApyPct, false)}
        {row.rewardApyPct ? (
          <span className="block text-xs font-normal text-muted-foreground">
            plus {formatPct(row.rewardApyPct, false)} in LQ
          </span>
        ) : null}
      </TableCell>
      <TableCell className="text-right text-muted-foreground">{formatPct(row.borrowApyPct, false)}</TableCell>
      <TableCell className="text-right">{formatUsd(row.suppliedUsd)}</TableCell>
      <TableCell className="hidden text-right text-muted-foreground sm:table-cell">
        {formatUsd(row.availableUsd)}
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <span className="flex items-center gap-3">
          <ShareBar share={row.utilizationPct ?? 0} />
          <span className="w-10 shrink-0 text-right text-xs text-muted-foreground">
            {row.utilizationPct === null ? '—' : `${row.utilizationPct.toFixed(0)}%`}
          </span>
        </span>
      </TableCell>
    </TableRow>
  );
}
