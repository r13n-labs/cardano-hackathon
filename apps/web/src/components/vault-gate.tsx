import { Card, CardContent } from '@ch/ui/components/card';
import { Link } from '@tanstack/react-router';
import { AlertTriangleIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { type KeeperHealth, keeperTx, localKeeper, type UnsignedTx, useKeeperHealth } from '../lib/keeper.ts';
import { useWallet } from '../lib/wallet.tsx';
import { DemoVault } from './demo-vault.tsx';
import { LoadingRows } from './states.tsx';
import { ConnectCard } from './wallet-button.tsx';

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
    return (
      <div className="flex flex-col gap-8">
        <Notice>
          The agent's service is not answering, so your vault cannot be opened here right now. Your funds are safe: the
          vault is on the chain, not on this site. Try again in a minute.
        </Notice>
        <DemoVault />
      </div>
    );
  }
  if (state.status !== 'connected') {
    return (
      <div className="flex flex-col gap-8">
        <ConnectCard
          title="Connect your wallet to open your vault"
          note="A vault belongs to the wallet that created it. Use that wallet to open yours, or any wallet on Preprod to create one."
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
  return children(state.address, health.data);
}

const FIRST_STEPS: [title: string, detail: string][] = [
  ['Create your vault', 'Two signatures and a daily limit that Cardano enforces.'],
  ['Add ADA and tUSD', 'The agent trades from the vault, never from your wallet.'],
  ['Tell it when to trade', 'In plain words, to the assistant. Pause it or close the vault any time.'],
];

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
