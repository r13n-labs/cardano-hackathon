import { resolveWalletNetwork } from '@ch/domain/network';
import { Button } from '@ch/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@ch/ui/components/card';
import { Input } from '@ch/ui/components/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ch/ui/components/table';
import { RefreshCwIcon } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { ConnectCard } from '../components/wallet-button.tsx';
import { formatAda, formatDate, formatQuantity, shortAddress } from '../lib/format.ts';
import { addressProblem } from '../lib/portfolio.ts';
import { useHealth, usePortfolio } from '../lib/queries.ts';
import { useWallet } from '../lib/wallet.tsx';

export function PortfolioPage() {
  const { state } = useWallet();
  const health = useHealth();
  const network = health.data?.network;
  const [manual, setManual] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const mismatch = state.status === 'connected' && network && resolveWalletNetwork(state.networkId, network) === null;
  const connected = state.status === 'connected' && !mismatch ? (state.stakeAddress ?? state.address) : null;
  const target = manual ?? connected;
  const portfolio = usePortfolio(target);
  const holdings = portfolio.data?.holdings;

  function lookUp(event: FormEvent) {
    event.preventDefault();
    if (!network) return;
    const value = draft.trim();
    const issue = addressProblem(value, network);
    setProblem(issue);
    if (issue) {
      input.current?.focus();
      return;
    }
    setDraft(value);
    if (target === value && !portfolio.isFetching) void portfolio.refetch();
    setManual(value);
  }

  function clearLookup() {
    setManual(null);
    setProblem(null);
    setDraft('');
    input.current?.focus();
  }

  return (
    <>
      <PageHeader
        title="Portfolio"
        description={`Look up a single address on ${network ?? 'Cardano'}, or use a stake address for the whole account and its rewards. No signature required.`}
      />
      <form onSubmit={lookUp} className="mb-6 flex flex-col gap-2">
        <label htmlFor="address" className="text-sm font-medium">
          Payment or stake address
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            ref={input}
            id="address"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setProblem(null);
            }}
            placeholder={network === 'mainnet' ? 'addr1… or stake1…' : 'addr_test1… or stake_test1…'}
            aria-invalid={!!problem}
            aria-describedby={problem ? 'address-problem' : undefined}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="max-w-xl basis-full sm:min-w-60 sm:flex-1"
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={!network || (portfolio.isFetching && draft.trim() === target)}
          >
            Look up
          </Button>
          {manual || draft ? (
            <Button type="button" variant="ghost" onClick={clearLookup}>
              {manual && connected ? 'Back to my wallet' : 'Clear'}
            </Button>
          ) : null}
        </div>
        {problem ? (
          <p id="address-problem" role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        ) : null}
        {health.isLoadingError ? <ErrorNotice error={health.error} onRetry={() => void health.refetch()} /> : null}
      </form>

      {!target ? (
        mismatch ? (
          <ConnectCard
            title="Switch your wallet network"
            note={`Choose ${network} in your wallet to see its balances, or look up an address above.`}
          />
        ) : (
          <ConnectCard title="View your wallet" note="Connect to see your ADA, staking rewards and native assets." />
        )
      ) : (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base">
            <span className="block text-sm text-muted-foreground">{manual ? 'Address lookup' : 'My wallet'}</span>
            {shortAddress(target)}
          </h2>
          {holdings ? (
            <Button
              variant="outline"
              size="sm"
              disabled={portfolio.isFetching}
              onClick={() => void portfolio.refetch()}
            >
              <RefreshCwIcon className={portfolio.isFetching ? 'animate-spin' : ''} />
              {portfolio.isFetching ? 'Refreshing…' : 'Refresh'}
            </Button>
          ) : null}
        </div>
      )}
      {portfolio.isError ? (
        <div className="mb-4">
          {portfolio.isRefetchError ? (
            <p role="alert" className="text-sm text-warning">
              Refresh failed. Showing the last balances we could read.
            </p>
          ) : (
            <ErrorNotice error={portfolio.error} onRetry={() => void portfolio.refetch()} />
          )}
        </div>
      ) : null}
      {target && portfolio.isPending ? <LoadingRows rows={4} /> : null}

      {holdings ? (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardDescription>ADA</CardDescription>
                <CardTitle className="text-xl sm:text-2xl wrap-anywhere">{formatAda(holdings.lovelace)}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription>Available staking rewards</CardDescription>
                <CardTitle className="text-xl sm:text-2xl wrap-anywhere">
                  {holdings.rewardsLovelace === null ? (
                    <span className="text-sm">Use a stake address</span>
                  ) : (
                    `${formatAda(holdings.rewardsLovelace)} ADA`
                  )}
                </CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <CardDescription>Native assets</CardDescription>
                <CardTitle className="text-xl sm:text-2xl wrap-anywhere">{holdings.assets.length}</CardTitle>
              </CardHeader>
            </Card>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Assets</CardTitle>
              <CardDescription>
                {holdings.target.kind === 'stake' ? 'Whole account' : 'Single address'} ·{' '}
                {holdings.source.provider === 'koios' ? 'Koios' : 'Blockfrost'} · slot {holdings.tip.slot} · read{' '}
                {formatDate(holdings.source.fetchedAt)}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {holdings.assets.length === 0 ? (
                <p className="py-4 text-sm text-muted-foreground">No native assets found.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Asset</TableHead>
                      <TableHead className="hidden lg:table-cell">Fingerprint</TableHead>
                      <TableHead className="text-right">Quantity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {holdings.assets.map((asset) => (
                      <TableRow key={asset.unit}>
                        <TableCell className="max-w-40 py-2 font-medium whitespace-normal wrap-anywhere">
                          {asset.name ?? shortAddress(asset.assetNameHex || asset.policyId)}
                          <span className="block text-xs text-muted-foreground lg:hidden">
                            {shortAddress(asset.fingerprint ?? asset.unit)}
                          </span>
                        </TableCell>
                        <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">
                          {asset.fingerprint ?? '—'}
                        </TableCell>
                        <TableCell className="max-w-40 text-right whitespace-normal wrap-anywhere">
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
