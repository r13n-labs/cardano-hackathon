import type { YieldRow } from '@harness/data/defillama';
import { Badge } from '@harness/ui/components/badge';
import { Card, CardContent } from '@harness/ui/components/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@harness/ui/components/table';
import { useMemo, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { ErrorNotice, LoadingRows, selectClass } from '../components/states.tsx';
import { formatPct, formatUsd } from '../lib/format.ts';
import { useYields } from '../lib/queries.ts';

type SortKey = 'tvlUsd' | 'apyPct';

export function YieldsPage() {
  const yields = useYields();
  const [project, setProject] = useState('');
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
        title="Yields"
        description="Cardano pools tracked by DefiLlama. APYs are past observations, not promises."
        actions={yields.data ? <FreshnessBadge freshness={yields.data.freshness} source={yields.data.source} /> : null}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select
          value={project}
          onChange={(event) => setProject(event.target.value)}
          aria-label="Project"
          className={selectClass}
        >
          <option value="">All projects</option>
          {yields.data?.projects.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          value={sortKey}
          onChange={(event) => setSortKey(event.target.value === 'apyPct' ? 'apyPct' : 'tvlUsd')}
          aria-label="Sort by"
          className={selectClass}
        >
          <option value="tvlUsd">Largest TVL</option>
          <option value="apyPct">Highest APY</option>
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={stablecoinOnly}
            onChange={(event) => setStablecoinOnly(event.target.checked)}
            className="size-4 accent-primary"
          />
          Stablecoins only
        </label>
      </div>
      {yields.isError ? <ErrorNotice error={yields.error} onRetry={() => void yields.refetch()} /> : null}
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
