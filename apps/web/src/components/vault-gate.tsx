import { Card, CardContent } from '@ch/ui/components/card';
import { Link } from '@tanstack/react-router';
import { AlertTriangleIcon, ExternalLinkIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import {
  explorerTx,
  type KeeperHealth,
  keeperConfigured,
  keeperTx,
  type UnsignedTx,
  useKeeperHealth,
} from '../lib/keeper.ts';
import { useWallet } from '../lib/wallet.tsx';
import { LoadingRows } from './states.tsx';

/**
 * Renders its children only when the protocol API answers and a wallet is connected, with the owner's address (the
 * wallet's change address, which names its vault) and the API's health.
 */
export function VaultGate({ children }: { children: (owner: string, health: KeeperHealth) => ReactNode }) {
  const health = useKeeperHealth();
  const { state } = useWallet();

  if (!keeperConfigured) return <ServiceOffline />;
  if (health.isPending) return <LoadingRows rows={4} />;
  if (health.isError) {
    return (
      <Notice>
        The agent's service is not running, so the vault and automations cannot be read. Start it with{' '}
        <code className="rounded bg-secondary px-1.5 py-0.5 text-xs">just frontend</code> and this page connects on its
        own.
      </Notice>
    );
  }
  if (state.status !== 'connected') {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Connect a wallet to see its vault. The vault belongs to the wallet that created it.
        </CardContent>
      </Card>
    );
  }
  if (state.networkId !== 0) {
    return <Notice>The vault runs on preprod. Switch your wallet to preprod, then reconnect.</Notice>;
  }
  return children(state.address, health.data);
}

const EVIDENCE_URL = 'https://github.com/r13n-labs/cardano-hackathon#deployed-on-preprod';

/** A deployment without the agent's service: says so plainly and points at what the vault has done on preprod. */
function ServiceOffline() {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-10 text-center text-sm text-muted-foreground">
        <p className="max-w-[60ch] leading-relaxed">
          The agent's service is not online here yet, so vaults cannot be opened from this site. The vault itself runs
          on preprod, and every trade it has made is public.
        </p>
        <a
          href={EVIDENCE_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-link hover:underline"
        >
          See its transactions
          <ExternalLinkIcon className="size-3.5" />
        </a>
      </CardContent>
    </Card>
  );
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

export function TxLink({ txHash, label }: { txHash: string; label?: string }) {
  return (
    <a
      href={explorerTx(txHash)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-xs text-link hover:underline"
    >
      {label ?? `${txHash.slice(0, 8)}…`}
      <ExternalLinkIcon className="size-3" />
    </a>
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

/** Has the wallet sign a transaction the protocol API built, then submits it through the API. */
export async function signAndSubmit(unsigned: UnsignedTx, signTx: (tx: string) => Promise<string>) {
  const witnessSet = await signTx(unsigned.tx);
  return (await keeperTx.submit(unsigned.tx, witnessSet)).txHash;
}
