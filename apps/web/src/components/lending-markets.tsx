import type { LendingRow } from '@ch/data/liqwid';
import { Badge } from '@ch/ui/components/badge';
import { Button } from '@ch/ui/components/button';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { ToggleChip } from '@ch/ui/components/toggle-chip';
import { useState } from 'react';

import { formatPct, formatUsd } from '../lib/format.ts';
import { useLending } from '../lib/queries.ts';
import { MarketDetail, MarketTable, ShareBar } from './data-cells.tsx';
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
            Compare what lenders earn and borrowers pay. When at least 95% of a market is lent out, withdrawals may have
            to wait for repayments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {closing > 0 ? (
            <ToggleChip pressed={showClosing} onPressedChange={setShowClosing} className="h-8 px-2 text-xs">
              Show closing markets ({closing})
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
        <MarketTable label="Liqwid lending markets">
          <TableHeader>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead className="text-right">Lend APY</TableHead>
              <TableHead className="text-right">Borrow APY</TableHead>
              <TableHead className="text-right">Supplied</TableHead>
              <TableHead className="text-right">Available</TableHead>
              <TableHead className="w-44">Lent out</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <MarketRow key={row.id} row={row} />
            ))}
          </TableBody>
        </MarketTable>
      )}
      {lending.data && !showClosing && matching.length > PREVIEW ? (
        <div className="border-t border-border/70 px-5 py-3">
          <Button size="sm" variant="ghost" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer markets' : `Show all ${matching.length} markets`}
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
        <span className="flex flex-wrap items-center gap-2 py-1">
          <span className="font-medium wrap-anywhere whitespace-normal">{row.symbol}</span>
          {row.delisting ? (
            <Badge variant="outline" className="border-warning/50 text-warning">
              Closing
            </Badge>
          ) : null}
          {row.frozen ? <Badge variant="secondary">Frozen</Badge> : null}
          {(row.utilizationPct ?? 0) >= TIGHT_UTILIZATION_PCT ? (
            <Badge variant="outline" className="h-auto max-w-full border-warning/50 whitespace-normal text-warning">
              Hard to withdraw
            </Badge>
          ) : null}
        </span>
      </TableCell>
      <TableCell className="text-right font-medium">
        {formatPct(row.supplyApyPct, false)}
        {row.rewardApyPct ? (
          <span className="block text-xs font-normal whitespace-normal text-muted-foreground">
            plus {formatPct(row.rewardApyPct, false)} in LQ
          </span>
        ) : null}
      </TableCell>
      <TableCell className="text-right text-muted-foreground">{formatPct(row.borrowApyPct, false)}</TableCell>
      <MarketDetail label="Supplied">{formatUsd(row.suppliedUsd)}</MarketDetail>
      <MarketDetail label="Available">{formatUsd(row.availableUsd)}</MarketDetail>
      <MarketDetail label="Lent out">
        <span className="lg:flex lg:items-center lg:gap-3">
          <span className="hidden flex-1 lg:block">
            <ShareBar share={row.utilizationPct ?? 0} />
          </span>
          <span className="w-10 shrink-0 text-right text-xs text-muted-foreground">
            {row.utilizationPct === null ? '—' : `${row.utilizationPct.toFixed(0)}%`}
          </span>
        </span>
      </MarketDetail>
    </TableRow>
  );
}
