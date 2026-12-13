import { Card, CardContent } from '@ch/ui/components/card';
import { Link } from '@tanstack/react-router';
import { AlertTriangleIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';

import { type KeeperHealth, keeperTx, localKeeper, type UnsignedTx, useKeeperHealth } from '../lib/keeper.ts';
import { useWallet } from '../lib/wallet.tsx';
import { DemoVault } from './demo-vault.tsx';
import { ErrorNotice, LoadingRows } from './states.tsx';
import { ConnectCard } from './wallet-button.tsx';

/**
 * Renders its children only when the vault service answers and a wallet is connected, with the owner's address (the
 * wallet's change address, which names its vault) and the service's health. Everyone else sees the team's demo vault.
 */
export function VaultGate({
  children,
  automations = false,
}: {
  children: (owner: string, health: KeeperHealth) => ReactNode;
  automations?: boolean;
}) {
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
    return (
      <div className="flex flex-col gap-8">
        <ErrorNotice error={health.error} onRetry={() => void health.refetch()} />
        <DemoVault />
      </div>
    );
  }
  if (state.status !== 'connected') {
    return (
      <div className="flex flex-col gap-8">
        <ConnectCard
          title={automations ? 'Connect your wallet to manage automations' : 'Connect your wallet to open your vault'}
          note="Connect the wallet you used to create your vault. To get started with a new vault, use a wallet on Cardano Preprod."
        >
          <ol className="grid gap-px overflow-hidden rounded-xl bg-border ring-1 ring-border sm:grid-cols-3">
            {FIRST_STEPS.map(([title, detail], index) => (
              <li key={title} className="flex flex-col gap-1 bg-popover p-4">
                <span className="flex items-center gap-2 text-[13px] font-medium">
                  <span className="grid size-5 shrink-0 place-items-center rounded-md bg-secondary text-[11px] tabular-nums">
                    {index + 1}
                  </span>
                  {title}
                </span>
                <span className="text-xs leading-relaxed text-muted-foreground">{detail}</span>
              </li>
            ))}
          </ol>
        </ConnectCard>
        <DemoVault />
      </div>
    );
  }
  if (state.networkId !== 0) {
    return (
      <ConnectCard
        title="Your wallet is on another network"
        note="The vault runs on Preprod, Cardano's test network. Switch your wallet there and this page continues on its own."
      />
    );
  }
  // A wallet change must also reset pending forms and confirmations, even when both vaults are cached.
  return <Fragment key={state.address}>{children(state.address, health.data)}</Fragment>;
}

const FIRST_STEPS: [title: string, detail: string][] = [
  ['Create your vault', 'Two signatures and a daily limit that Cardano enforces.'],
  ['Add ADA and tUSD', 'The agent trades from the vault, never from your wallet.'],
  ['Set a trading rule', 'Add a rule in Automations or ask the assistant to draft one. You can pause each rule.'],
];

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm"
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
      <span className="min-w-0 flex-1 leading-relaxed wrap-anywhere">{children}</span>
    </div>
  );
}

export function NoVaultYet({ creating = false }: { creating?: boolean }) {
  return (
    <Card>
      <CardContent className="py-10 text-center text-sm text-muted-foreground">
        {creating ? 'Finish setting up your vault to use automations.' : 'You need a vault to run automations.'}{' '}
        <Link to="/vault" className="text-link hover:underline">
          {creating ? 'View setup' : 'Create a vault'}
        </Link>
      </CardContent>
    </Card>
  );
}

/** Prepares a transaction, has the wallet sign it and sends it, saying where it is at each point. */
export async function signAndSubmit(
  prepare: () => Promise<UnsignedTx>,
  signTx: (tx: string) => Promise<string>,
  onPhase: (phase: TxPhase) => void,
): Promise<string> {
  onPhase('preparing');
  const unsigned = await prepare();
  onPhase('signing');
  const witnessSet = await signTx(unsigned.tx);
  onPhase('sending');
  return (await keeperTx.submit(unsigned.tx, witnessSet)).txHash;
}

/** What is happening between a click and a sent transaction. Preparing alone takes a few seconds. */
export type TxPhase = 'preparing' | 'signing' | 'sending';

export const PHASE_LABELS: Record<TxPhase, string> = {
  preparing: 'Preparing',
  signing: 'Approve it in your wallet',
  sending: 'Sending',
};
