import { Button } from '@ch/ui/components/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { Link } from '@tanstack/react-router';
import { ArrowRightIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { CategoryChip, Change, ProtocolName, ShareBar } from '../components/data-cells.tsx';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { TvlChart } from '../components/tvl-chart.tsx';
import { VaultScene } from '../components/vault-scene.tsx';
import { formatPct, formatUsd } from '../lib/format.ts';
import { useChainTvl, useOverview } from '../lib/queries.ts';

export function OverviewPage() {
  const overview = useOverview();
  const tvl = useChainTvl();
  const data = overview.data;
  const totalUsd = data?.tvl.usd ?? null;
  const share = (usd: number | null) => (totalUsd && usd ? (usd / totalUsd) * 100 : 0);
  const leader = data?.categories[0];

  return (
    <div className="flex flex-col gap-4">
      <section className="enter grid overflow-hidden rounded-2xl bg-card ring-1 ring-border lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
        <div className="flex flex-col justify-center gap-7 p-7 md:p-10">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tag">
              <span className="dot" />
              Preprod
            </span>
            {data ? <FreshnessBadge freshness={data.freshness.protocols} /> : null}
          </div>
          <div className="flex flex-col gap-4">
            <h1 className="text-[32px] leading-[1.08] md:text-[40px]">An agent the chain keeps in bounds</h1>
            <p className="max-w-[36ch] text-[15px] leading-relaxed text-muted-foreground">
              Research Cardano DeFi, then let a bot trade from a vault whose spending rules are checked on-chain.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" nativeButton={false} render={<Link to="/chat" />}>
              Ask the assistant
              <ArrowRightIcon />
            </Button>
            <Button size="lg" variant="outline" nativeButton={false} render={<Link to="/research" />}>
              Browse protocols
            </Button>
          </div>
        </div>
        <VaultScene className="h-[360px] border-t border-dashed sm:h-[420px] lg:h-auto lg:min-h-[500px] lg:border-t-0 lg:border-l" />
      </section>

      {overview.isLoadingError ? <ErrorNotice error={overview.error} onRetry={() => void overview.refetch()} /> : null}

      <section
        aria-label="Cardano DeFi at a glance"
        className="enter-2 grid gap-px overflow-hidden rounded-2xl bg-border ring-1 ring-border sm:grid-cols-2 xl:grid-cols-4"
      >
        <Readout
          label="Cardano TVL"
          value={formatUsd(totalUsd)}
          detail={data ? <Comparison value={data.tvl.change1dPct} against="yesterday" /> : null}
        />
        <Readout
          label="Change over 7 days"
          value={data ? formatPct(data.tvl.change7dPct) : '—'}
          detail={data ? 'vs the same day last week' : null}
        />
        <Readout
          label="Protocols tracked"
          value={data ? String(data.protocolCount) : '—'}
          detail="Custodial exchanges excluded"
        />
        <Readout
          label="Largest category"
          value={leader?.category ?? '—'}
          detail={
            leader ? `${formatUsd(leader.cardanoTvlUsd)}, ${share(leader.cardanoTvlUsd).toFixed(0)}% of TVL` : null
          }
        />
      </section>

      <div className="enter-3 grid gap-4 lg:grid-cols-12">
        <section className="flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-border lg:col-span-8">
          <header className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px]">Cardano TVL, last 12 months</h2>
            <span className="text-xs text-muted-foreground">Daily, in USD · DefiLlama</span>
          </header>
          {tvl.data ? (
            <TvlChart points={tvl.data.points} height={300} />
          ) : tvl.isLoadingError ? (
            <ErrorNotice error={tvl.error} />
          ) : (
            <LoadingRows rows={6} />
          )}
        </section>

        <section className="flex flex-col gap-5 rounded-2xl bg-card p-5 ring-1 ring-border lg:col-span-4">
          <header className="flex items-baseline justify-between gap-2">
            <h2 className="text-[15px]">By category</h2>
            <span className="text-xs text-muted-foreground">Share of TVL</span>
          </header>
          {data ? (
            <ol className="flex flex-col gap-4">
              {data.categories.slice(0, 7).map((category, index) => (
                <li key={category.category} className="flex flex-col gap-2">
                  <div className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="truncate">{category.category}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {formatUsd(category.cardanoTvlUsd)}
                      <span className="ml-2 inline-block w-9 text-right">
                        {share(category.cardanoTvlUsd).toFixed(0)}%
                      </span>
                    </span>
                  </div>
                  <ShareBar share={share(category.cardanoTvlUsd)} lead={index === 0} />
                </li>
              ))}
            </ol>
          ) : (
            <LoadingRows rows={7} />
          )}
        </section>
      </div>

      <section className="rounded-2xl bg-card ring-1 ring-border">
        <header className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
          <h2 className="text-[15px]">Largest protocols</h2>
          <Button size="sm" variant="ghost" nativeButton={false} render={<Link to="/research" />}>
            All protocols
            <ArrowRightIcon />
          </Button>
        </header>
        {data ? (
          <Table className="[&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">#</TableHead>
                <TableHead>Protocol</TableHead>
                <TableHead className="hidden md:table-cell">Category</TableHead>
                <TableHead className="text-right">Cardano TVL</TableHead>
                <TableHead className="hidden w-40 sm:table-cell">Share</TableHead>
                <TableHead className="hidden text-right sm:table-cell">1d</TableHead>
                <TableHead className="text-right">7d</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.topProtocols.map((protocol, index) => (
                <TableRow key={protocol.slug}>
                  <TableCell className="text-muted-foreground">{String(index + 1).padStart(2, '0')}</TableCell>
                  <TableCell>
                    <ProtocolName slug={protocol.slug} name={protocol.name} logoUrl={protocol.logoUrl} />
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <CategoryChip category={protocol.category} />
                  </TableCell>
                  <TableCell className="text-right">{formatUsd(protocol.cardanoTvlUsd)}</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <ShareBar share={share(protocol.cardanoTvlUsd)} lead={index === 0} />
                  </TableCell>
                  <TableCell className="hidden text-right sm:table-cell">
                    <Change value={protocol.change1dPct} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Change value={protocol.change7dPct} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div className="px-5 pb-5">
            <LoadingRows rows={5} />
          </div>
        )}
      </section>
    </div>
  );
}

function Readout({ label, value, detail }: { label: string; value: string; detail: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 bg-card px-5 py-5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-[28px] leading-none font-medium tracking-tight tabular-nums">{value}</span>
      <span className="min-h-4 text-xs text-muted-foreground">{detail}</span>
    </div>
  );
}

function Comparison({ value, against }: { value: number | null; against: string }) {
  return (
    <>
      <Change value={value} /> vs {against}
    </>
  );
}
