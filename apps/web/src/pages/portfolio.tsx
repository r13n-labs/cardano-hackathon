import { Button } from '@ch/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@ch/ui/components/card';
import { Input } from '@ch/ui/components/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { type FormEvent, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { ConnectCard } from '../components/wallet-button.tsx';
import { formatAda, formatDate, formatQuantity, shortAddress } from '../lib/format.ts';
import { useHealth, usePortfolio } from '../lib/queries.ts';
import { useWallet } from '../lib/wallet.tsx';

export function PortfolioPage() {
  const { state } = useWallet();
  const network = useHealth().data?.network;
  const [manual, setManual] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const connected = state.status === 'connected' ? (state.stakeAddress ?? state.address) : null;
  const target = manual ?? connected;
  const portfolio = usePortfolio(target);
  const holdings = portfolio.data?.holdings;

  function lookUp(event: FormEvent) {
    event.preventDefault();
    const value = draft.trim();
    setManual(value || null);
  }

  return (
    <>
      <PageHeader
        title="Portfolio"
        description={`Balances on ${network ?? 'Cardano'}, read from the chain. Read-only.`}
      />
      <form onSubmit={lookUp} className="mb-4 flex flex-wrap gap-2">
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={network === 'mainnet' ? 'addr1… or stake1…' : 'addr_test1… or stake_test1…'}
          aria-label="Address to look up"
          className="w-full max-w-lg font-mono text-xs"
        />
        <Button type="submit" variant="secondary">
          Look up
        </Button>
        {manual && connected ? (
          <Button type="button" variant="ghost" onClick={() => setManual(null)}>
            Back to my wallet
          </Button>
        ) : null}
      </form>

      {!target ? (
        <ConnectCard
          title="Connect your wallet to see your balances"
          note="It shows your ADA, staking rewards and every token you hold. Reading only: nothing needs signing. You can also paste any address above."
        />
      ) : null}
      {portfolio.isLoadingError ? (
        <ErrorNotice error={portfolio.error} onRetry={() => void portfolio.refetch()} />
      ) : null}
      {target && portfolio.isPending ? <LoadingRows rows={4} /> : null}

      {holdings ? (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardHeader>
                <CardDescription>ADA</CardDescription>
                <CardTitle className="text-2xl">{formatAda(holdings.lovelace)}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription>Staking rewards to withdraw</CardDescription>
                <CardTitle className="text-2xl">
                  {holdings.rewardsLovelace === null ? '—' : `${formatAda(holdings.rewardsLovelace)} ADA`}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription>Native assets</CardDescription>
                <CardTitle className="text-2xl">{holdings.assets.length}</CardTitle>
              </CardHeader>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Assets</CardTitle>
              <CardDescription>
                {holdings.target.kind === 'stake' ? 'Whole account' : 'Single address'}{' '}
                <span className="font-mono">{shortAddress(holdings.target.value)}</span> · slot {holdings.tip.slot} ·
                read {formatDate(holdings.source.fetchedAt)}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {holdings.assets.length === 0 ? (
                <p className="py-4 text-sm text-muted-foreground">No native assets.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Asset</TableHead>
                      <TableHead>Fingerprint</TableHead>
                      <TableHead className="text-right">Quantity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {holdings.assets.map((asset) => (
                      <TableRow key={asset.unit}>
                        <TableCell className="font-medium">
                          {asset.name ?? shortAddress(asset.assetNameHex || asset.policyId)}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {asset.fingerprint ?? '—'}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatQuantity(asset.quantity, asset.decimals)}
                          {asset.decimals === null ? <span className="text-xs text-muted-foreground"> raw</span> : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </>
  );
}
