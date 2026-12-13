import { ORDER_OVERHEAD_ADA } from '@ch/domain/automation';
import { Button } from '@ch/ui/components/button';
import { Input } from '@ch/ui/components/input';
import { toast } from '@ch/ui/components/sonner';
import { ToggleChip } from '@ch/ui/components/toggle-chip';
import { Link } from '@tanstack/react-router';
import { LoaderIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { TxLink } from '../components/tx-link.tsx';
import { Notice, NoVaultYet, VaultGate } from '../components/vault-gate.tsx';
import {
  DEFAULT_DRAFT,
  FIELDS,
  parseRule,
  type RuleDraft,
  type RuleProblem,
  ruleCapacityProblem,
} from '../lib/automation.ts';
import { formatAge } from '../lib/format.ts';
import {
  type Activity,
  type ArbRule,
  type KeeperHealth,
  localKeeper,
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
        description="Set when your agent can trade on Preprod. It checks enabled rules every minute and can place orders without asking you to sign again."
      />
      <div className="flex flex-col gap-4">
        {/* Prices are public: shown before any wallet connects. */}
        {health.data ? <MarketStrip health={health.data} token={tokenName(health.data.tokenUnit)} /> : null}
        <VaultGate automations>{(owner, keeper) => <AutomationsBody owner={owner} health={keeper} />}</VaultGate>
      </div>
    </>
  );
}

function AutomationsBody({ owner, health }: { owner: string; health: KeeperHealth }) {
  const vault = useVault(owner);
  const token = tokenName(health.tokenUnit);

  if (vault.isLoadingError) return <ErrorNotice error={vault.error} onRetry={() => void vault.refetch()} />;
  if (vault.isPending) return <LoadingRows rows={4} />;
  if (!vault.data.vault) return <NoVaultYet creating={Boolean(vault.data.creating)} />;
  return (
    <div className="enter-2 grid items-start gap-4 lg:grid-cols-12">
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
        {vault.isRefetchError ? <ErrorNotice error={vault.error} onRetry={() => void vault.refetch()} /> : null}
        {vault.data.vault.token === 0 ? <NeedsToken token={token} /> : null}
        <Rules owner={owner} token={token} />
        <NewRuleForm owner={owner} token={token} dailyLimit={vault.data.vault.dailyLimitAda} />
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
        The agent needs both ADA and {token} in the vault. You can add a rule now, but it cannot trade until you deposit{' '}
        {token}.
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
const ada = (lovelace: number) => (lovelace / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 6 });

function MarketStrip({ health, token }: { health: KeeperHealth; token: string }) {
  const market = useMarket();
  const data = market.data;
  const age = data ? Math.max(0, Math.round((Date.now() - data.at) / 1000)) : null;
  const cheaper: Venue | null = data?.gapBps ? (data.gapBps > 0 ? 'minswap' : 'sundae') : null;

  return (
    <section className="enter flex flex-col overflow-hidden rounded-2xl bg-card ring-1 ring-border">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3">
        <h2 className="text-[15px]">{token} price on two exchanges</h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="tag" data-tone={!market.isError && data && health.prices === 'live' ? 'signal' : 'warn'}>
            <span className="dot" />
            {market.isError ? 'Prices unavailable' : health.prices === 'live' ? 'Live pools' : 'Simulated pools'}
          </span>
          {age !== null ? <span className="text-xs text-muted-foreground">read {formatAge(age)}</span> : null}
        </div>
      </header>
      {market.isError ? (
        <div className="p-4">
          <ErrorNotice error={market.error} onRetry={() => void market.refetch()} />
        </div>
      ) : null}
      {data ? (
        <div className="grid gap-px bg-border sm:grid-cols-3">
          <Readout label="Minswap" value={data.prices.minswap.toFixed(4)} detail={`ADA per ${token}`} />
          <Readout label="SundaeSwap" value={data.prices.sundae.toFixed(4)} detail={`ADA per ${token}`} />
          <Readout
            label="Price difference"
            value={pct(Math.abs(data.gapBps))}
            detail={
              cheaper
                ? `${token} cheaper on ${cheaper === 'minswap' ? 'Minswap' : 'SundaeSwap'}`
                : 'No measurable price gap'
            }
          />
        </div>
      ) : market.isError ? null : (
        <p role="status" className="px-5 py-4 text-sm text-muted-foreground">
          {market.isPending
            ? 'Reading prices…'
            : 'Waiting for both exchanges to report prices. Checking every 15 seconds.'}
        </p>
      )}
      {health.prices === 'fake' ? <DemoControls /> : null}
    </section>
  );
}

function Readout({ label, value, detail }: { label: string; value: string; detail: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 bg-card px-5 py-3 sm:gap-2 sm:py-5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2 text-[28px] leading-none font-medium tracking-tight tabular-nums">
        {value}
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
      <span className="mr-1">Adjust a simulated price</span>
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
  const [deleting, setDeleting] = useState<string | null>(null);
  const failed = toggle.error ?? remove.error;
  const changing = toggle.isPending || remove.isPending;

  return (
    <section className="flex flex-col rounded-2xl bg-card ring-1 ring-border">
      <header className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 pb-3">
        <h2 className="text-[15px]">Your rules</h2>
        <span className="text-xs text-muted-foreground">Checked in order, one trade at a time</span>
      </header>
      {rules.isError ? (
        <div className="px-5 pb-5">
          <ErrorNotice error={rules.error} onRetry={() => void rules.refetch()} />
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
            <div className="flex items-start justify-between gap-3 max-sm:flex-col">
              <p className="min-w-0 text-[14px] leading-snug wrap-anywhere">{rule.text}</p>
              <div className="flex shrink-0 items-center gap-1">
                {deleting === rule.id ? (
                  <>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={changing}
                      onClick={() => {
                        toggle.reset();
                        remove.mutate(rule.id, {
                          onSuccess: () => toast.success('Rule deleted'),
                          onSettled: () => setDeleting(null),
                        });
                      }}
                    >
                      {remove.isPending ? <LoaderIcon className="animate-spin" /> : null}
                      {remove.isPending ? 'Deleting…' : 'Confirm delete'}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={changing} onClick={() => setDeleting(null)}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <ToggleChip
                      pressed={rule.enabled}
                      disabled={changing}
                      onPressedChange={(enabled) => {
                        setDeleting(null);
                        remove.reset();
                        toggle.mutate(
                          { id: rule.id, enabled },
                          {
                            onSuccess: () => toast.success(enabled ? 'Rule enabled' : 'Rule paused'),
                          },
                        );
                      }}
                      className="h-8 text-xs"
                    >
                      {toggle.isPending && toggle.variables.id === rule.id ? (
                        <LoaderIcon className="size-3 animate-spin" />
                      ) : null}
                      {rule.enabled ? 'On' : 'Off'}
                      <span className="sr-only"> for {rule.text}</span>
                    </ToggleChip>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Delete rule ${rule.text}`}
                      title="Delete rule"
                      disabled={changing}
                      onClick={() => setDeleting(rule.id)}
                      className="hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2Icon />
                    </Button>
                  </>
                )}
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
    ['Minimum price gap', pct(rule.minGapBps)],
    [`Buy ${token} with`, `${ada(rule.tradeLovelace)} ADA`],
    ['Max slippage', pct(rule.slippageBps)],
    ['Min profit before fees', `${ada(rule.minProfitLovelace)} ADA`],
    ['Waits after a trade', `${rule.cooldownMs / 1000} s`],
  ];
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
      {terms.map(([label, value]) => (
        <div key={label} className="flex gap-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="shrink-0 tabular-nums">{value}</dd>
        </div>
      ))}
      {rule.lastFiredAt ? (
        <div className="flex gap-1.5">
          <dt className="text-muted-foreground">Last trade</dt>
          <dd>{formatAge(Math.round((Date.now() - rule.lastFiredAt) / 1000))}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function NewRuleForm({ owner, token, dailyLimit }: { owner: string; token: string; dailyLimit: number }) {
  const { signMessage } = useWallet();
  const { create } = useRuleMutations(owner, signMessage);
  const [draft, setDraft] = useState(DEFAULT_DRAFT);
  const [error, setError] = useState<RuleProblem | null>(null);
  const overLimit = ruleCapacityProblem(Number(draft.tradeAda), dailyLimit, localKeeper);

  function edit(key: keyof RuleDraft, value: string) {
    setDraft({ ...draft, [key]: value });
    setError(null);
    create.reset();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (create.isPending || overLimit) return;
    const rule = parseRule(draft, token, localKeeper);
    if ('message' in rule) {
      setError(rule);
      document.getElementById(`rule-${rule.key}`)?.focus();
      return;
    }
    setError(null);
    create.mutate(rule, {
      onSuccess: () => {
        setDraft((current) => ({ ...current, text: '' }));
        toast.success('Rule added and enabled', { description: 'You can pause it under Your rules.' });
      },
    });
  }

  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-border">
      <header className="flex flex-col gap-1">
        <h2 className="text-[15px]">New arbitrage rule</h2>
        <p className="text-xs text-muted-foreground">
          The agent buys {token} on the cheaper exchange and sells it on the other. Both orders use funds from your
          vault.
        </p>
      </header>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <label htmlFor="rule-text" className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          Rule name (optional)
          <Input
            id="rule-text"
            value={draft.text}
            onChange={(event) => edit('text', event.target.value)}
            disabled={create.isPending}
            maxLength={200}
            placeholder={`${token} price gaps`}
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
                  onChange={(event) => edit(key, event.target.value)}
                  disabled={create.isPending}
                  aria-invalid={error?.key === key}
                  aria-describedby={error?.key === key ? 'rule-error' : undefined}
                  inputMode="decimal"
                  className="pr-12 tabular-nums text-foreground"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2">{unit}</span>
              </div>
            </label>
          ))}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Both orders count toward your {dailyLimit} ADA daily limit, including {ORDER_OVERHEAD_ADA} ADA for fees and
          refundable deposits. The profit threshold excludes processing fees, so a trade can still lose ADA.
        </p>
        {overLimit ? <Notice>{overLimit}</Notice> : null}
        <Button type="submit" disabled={create.isPending || !!overLimit} className="self-start">
          {create.isPending ? <LoaderIcon className="animate-spin" /> : <PlusIcon />}
          {create.isPending ? 'Adding rule…' : 'Add and enable rule'}
        </Button>
        <p className="text-xs leading-relaxed text-muted-foreground">
          New rules are active immediately.{' '}
          {localKeeper ? null : 'Your wallet may ask you to sign a message to verify ownership.'}
        </p>
        {error ? (
          <Notice>
            <span id="rule-error">{error.message}</span>
          </Notice>
        ) : null}
        {create.isError ? <Notice>{create.error.message}</Notice> : null}
      </form>
    </section>
  );
}

const KIND_LABEL: Record<Activity['kind'], string> = {
  check: 'Rule check',
  trade: 'Orders sent',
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
    return `Placed a buy order on ${venue(trade[2])} for ${trade[3]} ADA and a sell order on ${venue(trade[4])}. Prices differed by ${Math.abs(Number(trade[1])).toFixed(2)}%. Expected +${trade[5]} ADA before fees.`;
  }
  if (entry.kind === 'trade')
    return message
      .replace(/^Bought /, 'Sent orders to buy ')
      .replace('and sold it on', 'and sell it on')
      .replace('; expected', '. Expected');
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
  const latest = activity.data?.[0];

  return (
    <section
      className={`flex max-h-[760px] min-w-0 flex-col rounded-2xl bg-card ring-1 ring-border ${className ?? ''}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5 pb-3">
        <h2 className="text-[15px]">Activity</h2>
        <ToggleChip pressed={showChecks} onPressedChange={setShowChecks} className="h-8 text-xs">
          Show checks
        </ToggleChip>
      </header>
      {activity.isError ? (
        <div className="px-5 pb-5">
          <ErrorNotice error={activity.error} onRetry={() => void activity.refetch()} />
        </div>
      ) : null}
      {activity.isPending ? (
        <div className="px-5 pb-5">
          <LoadingRows rows={5} />
        </div>
      ) : null}
      {!showChecks && latest?.kind === 'check' ? (
        <div className="px-5 pb-4 text-[13px] leading-relaxed wrap-anywhere">
          <p className="text-xs text-muted-foreground">
            Last check · {formatAge(Math.max(0, Math.round((Date.now() - latest.at) / 1000)))}
          </p>
          {plainMessage(latest)}
        </div>
      ) : null}
      {activity.data && !activity.data.length ? (
        <p className="px-5 pb-5 text-[13px] text-muted-foreground">
          No activity yet. Once a rule is enabled, its checks and orders appear here.
        </p>
      ) : null}
      <ol className="flex flex-col divide-y divide-border overflow-y-auto border-t empty:border-t-0">
        {entries.map((entry, index) => (
          <li key={`${entry.at}-${index}`} className="flex flex-col gap-1.5 px-5 py-3 wrap-anywhere">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
              <span
                className="tag whitespace-nowrap"
                data-tone={entry.kind === 'trade' ? 'signal' : entry.kind === 'error' ? 'warn' : undefined}
              >
                <span className="dot" />
                {KIND_LABEL[entry.kind]}
              </span>
              <time
                className="text-right text-muted-foreground tabular-nums"
                dateTime={new Date(entry.at).toISOString()}
              >
                {new Date(entry.at).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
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
