import { useQuery } from '@tanstack/react-query';
import { ExternalLinkIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { getJson } from '../lib/api.ts';
import { formatAge } from '../lib/format.ts';
import { explorerAddress } from '../lib/keeper.ts';
import { ShareBar } from './data-cells.tsx';
import { ErrorNotice, LoadingRows } from './states.tsx';
import { TxLink } from './tx-link.tsx';

interface VaultEvent {
  txHash: string;
  at: string;
  kind: 'trade' | 'collect' | 'deposit' | 'create' | 'other';
  exchanges: string[];
  adaChange: string;
}

interface DemoVaultInfo {
  address: string;
  ada: string;
  tokens: { name: string; amount: string }[];
  spentTodayAda: string;
  dailyLimitAda: string;
  events: VaultEvent[];
}

/** The team's own vault, as an example for someone who has none open. Nothing in it can be changed or signed. */
export function DemoVault() {
  const vault = useQuery({
    queryKey: ['vault', 'demo'],
    queryFn: ({ signal }) => getJson<DemoVaultInfo>('/api/vault/demo', signal),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex flex-col gap-1">
          <h2 className="flex flex-wrap items-center gap-3 text-[15px]">
            Team demo vault
            <span className="tag h-6" data-tone="warn">
              <span className="dot" />
              Read only
            </span>
          </h2>
          <p className="text-[13px] text-muted-foreground">
            Follow our agent's trades on Cardano Preprod. This example updates every minute.
          </p>
        </div>
        {vault.data ? (
          <a
            href={explorerAddress(vault.data.address)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-[13px] text-link underline-offset-4 hover:underline"
          >
            View on Cardanoscan
            <ExternalLinkIcon className="size-3.5" />
          </a>
        ) : null}
      </header>
      {vault.isError ? <ErrorNotice error={vault.error} onRetry={() => void vault.refetch()} /> : null}
      {vault.data ? <Details vault={vault.data} /> : vault.isPending ? <LoadingRows rows={6} /> : null}
    </div>
  );
}

function Details({ vault }: { vault: DemoVaultInfo }) {
  const limit = Number(vault.dailyLimitAda);
  const share = limit > 0 ? (Number(vault.spentTodayAda) / limit) * 100 : 0;
  return (
    <>
      <section
        aria-label="Demo vault at a glance"
        className="enter-2 grid gap-px overflow-hidden rounded-2xl bg-border ring-1 ring-border sm:grid-cols-3"
      >
        <Figure label="Balance" value={`${Number(vault.ada).toFixed(2)} ADA`} detail="Held by the vault script" />
        <Figure
          label="Spent since midnight UTC"
          value={`${Number(vault.spentTodayAda).toFixed(2)} of ${limit} ADA`}
          detail={<ShareBar share={share} lead={share >= 80} />}
        />
        <Figure
          label="Tokens"
          value={vault.tokens[0] ? `${Number(vault.tokens[0].amount).toFixed(2)} ${vault.tokens[0].name}` : 'None'}
          detail={vault.tokens
            .slice(1)
            .map((token) => `${Number(token.amount).toFixed(2)} ${token.name}`)
            .join(', ')}
        />
      </section>
      <section className="enter-3 rounded-2xl bg-card ring-1 ring-border">
        <header className="flex flex-col gap-1 px-5 pt-5 pb-3">
          <h2 className="text-[15px]">Recent demo vault activity</h2>
          <p className="max-w-[72ch] text-xs leading-relaxed text-muted-foreground">
            The agent places orders on Minswap and SundaeSwap. Each change below shows how much ADA entered or left the
            vault, including deposits and payouts.
          </p>
        </header>
        {!vault.events.length ? <p className="px-5 pb-5 text-sm text-muted-foreground">No recent activity.</p> : null}
        <ul>
          {vault.events.map((event) => (
            <li
              key={event.txHash}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/70 px-5 py-3 text-[13px]"
            >
              <span>{describe(event)}</span>
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                <span>{event.adaChange} ADA</span>
                <span>{formatAge(Math.max(0, Math.round((Date.now() - Date.parse(event.at)) / 1000)))}</span>
                <TxLink txHash={event.txHash} />
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function describe(event: VaultEvent): string {
  switch (event.kind) {
    case 'trade':
      return `Placed orders on ${event.exchanges.join(' and ')}`;
    case 'collect':
      return 'Collected a trade result into the vault';
    case 'deposit':
      return 'Owner added funds';
    case 'create':
      return 'Vault created';
    default:
      return 'Vault updated';
  }
}

function Figure({ label, value, detail }: { label: string; value: string; detail: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 bg-card px-5 py-5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-[22px] leading-tight font-medium tracking-tight wrap-anywhere tabular-nums">{value}</span>
      <span className="flex min-h-4 items-center text-xs text-muted-foreground">{detail}</span>
    </div>
  );
}
