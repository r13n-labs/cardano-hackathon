import { Card, CardContent } from '@ch/ui/components/card';
import { Link } from '@tanstack/react-router';
import { AlertTriangleIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { type KeeperHealth, keeperTx, localKeeper, type UnsignedTx, useKeeperHealth } from '../lib/keeper.ts';
import { useWallet } from '../lib/wallet.tsx';
import { DemoVault } from './demo-vault.tsx';
import { LoadingRows } from './states.tsx';

/**
 * Renders its children only when the vault service answers and a wallet is connected, with the owner's address (the
 * wallet's change address, which names its vault) and the service's health. Everyone else sees the team's demo vault.
 */
export function VaultGate({ children }: { children: (owner: string, health: KeeperHealth) => ReactNode }) {
  const health = useKeeperHealth();
  const { state } = useWallet();

  if (health.isPending) return <LoadingRows rows={4} />;
  if (health.isLoadingError && localKeeper) {
    return (
      <Notice>
        The keeper is not running, so the vault and automations cannot be read. Start it with{' '}
        <code className="rounded bg-secondary px-1.5 py-0.5 text-xs">just frontend</code> and this page connects on its
        own.
      </Notice>
    );
  }
  if (health.isLoadingError) {
    return <DemoVault note="The agent is not answering right now, so you cannot open your own vault for the moment." />;
  }
  if (state.status !== 'connected') {
    return <DemoVault note="Connect a wallet on Preprod to create your own vault, or to see the one it has." />;
  }
  if (state.networkId !== 0) {
    return <Notice>The vault runs on preprod. Switch your wallet to preprod, then reconnect.</Notice>;
  }
  return children(state.address, health.data);
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm"
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
      <span className="flex-1 leading-relaxed">{children}</span>
    </div>
  );
}

export function NoVaultYet() {
  return (
    <Card>
      <CardContent className="py-10 text-center text-sm text-muted-foreground">
        This wallet has no vault yet.{' '}
        <Link to="/vault" className="text-link hover:underline">
          Create one
        </Link>{' '}
        first; automations trade from it.
      </CardContent>
    </Card>
  );
}

/** Has the wallet sign a transaction the vault service built, then submits it through the service. */
export async function signAndSubmit(unsigned: UnsignedTx, signTx: (tx: string) => Promise<string>) {
  const witnessSet = await signTx(unsigned.tx);
  return (await keeperTx.submit(unsigned.tx, witnessSet)).txHash;
}
