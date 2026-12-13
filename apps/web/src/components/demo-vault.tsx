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
  });

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex flex-col gap-1">
          <h2 className="flex items-center gap-3 text-[15px]">
            Example: our team's vault
            <span className="tag h-6" data-tone="warn">
              <span className="dot" />
              Not yours
            </span>
          </h2>
          <p className="text-[13px] text-muted-foreground">
            A real vault on preprod that our agent trades from, read live from the chain.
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
      {vault.isLoadingError ? (
        <ErrorNotice error={vault.error} onRetry={() => void vault.refetch()} />
      ) : vault.data ? (
        <Details vault={vault.data} />
      ) : (
        <LoadingRows rows={6} />
      )}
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
          label="Spent today"
          value={`${Number(vault.spentTodayAda).toFixed(0)} of ${limit.toFixed(0)} ADA`}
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
          <h2 className="text-[15px]">What the agent has done</h2>
          <p className="max-w-[72ch] text-xs leading-relaxed text-muted-foreground">
            Every trade was signed by the agent alone and approved on-chain by the vault's rules: orders only on allowed
            exchanges, results only back to the vault, never past the daily limit.
          </p>
        </header>
        <ul>
          {vault.events.map((event) => (
            <li
              key={event.txHash}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/70 px-5 py-3 text-[13px]"
            >
              <span>{describe(event)}</span>
              <span className="flex items-center gap-4 text-xs text-muted-foreground tabular-nums">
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
      return `Traded on ${event.exchanges.join(' and ')}`;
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
      <span className="text-[22px] leading-none font-medium tracking-tight tabular-nums">{value}</span>
      <span className="flex min-h-4 items-center text-xs text-muted-foreground">{detail}</span>
    </div>
  );
}
