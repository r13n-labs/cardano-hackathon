import { Badge } from '@ch/ui/components/badge';
import { Button } from '@ch/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@ch/ui/components/card';
import { Link, useParams } from '@tanstack/react-router';
import { cn } from 'cn';
import { ArrowLeftIcon, ExternalLinkIcon } from 'lucide-react';

import { PageHeader } from '../components/app-shell.tsx';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { changeTone, formatPct, formatUsd } from '../lib/format.ts';
import { useProtocol } from '../lib/queries.ts';

export function ProtocolPage() {
  const { slug } = useParams({ from: '/research/$slug' });
  const result = useProtocol(slug);
  const protocol = result.data?.protocol;

  return (
    <>
      <Button variant="ghost" size="sm" className="mb-3" nativeButton={false} render={<Link to="/research" />}>
        <ArrowLeftIcon />
        All protocols
      </Button>
      {result.isLoadingError ? <ErrorNotice error={result.error} /> : null}
      {result.isPending ? <LoadingRows rows={4} /> : null}
      {protocol && result.data ? (
        <>
          <PageHeader
            title={protocol.name}
            description={protocol.category ?? 'Uncategorized'}
            actions={<FreshnessBadge freshness={result.data.freshness} source={result.data.source} />}
          />
          <div className="grid gap-4 sm:grid-cols-3">
            <Metric label="TVL on Cardano" value={formatUsd(protocol.cardanoTvlUsd)} />
            <Metric
              label="Change"
              value={
                <>
                  <span className={changeTone(protocol.change1dPct)}>{formatPct(protocol.change1dPct)}</span>
                  <span className="text-sm text-muted-foreground"> 1d · </span>
                  <span className={changeTone(protocol.change7dPct)}>{formatPct(protocol.change7dPct)}</span>
                  <span className="text-sm text-muted-foreground"> 7d</span>
                </>
              }
            />
            <Metric
              label="TVL on all chains"
              value={formatUsd(protocol.totalTvlUsd)}
              hint={`${protocol.chainCount} chain${protocol.chainCount === 1 ? '' : 's'}`}
            />
          </div>
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>About</CardTitle>
              <CardDescription className="flex flex-wrap gap-2">
                {protocol.symbol ? <Badge variant="secondary">{protocol.symbol}</Badge> : null}
                {protocol.listedAt ? (
                  <Badge variant="outline">Listed {new Date(protocol.listedAt).getFullYear()}</Badge>
                ) : null}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-sm">
              <p className={cn(!protocol.description && 'text-muted-foreground')}>
                {protocol.description ?? 'DefiLlama has no description for this protocol.'}
              </p>
              {protocol.url ? (
                <a
                  href={protocol.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex w-fit items-center gap-1.5 text-link hover:underline"
                >
                  {new URL(protocol.url).hostname}
                  <ExternalLinkIcon className="size-3.5" />
                </a>
              ) : null}
            </CardContent>
          </Card>
        </>
      ) : null}
    </>
  );
}

function Metric({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl">{value}</CardTitle>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardHeader>
    </Card>
  );
}
