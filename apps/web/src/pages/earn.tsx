import type { YieldRow } from '@ch/data/defillama';
import { Badge } from '@ch/ui/components/badge';
import { Card, CardContent } from '@ch/ui/components/card';
import { Dropdown } from '@ch/ui/components/dropdown';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { ToggleChip } from '@ch/ui/components/toggle-chip';
import { useMemo, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { LendingMarkets } from '../components/lending-markets.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { formatPct, formatUsd } from '../lib/format.ts';
import { useYields } from '../lib/queries.ts';

type SortKey = 'tvlUsd' | 'apyPct';

export function EarnPage() {
  const yields = useYields();
  const [project, setProject] = useState<string | null>(null);
  const [stablecoinOnly, setStablecoinOnly] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('tvlUsd');

  const rows = useMemo(
    () =>
      (yields.data?.rows ?? [])
        .filter((row) => (!project || row.project === project) && (!stablecoinOnly || row.stablecoin === true))
        .sort((a, b) => (b[sortKey] ?? -1) - (a[sortKey] ?? -1)),
    [yields.data, project, stablecoinOnly, sortKey],
  );

  return (
    <>
      <PageHeader
        title="Earn"
        description="Where assets earn on Cardano mainnet: lending rates and liquidity pools. Rates are what these protocols report, not promises."
      />
      <LendingMarkets />
      <header className="enter-2 mt-10 mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl">Yield pools</h2>
          <p className="text-sm text-muted-foreground">Every Cardano pool DefiLlama tracks.</p>
        </div>
        {yields.data ? <FreshnessBadge freshness={yields.data.freshness} source={yields.data.source} /> : null}
      </header>
      <div className="enter-2 mb-4 flex flex-wrap items-center gap-2">
        <Dropdown
          label="Project"
          value={project}
          onChange={setProject}
          className="w-full sm:w-56"
          options={[
            { value: null, label: 'All projects', detail: yields.data?.rows.length },
            ...(yields.data?.projects ?? []).map((name) => ({
              value: name,
              label: name,
              detail: yields.data?.rows.filter((row) => row.project === name).length,
            })),
          ]}
        />
        <Dropdown<SortKey>
          label="Sort by"
          prefix="Sort"
          value={sortKey}
          onChange={(next) => setSortKey(next ?? 'tvlUsd')}
          options={[
            { value: 'tvlUsd', label: 'Largest TVL' },
            { value: 'apyPct', label: 'Highest APY' },
          ]}
        />
        <ToggleChip pressed={stablecoinOnly} onPressedChange={setStablecoinOnly}>
          Stablecoins only
        </ToggleChip>
      </div>
      {yields.isLoadingError ? <ErrorNotice error={yields.error} onRetry={() => void yields.refetch()} /> : null}
      <Card>
        <CardContent>
          {yields.isPending ? (
            <LoadingRows rows={10} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pool</TableHead>
                  <TableHead className="text-right">TVL</TableHead>
                  <TableHead className="text-right">APY</TableHead>
                  <TableHead className="text-right">Base / reward</TableHead>
                  <TableHead className="text-right">30d mean</TableHead>
                  <TableHead>Risk</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                      No pools match these filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => <YieldTableRow key={row.poolId} row={row} />)
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function YieldTableRow({ row }: { row: YieldRow }) {
  return (
    <TableRow>
      <TableCell>
        <div className="font-medium">{row.symbol}</div>
        <div className="text-xs text-muted-foreground">
          {row.project}
          {row.poolMeta ? ` · ${row.poolMeta}` : ''}
        </div>
      </TableCell>
      <TableCell className="text-right">{formatUsd(row.tvlUsd)}</TableCell>
      <TableCell className="text-right font-medium">{formatPct(row.apyPct, false)}</TableCell>
      <TableCell className="text-right text-muted-foreground">
        {formatPct(row.apyBasePct, false)} / {formatPct(row.apyRewardPct, false)}
      </TableCell>
      <TableCell className="text-right text-muted-foreground">{formatPct(row.apyMean30dPct, false)}</TableCell>
      <TableCell>
        <div className="flex flex-wrap gap-1">
          {row.stablecoin ? <Badge variant="secondary">Stable</Badge> : null}
          {row.ilRisk === 'yes' ? (
            <Badge variant="outline" className="border-warning/50 text-warning">
              IL risk
            </Badge>
          ) : null}
          {row.outlier ? (
            <Badge variant="outline" className="border-warning/50 text-warning">
              Outlier
            </Badge>
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  );
}
