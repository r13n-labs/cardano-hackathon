import { Button } from '@ch/ui/components/button';
import { Input } from '@ch/ui/components/input';
import { ToggleChip } from '@ch/ui/components/toggle-chip';
import { LoaderIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { Notice, NoVaultYet, TxLink, VaultGate } from '../components/vault-gate.tsx';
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

export function AutomationsPage() {
  const health = useKeeperHealth();
  return (
    <>
      <PageHeader
        title="Automations"
        description="Rules the keeper checks every 20 seconds. When one fires, it trades from your vault, inside the vault's limits."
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

  if (vault.isError) return <ErrorNotice error={vault.error} onRetry={() => void vault.refetch()} />;
  if (vault.isPending) return <LoadingRows rows={4} />;
  if (!hasVault) return <NoVaultYet />;
  return (
    <div className="enter-2 grid gap-4 lg:grid-cols-12">
      <div className="flex flex-col gap-4 lg:col-span-7">
        <Rules owner={owner} token={token} />
        <NewRuleForm owner={owner} token={token} />
      </div>
      <ActivityFeed owner={owner} className="lg:col-span-5" />
    </div>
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
        <h2 className="text-[15px]">ADA / {token} on two DEXes</h2>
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
          label="Gap"
          value={data ? pct(data.gapBps, true) : '—'}
          detail={data ? 'SundaeSwap vs Minswap' : null}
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
  const rules = useRules(owner, true);
  const { toggle, remove } = useRuleMutations(owner);

  return (
    <section className="flex flex-col rounded-2xl bg-card ring-1 ring-border">
      <header className="flex items-baseline justify-between gap-2 px-5 pt-5 pb-3">
        <h2 className="text-[15px]">Your rules</h2>
        <span className="text-xs text-muted-foreground">Checked in order; at most one trade per tick</span>
      </header>
      {rules.isError ? (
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
      <ul className="flex flex-col divide-y divide-border border-t empty:border-t-0">
        {rules.data?.map((rule) => (
          <li key={rule.id} className="flex flex-col gap-3 px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[14px] leading-snug">{rule.text}</p>
              <div className="flex shrink-0 items-center gap-1">
                <ToggleChip
                  pressed={rule.enabled}
                  onPressedChange={(enabled) => toggle.mutate({ id: rule.id, enabled })}
                  className="h-8 text-xs"
                >
                  {rule.enabled ? 'On' : 'Off'}
                </ToggleChip>
                <Button size="icon-sm" variant="ghost" aria-label="Delete rule" onClick={() => remove.mutate(rule.id)}>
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
    ['When the gap is over', pct(rule.minGapBps)],
    [`Buy ${token} with`, `${ada(rule.tradeLovelace)} ADA`],
    ['Slippage per leg', pct(rule.slippageBps)],
    ['Min profit', `${ada(rule.minProfitLovelace)} ADA`],
    ['Then wait', `${Math.round(rule.cooldownMs / 1000)} s`],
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
  { key: 'minGapPct', label: 'Trade when the gap is over', unit: '%' },
  { key: 'tradeAda', label: 'ADA per trade', unit: 'ADA' },
  { key: 'slippagePct', label: 'Slippage per leg', unit: '%' },
  { key: 'minProfitAda', label: 'Smallest profit worth it', unit: 'ADA' },
  { key: 'cooldownSec', label: 'Quiet time after a trade', unit: 's' },
];

function NewRuleForm({ owner, token }: { owner: string; token: string }) {
  const { create } = useRuleMutations(owner);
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
      `Buy ${token} where it is cheaper and sell where it is dearer when the gap is over ${draft.minGapPct}%`;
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
          Buys {token} on the cheaper DEX and sells it on the dearer one, both paid from the vault in one transaction.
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
            <label key={key} htmlFor={`rule-${key}`} className="flex flex-col gap-1.5 text-xs text-muted-foreground">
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
        {error ? <Notice>{error}</Notice> : null}
        {create.isError ? <Notice>{create.error.message}</Notice> : null}
      </form>
    </section>
  );
}

const KIND_LABEL: Record<Activity['kind'], string> = { check: 'Check', trade: 'Trade', sweep: 'Sweep', error: 'Error' };

function ActivityFeed({ owner, className }: { owner: string; className?: string }) {
  const activity = useActivity(owner, true);
  const [showChecks, setShowChecks] = useState(false);
  const entries = (activity.data ?? []).filter((entry) => showChecks || entry.kind !== 'check');

  return (
    <section className={`flex max-h-[760px] flex-col rounded-2xl bg-card ring-1 ring-border ${className ?? ''}`}>
      <header className="flex items-center justify-between gap-2 px-5 pt-5 pb-3">
        <h2 className="text-[15px]">Activity</h2>
        <ToggleChip pressed={showChecks} onPressedChange={setShowChecks} className="h-8 text-xs">
          Show checks
        </ToggleChip>
      </header>
      {activity.isError ? (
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
          {showChecks ? 'Nothing yet.' : 'No trades or sweeps yet. Turn on checks to see every price check.'}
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
            <p className={entry.kind === 'error' ? 'text-[13px] text-destructive' : 'text-[13px] leading-snug'}>
              {entry.message}
            </p>
            {entry.txHash ? <TxLink txHash={entry.txHash} label="View transaction" /> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
