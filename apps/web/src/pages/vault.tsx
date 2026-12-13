import { MIN_RULE_LIMIT_ADA } from '@ch/domain/automation';
import { Button } from '@ch/ui/components/button';
import { Input } from '@ch/ui/components/input';
import { Segmented } from '@ch/ui/components/segmented';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRightIcon, CheckIcon, ExternalLinkIcon, LoaderIcon } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { ShareBar } from '../components/data-cells.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { Steps } from '../components/steps.tsx';
import { TxLink } from '../components/tx-link.tsx';
import { Notice, PHASE_LABELS, signAndSubmit, type TxPhase, VaultGate } from '../components/vault-gate.tsx';
import { shortAddress } from '../lib/format.ts';
import {
  type Creating,
  explorerAddress,
  KeeperError,
  type KeeperHealth,
  keeperTx,
  localKeeper,
  tokenName,
  useVault,
  type VaultInfo,
  type VaultStatus,
} from '../lib/keeper.ts';
import { useWallet } from '../lib/wallet.tsx';

export function VaultPage() {
  return (
    <>
      <PageHeader
        title="Vault"
        description="Your agent trades from this separate wallet on Cardano Preprod. You choose its daily limit at setup and can close it."
      />
      <VaultGate>{(owner, health) => <VaultBody owner={owner} health={health} />}</VaultGate>
    </>
  );
}

function VaultBody({ owner, health }: { owner: string; health: KeeperHealth }) {
  const status = useVault(owner);
  if (status.isLoadingError) return <ErrorNotice error={status.error} onRetry={() => void status.refetch()} />;
  if (!status.data) return <LoadingRows rows={5} />;
  return (
    <div className="flex flex-col gap-4">
      {status.isRefetchError ? <ErrorNotice error={status.error} onRetry={() => void status.refetch()} /> : null}
      {status.data.vault ? (
        <VaultView key={status.data.vault.address} owner={owner} status={status.data} vault={status.data.vault} />
      ) : (
        <CreateVault owner={owner} agentKeyHash={health.agentKeyHash} reached={status.data.creating ?? null} />
      )}
    </div>
  );
}

const fmt = (value: number, digits = 2) =>
  value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });

type PendingAction = 'deposit' | 'close' | null;
type VaultActionProps = { owner: string; pending: PendingAction; setPending: (action: PendingAction) => void };

function VaultView({ owner, status, vault }: { owner: string; status: VaultStatus; vault: VaultInfo }) {
  const [pending, setPending] = useState<PendingAction>(null);
  const spentShare = vault.dailyLimitAda > 0 ? (vault.spentThisPeriodAda / vault.dailyLimitAda) * 100 : 0;
  const waiting = status.inbox?.waiting ?? 0;
  const token = tokenName(vault.tokenUnit);

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="Vault at a glance"
        className="enter grid gap-px overflow-hidden rounded-2xl bg-border ring-1 ring-border sm:grid-cols-2 xl:grid-cols-4"
      >
        <Readout label="Balance" value={`${fmt(vault.ada, 6)} ADA`} detail="Held in your vault" />
        <Readout label={token} value={fmt(vault.token, 6)} detail="Available for the agent to sell" />
        <Readout
          label="ADA spent since midnight UTC"
          value={`${fmt(vault.spentThisPeriodAda)} / ${fmt(vault.dailyLimitAda, 6)}`}
          detail={<ShareBar share={spentShare} lead={spentShare >= 80} />}
        />
        <Readout
          label="Waiting to collect"
          value={String(waiting)}
          detail={waiting ? 'Exchange payouts outside the vault' : 'Nothing waiting'}
        />
      </section>

      <div className="enter-2 grid gap-4 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-5 lg:col-start-8">
          <Deposit
            owner={owner}
            pending={pending}
            setPending={setPending}
            balances={{ ADA: vault.ada, [token]: vault.token }}
            token={token}
          />
          <section className="flex flex-col gap-3 rounded-2xl bg-card p-5 ring-1 ring-border">
            <h2 className="text-[15px]">Automations</h2>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              Set or pause trading rules and see the agent’s recent activity on Minswap and SundaeSwap.
            </p>
            <Button variant="outline" nativeButton={false} render={<Link to="/automations" />} className="self-start">
              Open automations
              <ArrowRightIcon />
            </Button>
          </section>
        </div>
        <section className="flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-border lg:col-span-7 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <header className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px]">What the agent can do</h2>
            <span className="text-xs text-muted-foreground">Enforced by Cardano</span>
          </header>
          <ul className="flex flex-col divide-y divide-border text-[13px]">
            <Rule ok>Place swaps on Minswap and SundaeSwap</Rule>
            <Rule ok>Send funds back to you</Rule>
            <Rule ok>Spend up to {fmt(vault.dailyLimitAda, 6)} ADA a day, including order fees and deposits</Rule>
            <Rule ok>Have the exchanges pay into a holding address that can only pay this vault</Rule>
            <Rule>Pay itself or anyone else</Rule>
            <Rule>Cancel an order (only you can)</Rule>
            <Rule>Use vault funds for the agent’s network fees</Rule>
          </ul>
          <dl className="grid gap-x-4 gap-y-2 border-t pt-4 text-xs sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">Vault</dt>
            <dd>
              <AddressLink address={vault.address} />
            </dd>
            {status.inbox ? (
              <>
                <dt className="text-muted-foreground">Holding address</dt>
                <dd>
                  <AddressLink address={status.inbox.address} />
                </dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Agent key</dt>
            <dd className="font-mono">{shortAddress(vault.agentKeyHash)}</dd>
          </dl>
        </section>

        <Close owner={owner} pending={pending} setPending={setPending} waiting={waiting} />
      </div>
    </div>
  );
}

function Readout({ label, value, detail }: { label: string; value: string; detail: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 bg-card px-5 py-3 sm:gap-2 sm:py-5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-[26px] leading-tight font-medium tracking-tight wrap-anywhere tabular-nums">{value}</span>
      <span className="min-h-4 text-xs text-muted-foreground">{detail}</span>
    </div>
  );
}

function Rule({ ok = false, children }: { ok?: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span
        className={
          ok
            ? 'mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] bg-foreground text-background'
            : 'mt-0.5 grid size-4 shrink-0 place-items-center rounded-[5px] border border-destructive/40 text-destructive'
        }
        aria-hidden
      >
        {ok ? <CheckIcon className="size-3" strokeWidth={3} /> : <span className="text-[11px] leading-none">×</span>}
      </span>
      <span className={ok ? '' : 'text-muted-foreground'}>
        <span className="sr-only">{ok ? 'Allowed: ' : 'Blocked: '}</span>
        {children}
      </span>
    </li>
  );
}

function AddressLink({ address }: { address: string }) {
  return (
    <a
      href={explorerAddress(address)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-link hover:underline"
    >
      {shortAddress(address)}
      <ExternalLinkIcon className="size-3" />
    </a>
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

type DepositState =
  | { kind: 'confirming'; txHash: string; amount: number; unit: string; from: number; since: number }
  | { kind: 'updated' | 'delayed'; txHash: string; amount: number; unit: string }
  | { kind: 'error'; message: string };

const DECIMAL = /^\d+(?:\.\d{1,6})?$/;

function Deposit({
  owner,
  pending,
  setPending,
  balances,
  token,
}: VaultActionProps & { balances: Record<string, number>; token: string }) {
  const { signTx } = useWallet();
  const client = useQueryClient();
  const [amount, setAmount] = useState('50');
  const [unit, setUnit] = useState('ADA');
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [state, setState] = useState<DepositState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // A payout can also change the balance. Show what we observe and link to the actual transaction.
  const confirming = state?.kind === 'confirming' ? state : null;
  const balance = balances[confirming?.unit ?? unit] ?? 0;
  useEffect(() => {
    if (!confirming) return;
    const increased = Math.round((balance - confirming.from) * 1e6) >= Math.round(confirming.amount * 1e6);
    if (increased || now - confirming.since >= 120_000) {
      setState({
        kind: increased ? 'updated' : 'delayed',
        txHash: confirming.txHash,
        amount: confirming.amount,
        unit: confirming.unit,
      });
      setPending(null);
      return;
    }
    const timer = setTimeout(() => {
      setNow(Date.now());
      void client.invalidateQueries({ queryKey: ['keeper', 'vault', owner] }, { cancelRefetch: false });
    }, 3_000);
    return () => clearTimeout(timer);
  }, [confirming, balance, client, owner, now, setPending]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const value = Number(amount);
    if (!DECIMAL.test(amount.trim()) || !Number.isFinite(value) || value <= 0)
      return setState({ kind: 'error', message: `Enter a positive ${unit} amount with up to 6 decimal places.` });
    if (!localKeeper && (value < 1 || value > 1_000_000))
      return setState({ kind: 'error', message: `Enter a deposit between 1 and 1,000,000 ${unit}.` });
    setPending('deposit');
    setPhase('preparing');
    setState(null);
    try {
      const txHash = await signAndSubmit(
        () => keeperTx.deposit(owner, unit === 'ADA' ? { ada: value } : { token: value }),
        signTx,
        setPhase,
      );
      setNow(Date.now());
      setState({ kind: 'confirming', txHash, amount: value, unit, from: balance, since: Date.now() });
    } catch (error) {
      setPending(null);
      setState({ kind: 'error', message: errorText(error) });
    } finally {
      setPhase(null);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-5 ring-1 ring-border">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px]">Add funds</h2>
        <fieldset disabled={!!pending} className="disabled:pointer-events-none disabled:opacity-60">
          <Segmented
            label="Asset"
            value={unit}
            onChange={(next) => {
              setUnit(next);
              setState(null);
            }}
            options={[
              { value: 'ADA', label: 'ADA' },
              { value: token, label: token },
            ]}
          />
        </fieldset>
      </header>
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <div className="relative min-w-36 flex-1">
          <Input
            value={amount}
            disabled={!!pending}
            onChange={(event) => {
              setAmount(event.target.value);
              setState(null);
            }}
            inputMode="decimal"
            aria-label={`${unit} to deposit`}
            className="pr-14 tabular-nums"
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
            {unit}
          </span>
        </div>
        <Button
          type="submit"
          disabled={!!pending}
          className="max-w-full whitespace-normal leading-tight max-sm:px-2 max-sm:text-xs"
        >
          {phase ? <LoaderIcon className="animate-spin" /> : null}
          {phase ? PHASE_LABELS[phase] : confirming ? 'Sent' : 'Deposit'}
        </Button>
      </form>
      {state?.kind === 'confirming' ? (
        <div className="flex items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-xs" role="status">
          <LoaderIcon className="size-3.5 animate-spin" />
          <span className="flex-1">
            Sent {fmt(state.amount, 6)} {state.unit}. Checking balance ·{' '}
            {Math.max(0, Math.round((now - state.since) / 1000))} s
          </span>
          <TxLink txHash={state.txHash} />
        </div>
      ) : state?.kind === 'updated' || state?.kind === 'delayed' ? (
        <div className="flex items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-xs" role="status">
          {state.kind === 'updated' ? <CheckIcon className="size-3.5 text-positive" strokeWidth={3} /> : null}
          <span className="flex-1">
            Sent {fmt(state.amount, 6)} {state.unit}.{' '}
            {state.kind === 'updated'
              ? 'Vault balance updated.'
              : 'Balance update delayed. Check the transaction before trying again.'}
          </span>
          <TxLink txHash={state.txHash} />
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {balances[token] === 0 ? (
            <>
              Automations need both ADA and {token}.{' '}
              <Link to="/trade" search={{ side: 'buy', amount: '25' }} className="text-link hover:underline">
                Buy {token}
              </Link>
            </>
          ) : (
            'Your wallet shows the transaction before you sign. Preprod confirms in about 20–60 s.'
          )}
        </p>
      )}
      {state?.kind === 'error' ? <Notice>{state.message}</Notice> : null}
    </section>
  );
}

function Close({ owner, pending, setPending, waiting }: VaultActionProps & { waiting: number }) {
  const { signTx } = useWallet();
  const [armed, setArmed] = useState(false);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [result, setResult] = useState<{ txHash: string } | { error: string } | null>(null);
  const closing = pending === 'close';
  const blocked = pending !== null;
  useEffect(() => {
    if (blocked) setArmed(false);
  }, [blocked]);

  async function close() {
    if (blocked) return;
    if (!armed) return setArmed(true);
    setPending('close');
    setPhase('preparing');
    setResult(null);
    try {
      setResult({ txHash: await signAndSubmit(() => keeperTx.close(owner), signTx, setPhase) });
    } catch (error) {
      setPending(null);
      setResult({ error: errorText(error) });
    } finally {
      setPhase(null);
      setArmed(false);
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-2xl bg-card p-5 ring-1 ring-border lg:col-span-5">
      <h2 className="text-[15px]">Close the vault</h2>
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        Closing returns the vault balance to your wallet and removes all rules. Open orders and uncollected payouts are
        outside that balance.
      </p>
      {waiting > 0 && !closing ? (
        <p role="status" className="text-sm text-warning">
          {waiting} {waiting === 1 ? 'payout is' : 'payouts are'} still waiting. Closing now can leave these funds
          inaccessible. Wait for the agent to collect them.
        </p>
      ) : null}
      {armed && !blocked ? (
        <p role="status" className="text-[13px] leading-relaxed">
          Pause your rules in{' '}
          <Link to="/automations" className="text-link hover:underline">
            Automations
          </Link>{' '}
          and wait for all orders to settle before signing. You cannot undo this.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="destructive"
          onClick={() => void close()}
          disabled={blocked}
          className="max-w-full whitespace-normal leading-tight max-sm:px-2 max-sm:text-xs"
        >
          {closing ? <LoaderIcon className="animate-spin" /> : null}
          {phase
            ? PHASE_LABELS[phase]
            : closing
              ? 'Closing…'
              : armed
                ? waiting
                  ? 'Close without payouts'
                  : 'Sign to close'
                : 'Close vault'}
        </Button>
        {armed && !blocked ? (
          <Button variant="ghost" onClick={() => setArmed(false)}>
            Keep vault
          </Button>
        ) : null}
      </div>
      {result && 'txHash' in result ? (
        <p role="status" className="text-xs">
          Closing <TxLink txHash={result.txHash} />. This page updates when your vault closes.
        </p>
      ) : null}
      {result && 'error' in result ? <Notice>{result.error}</Notice> : null}
    </section>
  );
}

type CreateStep = 'members' | Creating;

const STEPS: { key: CreateStep; label: string }[] = [
  { key: 'members', label: 'Sign the member list (you and the agent)' },
  { key: 'members-confirming', label: 'Wait for it to confirm' },
  { key: 'vault', label: 'Sign the vault and its rules' },
  { key: 'vault-confirming', label: 'Wait for the vault to confirm' },
];

const STEP_DETAILS: Record<TxPhase | 'confirming', string> = {
  preparing: 'Preparing the transaction, a few seconds',
  signing: 'Your wallet is asking you to approve it',
  sending: 'Sending it to Cardano',
  confirming: 'Usually 20 to 60 seconds',
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function CreateVault({
  owner,
  agentKeyHash,
  reached,
}: {
  owner: string;
  agentKeyHash: string;
  /** The step an earlier attempt got to, on this page or another: it continues from there. */
  reached: Creating | null;
}) {
  const { signTx } = useWallet();
  // The member list has no daily limit. On resume, ask for it again instead of assuming the default.
  const [limit, setLimit] = useState(reached ? '' : '100');
  const [step, setStep] = useState<CreateStep | null>(null);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [txs, setTxs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const client = useQueryClient();
  const confirming = reached === 'members-confirming' || reached === 'vault-confirming';
  const busy = step !== null || confirming;
  const submitted = reached === 'vault-confirming' || step === 'vault-confirming';

  // Leaving the page ends the attempt, so a forgotten one cannot ask the wallet to sign later. Coming back continues it.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    const dailyLimitAda = Number(limit);
    if (busy) return;
    if (!DECIMAL.test(limit.trim()) || !Number.isFinite(dailyLimitAda) || dailyLimitAda <= 0)
      return setError('Enter a positive daily limit with up to 6 decimal places.');
    if (!localKeeper && (dailyLimitAda < 10 || dailyLimitAda > 100_000))
      return setError('Set a daily limit between 10 and 100,000 ADA.');
    setError(null);
    setTxs([]);
    // Before the first answer, which takes a few seconds: the click must show at once, and count only once.
    setStep(reached ?? 'members');
    setPhase('preparing');
    try {
      // The API answers twice: the member list, then (once that confirms) the vault. 409 means not yet.
      while (!left.current) {
        let unsigned: Awaited<ReturnType<typeof keeperTx.createVault>>;
        try {
          unsigned = await keeperTx.createVault(owner, dailyLimitAda);
        } catch (cause) {
          if (cause instanceof KeeperError && cause.notReady) {
            setStep('members-confirming');
            setPhase(null);
            await sleep(5_000);
            continue;
          }
          throw cause;
        }
        if (left.current) return;
        const isVault = unsigned.step === 'vault';
        const ready = unsigned;
        setStep(isVault ? 'vault' : 'members');
        const txHash = await signAndSubmit(async () => ready, signTx, setPhase);
        setPhase(null);
        setTxs((current) => [...current, txHash]);
        if (isVault) break;
        setStep('members-confirming');
        await sleep(5_000);
      }
      // useVault polls; once the keeper registers the confirmed vault, this form gives way to the vault view.
      setStep('vault-confirming');
    } catch (cause) {
      setError(errorText(cause));
      setStep(null);
      setPhase(null);
      void client.invalidateQueries({ queryKey: ['keeper', 'vault', owner] });
    }
  }

  const current = STEPS.findIndex((s) => s.key === (step ?? reached));

  return (
    <div className="enter grid gap-4 lg:grid-cols-12">
      <section className="flex flex-col gap-5 rounded-2xl bg-card p-6 ring-1 ring-border lg:col-span-7">
        <div className="flex flex-col gap-2">
          <h2 className="text-[20px]">{reached || step ? 'Vault setup' : 'Create your vault'}</h2>
          <p className="max-w-[52ch] text-[13px] leading-relaxed text-muted-foreground">
            {submitted
              ? 'Both transactions have been sent. Your vault will open here when Cardano confirms it.'
              : 'Set the most your agent can spend each day on Minswap and SundaeSwap. The limit resets at midnight UTC and is fixed for the life of this vault.'}
          </p>
        </div>
        <form onSubmit={create} className="flex flex-col gap-3">
          {!submitted ? (
            <>
              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground" htmlFor="daily-limit">
                Daily limit
                <div className="relative max-w-60">
                  <Input
                    id="daily-limit"
                    placeholder="Enter a limit"
                    value={limit}
                    onChange={(event) => {
                      setLimit(event.target.value);
                      setError(null);
                    }}
                    inputMode="decimal"
                    disabled={busy}
                    className="pr-12 tabular-nums text-foreground"
                  />
                  <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs">ADA</span>
                </div>
              </label>
              {!localKeeper ? (
                <p className="max-w-[52ch] text-xs leading-relaxed text-muted-foreground">
                  Choose 10 to 100,000 ADA. Automations need at least {MIN_RULE_LIMIT_ADA} ADA per day, including order
                  fees and deposits.
                </p>
              ) : null}
            </>
          ) : null}
          <Button
            type="submit"
            size="lg"
            disabled={busy}
            className="max-w-full self-start whitespace-normal leading-tight max-sm:px-2 max-sm:text-xs"
          >
            {busy ? <LoaderIcon className="animate-spin" /> : null}
            {busy
              ? phase
                ? PHASE_LABELS[phase]
                : 'Waiting for confirmation'
              : reached
                ? 'Continue setup'
                : 'Create vault'}
          </Button>
        </form>
        {error ? <Notice>{error}</Notice> : null}
      </section>

      <section className="flex flex-col gap-4 rounded-2xl bg-card p-6 ring-1 ring-border lg:col-span-5">
        <h2 className="text-[15px]">Two signatures, about a minute</h2>
        <Steps
          steps={STEPS.map((s, index) => ({
            label: s.label,
            state: index < current ? 'done' : index === current && busy ? 'active' : 'waiting',
            detail: index === current && busy ? STEP_DETAILS[phase ?? 'confirming'] : null,
          }))}
        />
        {txs.length ? (
          <p className="flex flex-wrap gap-3 text-xs">
            {txs.map((txHash) => (
              <TxLink key={txHash} txHash={txHash} />
            ))}
          </p>
        ) : null}
        <p className="border-t pt-4 text-xs text-muted-foreground">
          Setup takes about 15 test ADA, including 1–2 ADA in network fees. Most comes back when you close the vault.
          Agent key <span className="font-mono">{shortAddress(agentKeyHash)}</span>.
        </p>
      </section>
    </div>
  );
}
