import { Button } from '@ch/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@ch/ui/components/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { PlateStack } from '../components/plate-stack.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { TvlChart } from '../components/tvl-chart.tsx';
import { changeTone, formatPct, formatUsd } from '../lib/format.ts';
import { useChainTvl, useOverview } from '../lib/queries.ts';

export function OverviewPage() {
  const overview = useOverview();
  const tvl = useChainTvl();

  return (
    <>
      <section className="lit-ground frame mb-6 grid items-center gap-6 overflow-hidden rounded-xl p-8 md:grid-cols-[1.1fr_1fr] md:p-12">
        <div className="flex flex-col items-start gap-6">
          <div className="flex flex-wrap gap-2">
            <span className="tag">
              NETWORK <span className="dot" /> PREPROD
            </span>
            <span className="tag" data-tone={overview.data?.freshness.protocols.stale ? 'warn' : undefined}>
              DATA <span className="dot" /> {overview.data?.freshness.protocols.stale ? 'STALE' : 'FRESH'}
            </span>
          </div>
          <h1 className="text-5xl leading-[1.02] text-white md:text-6xl">
            An agent the chain
            <br />
            <span className="text-white/60">keeps in bounds</span>
          </h1>
          <p className="max-w-md text-base text-white/70">
            Research Cardano DeFi, then let a bot trade through a vault whose rules are enforced on-chain.
          </p>
          <div className="flex items-center gap-3">
            <Button render={<Link to="/chat" />}>Ask the assistant</Button>
            <Button variant="ghost" render={<Link to="/research" />}>
              Browse protocols
            </Button>
          </div>
          {overview.data ? <FreshnessBadge freshness={overview.data.freshness.protocols} /> : null}
        </div>
        <PlateStack className="mx-auto w-full max-w-lg" />
      </section>
      {overview.isError ? <ErrorNotice error={overview.error} onRetry={() => void overview.refetch()} /> : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Total value locked"
          value={formatUsd(overview.data?.tvl.usd ?? null)}
          detail={
            overview.data ? (
              <>
                <span className={changeTone(overview.data.tvl.change1dPct)}>
                  {formatPct(overview.data.tvl.change1dPct)}
                </span>{' '}
                1d ·{' '}
                <span className={changeTone(overview.data.tvl.change7dPct)}>
                  {formatPct(overview.data.tvl.change7dPct)}
                </span>{' '}
                7d
              </>
            ) : null
          }
        />
        <Stat
          label="Protocols tracked"
          value={overview.data ? String(overview.data.protocolCount) : '—'}
          detail="Custodial exchanges excluded"
        />
        <Stat
          label="Largest category"
          value={overview.data?.categories[0]?.category ?? '—'}
          detail={overview.data?.categories[0] ? formatUsd(overview.data.categories[0].cardanoTvlUsd) : null}
        />
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>TVL over the last year</CardTitle>
          <CardDescription>Daily Cardano chain TVL in USD.</CardDescription>
        </CardHeader>
        <CardContent>
          {tvl.data ? (
            <TvlChart points={tvl.data.points} />
          ) : tvl.isError ? (
            <ErrorNotice error={tvl.error} />
          ) : (
            <LoadingRows rows={5} />
          )}
        </CardContent>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Largest protocols</CardTitle>
            <CardDescription>
              <Link to="/research" className="text-primary hover:underline">
                See all protocols
              </Link>
            </CardDescription>
          </CardHeader>
          <CardContent>
            {overview.data ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Protocol</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Cardano TVL</TableHead>
                    <TableHead className="text-right">7d</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overview.data.topProtocols.map((protocol) => (
                    <TableRow key={protocol.slug}>
                      <TableCell>
                        <Link
                          to="/research/$slug"
                          params={{ slug: protocol.slug }}
                          className="font-medium hover:underline"
                        >
                          {protocol.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{protocol.category ?? '—'}</TableCell>
                      <TableCell className="text-right">{formatUsd(protocol.cardanoTvlUsd)}</TableCell>
                      <TableCell className={cn('text-right', changeTone(protocol.change7dPct))}>
                        {formatPct(protocol.change7dPct)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <LoadingRows rows={5} />
            )}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>By category</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {overview.data ? (
              overview.data.categories.slice(0, 8).map((category) => {
                const share = overview.data.tvl.usd ? (category.cardanoTvlUsd / overview.data.tvl.usd) * 100 : 0;
                return (
                  <div key={category.category} className="flex flex-col gap-1">
                    <div className="flex justify-between text-sm">
                      <span>{category.category}</span>
                      <span className="text-muted-foreground">{formatUsd(category.cardanoTvlUsd)}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted">
                      <div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.min(100, share)}%` }} />
                    </div>
                  </div>
                );
              })
            ) : (
              <LoadingRows rows={6} />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl">{value}</CardTitle>
        {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
      </CardHeader>
    </Card>
  );
}
