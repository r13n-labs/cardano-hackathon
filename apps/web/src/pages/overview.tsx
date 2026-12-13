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
import { categoryLabel, trackedTvl } from '../lib/research.ts';

export function OverviewPage() {
  const overview = useOverview();
  const tvl = useChainTvl();
  const data = overview.data;
  const totalUsd = data?.tvl.usd ?? null;
  const trackedUsd = data && trackedTvl(data.categories);
  const share = (usd: number | null) => (trackedUsd && usd ? (usd / trackedUsd) * 100 : 0);
  const leader = data?.categories[0];

  return (
    <div className="flex flex-col gap-4">
      <section className="enter grid overflow-hidden rounded-2xl bg-card ring-1 ring-border lg:grid-cols-[minmax(0,48%)_minmax(0,1fr)]">
        <div className="flex flex-col justify-center gap-6 p-5 sm:p-7 xl:p-10">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tag">
              <span className="dot" />
              Preprod · Test trading
            </span>
          </div>
          <div className="flex flex-col gap-4">
            <h1 className="text-[32px] leading-[1.08] xl:text-[40px]">Automate Cardano trades with a daily limit</h1>
            <p className="max-w-[36ch] text-[15px] leading-relaxed text-muted-foreground">
              Explore mainnet protocols and yields without a wallet. Try automated trades with test ADA in a{' '}
              <Link to="/vault" className="text-link underline-offset-4 hover:underline">
                vault
              </Link>{' '}
              that enforces your limit on-chain.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 max-sm:flex-col lg:max-xl:flex-col">
            <Button size="lg" className="xl:px-3.5" nativeButton={false} render={<Link to="/chat" />}>
              Ask the assistant
              <ArrowRightIcon />
            </Button>
            <Button
              size="lg"
              className="xl:px-3.5"
              variant="outline"
              nativeButton={false}
              render={<Link to="/research" />}
            >
              Browse protocols
            </Button>
          </div>
        </div>
        <VaultScene className="h-[360px] border-t border-dashed sm:h-[420px] lg:h-auto lg:min-h-[500px] lg:border-t-0 lg:border-l" />
      </section>

      {overview.isLoadingError ? (
        <ErrorNotice error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <section
          aria-label="Cardano mainnet at a glance"
          className="enter-2 grid gap-px overflow-hidden rounded-2xl bg-border ring-1 ring-border sm:grid-cols-2 xl:grid-cols-4"
        >
          <Readout
            label="Mainnet TVL"
            value={formatUsd(totalUsd)}
            detail={data ? <Comparison value={data.tvl.change1dPct} against="previous day" /> : null}
          />
          <Readout
            label="TVL change over 7 days"
            value={data ? formatPct(data.tvl.change7dPct) : '—'}
            detail={data?.tvl.asOf ? `As of ${data.tvl.asOf.slice(0, 10)}` : null}
          />
          <Readout
            label="Protocols tracked"
            value={data ? String(data.protocolCount) : '—'}
            detail="Custodial exchanges excluded"
          />
          <Readout
            label="Largest category"
            value={leader ? categoryLabel(leader.category) : '—'}
            detail={
              leader
                ? `${formatUsd(leader.cardanoTvlUsd)} · ${share(leader.cardanoTvlUsd).toFixed(0)}% of tracked TVL`
                : null
            }
          />
        </section>
      )}

      <div className="enter-3 grid gap-4 lg:grid-cols-12">
        <section
          className={`flex min-w-0 flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-border ${overview.isLoadingError ? 'lg:col-span-12' : 'lg:col-span-7 xl:col-span-8'}`}
        >
          <header className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px]">Cardano TVL, last 12 months</h2>
            {tvl.data ? <FreshnessBadge freshness={tvl.data.freshness} source={tvl.data.source} /> : null}
          </header>
          {tvl.data ? (
            <TvlChart points={tvl.data.points} height={300} />
          ) : tvl.isLoadingError ? (
            <ErrorNotice error={tvl.error} onRetry={() => void tvl.refetch()} />
          ) : (
            <LoadingRows rows={6} />
          )}
        </section>

        {overview.isLoadingError ? null : (
          <section className="flex flex-col gap-5 rounded-2xl bg-card p-5 ring-1 ring-border lg:col-span-5 xl:col-span-4">
            <header className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[15px]">By category</h2>
              {data ? <FreshnessBadge freshness={data.freshness.protocols} source={data.sources.protocols} /> : null}
              {trackedUsd !== undefined ? (
                <span className="w-full text-xs text-muted-foreground">
                  Share of {formatUsd(trackedUsd)} across tracked protocols
                </span>
              ) : null}
            </header>
            {data ? (
              <ol className="flex flex-col gap-4">
                {data.categories.slice(0, 7).map((category, index) => (
                  <li key={category.category}>
                    <Link
                      to="/research"
                      search={{ category: category.category }}
                      className="group/category flex flex-col gap-2 rounded-md hover:text-link"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[13px]">
                        <span className="underline-offset-4 group-hover/category:underline">
                          {categoryLabel(category.category)}
                        </span>
                        <span className="shrink-0 text-muted-foreground tabular-nums">
                          {formatUsd(category.cardanoTvlUsd)}
                          <span className="ml-2 inline-block w-9 text-right">
                            {share(category.cardanoTvlUsd).toFixed(0)}%
                          </span>
                        </span>
                      </div>
                      <ShareBar share={share(category.cardanoTvlUsd)} lead={index === 0} />
                    </Link>
                  </li>
                ))}
              </ol>
            ) : (
              <LoadingRows rows={7} />
            )}
          </section>
        )}
      </div>

      {overview.isLoadingError ? null : (
        <section className="rounded-2xl bg-card ring-1 ring-border">
          <header className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3">
            <h2 className="text-[15px]">Largest protocols</h2>
            <Button size="sm" variant="ghost" nativeButton={false} render={<Link to="/research" />}>
              All protocols
              <ArrowRightIcon />
            </Button>
            <p className="w-full text-xs text-muted-foreground">
              TVL and share are for Cardano. Changes cover all chains.
            </p>
          </header>
          {data ? (
            <Table
              aria-label="Largest protocols"
              className="max-sm:[&_td]:px-2 max-sm:[&_th]:px-2 sm:[&_td:first-child]:pl-5 sm:[&_td:last-child]:pr-5 sm:[&_th:first-child]:pl-5 sm:[&_th:last-child]:pr-5"
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="hidden w-10 sm:table-cell">#</TableHead>
                  <TableHead>Protocol</TableHead>
                  <TableHead className="hidden lg:table-cell">Category</TableHead>
                  <TableHead className="text-right">Cardano TVL</TableHead>
                  <TableHead className="hidden w-40 lg:table-cell">Share</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">1d</TableHead>
                  <TableHead className="text-right">7d</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.topProtocols.map((protocol, index) => (
                  <TableRow key={protocol.slug} className="relative">
                    <TableCell className="hidden text-muted-foreground sm:table-cell">
                      {String(index + 1).padStart(2, '0')}
                    </TableCell>
                    <TableCell>
                      <ProtocolName slug={protocol.slug} name={protocol.name} logoUrl={protocol.logoUrl} />
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <CategoryChip category={protocol.category} />
                    </TableCell>
                    <TableCell className="text-right">{formatUsd(protocol.cardanoTvlUsd)}</TableCell>
                    <TableCell className="hidden lg:table-cell">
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
      )}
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
