import { Button } from '@ch/ui/components/button';
import { Input } from '@ch/ui/components/input';
import { ToggleChip } from '@ch/ui/components/toggle-chip';
import { Link } from '@tanstack/react-router';
import { LoaderIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { TxLink } from '../components/tx-link.tsx';
import { Notice, NoVaultYet, VaultGate } from '../components/vault-gate.tsx';
import { formatAge } from '../lib/format.ts';
import {
  type Activity,
  type ArbRule,
  type KeeperHealth,
  type NewRule,
  pushPrice,
  tokenName,
  useActivity,
  useKeeperHealth,
  useMarket,
  useRuleMutations,
  useRules,
  useVault,
  type Venue,
} from '../lib/keeper.ts';
import { useWallet } from '../lib/wallet.tsx';

export function AutomationsPage() {
  const health = useKeeperHealth();
  return (
    <>
      <PageHeader
        title="Automations"
        description="The agent checks your rules every minute. When one matches, it trades from your vault, within the vault's limits."
      />
      <div className="flex flex-col gap-4">
        {/* Prices are public: shown before any wallet connects. */}
        {health.data ? <MarketStrip health={health.data} token={tokenName(health.data.tokenUnit)} /> : null}
        <VaultGate>{(owner, keeper) => <AutomationsBody owner={owner} health={keeper} />}</VaultGate>
      </div>
    </>
  );
}

function AutomationsBody({ owner, health }: { owner: string; health: KeeperHealth }) {
  const vault = useVault(owner);
  const hasVault = Boolean(vault.data?.vault);
  const token = tokenName(health.tokenUnit);

  if (vault.isLoadingError) return <ErrorNotice error={vault.error} onRetry={() => void vault.refetch()} />;
  if (vault.isPending) return <LoadingRows rows={4} />;
  if (!hasVault) return <NoVaultYet />;
  return (
    <div className="enter-2 grid gap-4 lg:grid-cols-12">
      <div className="flex flex-col gap-4 lg:col-span-7">
        {vault.data.vault?.token === 0 ? <NeedsToken token={token} /> : null}
        <Rules owner={owner} token={token} />
        <NewRuleForm owner={owner} token={token} />
      </div>
      <ActivityFeed owner={owner} className="lg:col-span-5" />
    </div>
  );
}

/** A trade buys and sells at the same moment, so the agent can only sell what the vault held before it. */
function NeedsToken({ token }: { token: string }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-dashed border-foreground/25 px-5 py-4 text-[13px] leading-relaxed">
      <p className="text-muted-foreground">
        Your vault holds no {token} yet. Each trade sells some on one exchange while buying it back on the other, so the
        agent needs a little to start with: about 10 {token} covers a 15 ADA rule.
      </p>
      <p className="flex flex-wrap gap-x-5 gap-y-1">
        <Link
          to="/trade"
          search={{ side: 'buy', amount: '25' }}
          className="text-link underline-offset-4 hover:underline"
        >
          1. Buy {token} on Trade
        </Link>
        <Link to="/vault" className="text-link underline-offset-4 hover:underline">
          2. Add it to your vault
        </Link>
      </p>
    </section>
  );
}

const pct = (bps: number, signed = false) => `${signed && bps > 0 ? '+' : ''}${(bps / 100).toFixed(2)}%`;
const ada = (lovelace: number) => (lovelace / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 2 });

function MarketStrip({ health, token }: { health: KeeperHealth; token: string }) {
  const market = useMarket();
  const data = market.data;
  const age = data ? Math.max(0, Math.round((Date.now() - data.at) / 1000)) : null;
  const cheaper: Venue | null = data ? (data.prices.minswap <= data.prices.sundae ? 'minswap' : 'sundae') : null;

  return (
    <section className="enter flex flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3">
        <h2 className="text-[15px]">{token} price on two exchanges</h2>
        <div className="flex items-center gap-2">
          <span className="tag" data-tone={health.prices === 'live' ? 'signal' : 'warn'}>
            <span className="dot" />
            {health.prices === 'live' ? 'Live preprod pools' : 'Simulated pools'}
          </span>
          {age !== null ? <span className="text-xs text-muted-foreground">read {formatAge(age)}</span> : null}
        </div>
      </header>
      <div className="grid gap-px bg-border sm:grid-cols-3">
        <Readout
          label="Minswap"
          value={data ? data.prices.minswap.toFixed(4) : '—'}
          detail={data ? `ADA per ${token}${cheaper === 'minswap' ? ' · cheaper' : ''}` : 'Waiting for the first read'}
        />
        <Readout
          label="SundaeSwap"
          value={data ? data.prices.sundae.toFixed(4) : '—'}
          detail={data ? `ADA per ${token}${cheaper === 'sundae' ? ' · cheaper' : ''}` : null}
        />
        <Readout
          label="Price difference"
          value={data ? pct(Math.abs(data.gapBps)) : '—'}
          detail={data && cheaper ? `${token} cheaper on ${cheaper === 'minswap' ? 'Minswap' : 'SundaeSwap'}` : null}
          signal={data ? Math.abs(data.gapBps) >= 100 : false}
        />
      </div>
      {health.prices === 'fake' ? <DemoControls /> : null}
    </section>
  );
}

function Readout({
  label,
  value,
  detail,
  signal = false,
}: {
  label: string;
  value: string;
  detail: ReactNode;
  signal?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2 bg-card px-5 py-5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2 text-[28px] leading-none font-medium tracking-tight tabular-nums">
        {value}
        {signal ? <span className="size-2 bg-primary" aria-hidden /> : null}
      </span>
      <span className="min-h-4 text-xs text-muted-foreground">{detail}</span>
    </div>
  );
}

function DemoControls() {
  const [busy, setBusy] = useState<Venue | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function push(venue: Venue) {
    setBusy(venue);
    setError(null);
    try {
      await pushPrice(venue, 3);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not move the price.');
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-dashed px-5 py-3 text-xs text-muted-foreground">
      <span className="mr-1">Demo: move a simulated pool</span>
      {(['minswap', 'sundae'] as const).map((venue) => (
        <Button key={venue} size="xs" variant="outline" disabled={busy !== null} onClick={() => void push(venue)}>
          {busy === venue ? <LoaderIcon className="animate-spin" /> : null}
          {venue === 'minswap' ? 'Minswap' : 'SundaeSwap'} +3%
        </Button>
      ))}
      {error ? <span className="text-destructive">{error}</span> : null}
    </div>
  );
}

function Rules({ owner, token }: { owner: string; token: string }) {
  const { signMessage } = useWallet();
  const rules = useRules(owner, true);
  const { toggle, remove } = useRuleMutations(owner, signMessage);
  const failed = toggle.error ?? remove.error;
  const changing = toggle.isPending || remove.isPending;

  return (
    <section className="flex flex-col rounded-2xl bg-card ring-1 ring-border">
      <header className="flex items-baseline justify-between gap-2 px-5 pt-5 pb-3">
        <h2 className="text-[15px]">Your rules</h2>
        <span className="text-xs text-muted-foreground">Checked in order, one trade at a time</span>
      </header>
      {rules.isLoadingError ? (
        <div className="px-5 pb-5">
          <ErrorNotice error={rules.error} />
        </div>
      ) : null}
      {rules.isPending ? (
        <div className="px-5 pb-5">
          <LoadingRows rows={2} />
        </div>
      ) : null}
      {rules.data?.length === 0 ? (
        <p className="px-5 pb-5 text-[13px] text-muted-foreground">No rules yet. Add one below.</p>
      ) : null}
      {failed ? (
        <div className="px-5 pb-5">
          <Notice>{failed.message}</Notice>
        </div>
      ) : null}
      <ul className="flex flex-col divide-y divide-border border-t empty:border-t-0">
        {rules.data?.map((rule) => (
          <li key={rule.id} className="flex flex-col gap-3 px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[14px] leading-snug">{rule.text}</p>
              <div className="flex shrink-0 items-center gap-1">
                <ToggleChip
                  pressed={rule.enabled}
                  disabled={changing}
                  onPressedChange={(enabled) => toggle.mutate({ id: rule.id, enabled })}
                  className="h-8 text-xs"
                >
                  {rule.enabled ? 'On' : 'Off'}
                </ToggleChip>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Delete rule"
                  disabled={changing}
                  onClick={() => remove.mutate(rule.id)}
                >
                  <Trash2Icon />
                </Button>
              </div>
            </div>
            <RuleTerms rule={rule} token={token} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function RuleTerms({ rule, token }: { rule: ArbRule; token: string }) {
  const terms = [
    ['Trades when prices differ by over', pct(rule.minGapBps)],
    [`Buy ${token} with`, `${ada(rule.tradeLovelace)} ADA`],
    ['Max price slip', pct(rule.slippageBps)],
    ['Min profit', `${ada(rule.minProfitLovelace)} ADA`],
    ['Waits after a trade', `${Math.round(rule.cooldownMs / 1000)} s`],
  ];
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
      {terms.map(([label, value]) => (
        <div key={label} className="flex gap-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
      {rule.lastFiredAt ? (
        <div className="flex gap-1.5">
          <dt className="text-muted-foreground">Last fired</dt>
          <dd>{formatAge(Math.round((Date.now() - rule.lastFiredAt) / 1000))}</dd>
        </div>
      ) : null}
    </dl>
  );
}

const DEFAULT_RULE: NewRule = {
  text: '',
  minGapPct: 2,
  tradeAda: 15,
  slippagePct: 1,
  minProfitAda: 0,
  cooldownSec: 60,
};

const FIELDS: { key: Exclude<keyof NewRule, 'text'>; label: string; unit: string }[] = [
  { key: 'minGapPct', label: 'Price difference over', unit: '%' },
  { key: 'tradeAda', label: 'ADA per trade', unit: 'ADA' },
  { key: 'slippagePct', label: 'Max price slip', unit: '%' },
  { key: 'minProfitAda', label: 'Min profit', unit: 'ADA' },
  { key: 'cooldownSec', label: 'Wait after a trade', unit: 's' },
];

function NewRuleForm({ owner, token }: { owner: string; token: string }) {
  const { signMessage } = useWallet();
  const { create } = useRuleMutations(owner, signMessage);
  const [draft, setDraft] = useState<Record<keyof NewRule, string>>(
    () =>
      Object.fromEntries(Object.entries(DEFAULT_RULE).map(([k, v]) => [k, String(v)])) as Record<keyof NewRule, string>,
  );
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const numbers = FIELDS.map(({ key }) => [key, Number(draft[key])] as const);
    if (numbers.some(([, value]) => !Number.isFinite(value) || value < 0)) {
      return setError('Every number must be zero or more.');
    }
    setError(null);
    const text =
      draft.text.trim() ||
      `Buy ${token} where it is cheaper and sell where it is dearer when prices differ by over ${draft.minGapPct}%`;
    create.mutate(
      { ...(Object.fromEntries(numbers) as Omit<NewRule, 'text'>), text },
      {
        onSuccess: () => setDraft((current) => ({ ...current, text: '' })),
      },
    );
  }

  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-border">
      <header className="flex flex-col gap-1">
        <h2 className="text-[15px]">New arbitrage rule</h2>
        <p className="text-xs text-muted-foreground">
          Buys {token} on the exchange where it is cheaper and sells it where it is dearer, both from your vault in one
          transaction.
        </p>
      </header>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <label htmlFor="rule-text" className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          In your words
          <Input
            id="rule-text"
            value={draft.text}
            onChange={(event) => setDraft({ ...draft, text: event.target.value })}
            placeholder={`Catch ${token} price gaps between Minswap and SundaeSwap`}
            className="text-foreground"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {FIELDS.map(({ key, label, unit }) => (
            <label
              key={key}
              htmlFor={`rule-${key}`}
              className="flex flex-col justify-between gap-1.5 text-xs text-muted-foreground"
            >
              {label}
              <div className="relative">
                <Input
                  id={`rule-${key}`}
                  value={draft[key]}
                  onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
                  inputMode="decimal"
                  className="pr-12 tabular-nums text-foreground"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2">{unit}</span>
              </div>
            </label>
          ))}
        </div>
        <Button type="submit" disabled={create.isPending} className="self-start">
          {create.isPending ? <LoaderIcon className="animate-spin" /> : <PlusIcon />}
          Add rule
        </Button>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Your wallet signs a short message the first time, to prove the vault is yours. It moves nothing.
        </p>
        {error ? <Notice>{error}</Notice> : null}
        {create.isError ? <Notice>{create.error.message}</Notice> : null}
      </form>
    </section>
  );
}

const KIND_LABEL: Record<Activity['kind'], string> = {
  check: 'Waiting',
  trade: 'Bought & sold',
  sweep: 'Collected',
  error: 'Failed',
};

/** Older log entries were written in the keeper's internal terms; show them in the same plain words as new ones. */
function plainMessage(entry: Activity): string {
  const { message } = entry;
  // A vault spend the vault's own scripts reject fails while the transaction is built, before anything is sent.
  if (entry.kind === 'error' && /script evaluation failed/.test(message)) {
    return "The vault's on-chain rules refused this trade (for example the daily limit), so nothing was sent or spent";
  }
  if (message.startsWith('Moved DEX results')) return 'Collected what the exchanges paid out and put it in your vault';
  const trade = /^Gap (-?[\d.]+)%: buy on (\w+) with ([\d.]+) ADA, sell on (\w+), expected \+([\d.]+) ADA/.exec(
    message,
  );
  if (trade) {
    const venue = (v: string | undefined) => (v === 'sundae' ? 'SundaeSwap' : 'Minswap');
    return `Bought on ${venue(trade[2])} with ${trade[3]} ADA and sold on ${venue(trade[4])}. Prices differed by ${Math.abs(Number(trade[1])).toFixed(2)}%; expected +${trade[5]} ADA before the exchanges' fees`;
  }
  if (message === "No trade: the last trade's orders are still open")
    return 'Waiting for the exchanges to finish the last trade';
  if (message === 'No trade: cooling down after the last trade') return 'Waiting a moment after the last trade';
  if (message === "No trade: gap below the rule's minimum") return 'Prices are too close to trade';
  if (entry.kind === 'error' && /BadInputsUTxO|All inputs are spent/.test(message)) {
    return 'Chain data was a few seconds behind, so the network turned this transaction down. Nothing was spent';
  }
  if (entry.kind === 'error' && message.startsWith('the ledger refused')) {
    return 'The network turned this transaction down. Nothing was spent';
  }
  return message;
}

function ActivityFeed({ owner, className }: { owner: string; className?: string }) {
  const activity = useActivity(owner, true);
  const [showChecks, setShowChecks] = useState(false);
  const entries = (activity.data ?? []).filter((entry) => showChecks || entry.kind !== 'check');

  return (
    <section className={`flex max-h-[760px] flex-col rounded-2xl bg-card ring-1 ring-border ${className ?? ''}`}>
      <header className="flex items-center justify-between gap-2 px-5 pt-5 pb-3">
        <h2 className="text-[15px]">Activity</h2>
        <ToggleChip pressed={showChecks} onPressedChange={setShowChecks} className="h-8 text-xs">
          Show waiting
        </ToggleChip>
      </header>
      {activity.isLoadingError ? (
        <div className="px-5 pb-5">
          <ErrorNotice error={activity.error} />
        </div>
      ) : null}
      {activity.isPending ? (
        <div className="px-5 pb-5">
          <LoadingRows rows={5} />
        </div>
      ) : null}
      {activity.data && entries.length === 0 ? (
        <p className="px-5 pb-5 text-[13px] text-muted-foreground">
          {showChecks ? 'Nothing yet.' : 'No trades yet. Turn on "Show waiting" to see every price check.'}
        </p>
      ) : null}
      <ol className="flex flex-col divide-y divide-border overflow-y-auto border-t empty:border-t-0">
        {entries.map((entry, index) => (
          <li key={`${entry.at}-${index}`} className="flex flex-col gap-1.5 px-5 py-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span
                className="tag"
                data-tone={entry.kind === 'trade' ? 'signal' : entry.kind === 'error' ? 'warn' : undefined}
              >
                <span className="dot" />
                {KIND_LABEL[entry.kind]}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {new Date(entry.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            </div>
            <p
              className={
                entry.kind === 'error'
                  ? 'text-[13px] break-words text-destructive'
                  : 'text-[13px] leading-snug break-words'
              }
            >
              {plainMessage(entry)}
            </p>
            {entry.txHash ? <TxLink txHash={entry.txHash} label="View transaction" /> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
