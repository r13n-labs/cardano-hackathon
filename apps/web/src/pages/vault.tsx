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
        description="The wallet your agent trades from. You own it; the agent co-signs; the chain enforces the rules."
      />
      <VaultGate>{(owner, health) => <VaultBody owner={owner} health={health} />}</VaultGate>
    </>
  );
}

function VaultBody({ owner, health }: { owner: string; health: KeeperHealth }) {
  const status = useVault(owner);
  if (status.isLoadingError) return <ErrorNotice error={status.error} onRetry={() => void status.refetch()} />;
  if (!status.data) return <LoadingRows rows={5} />;
  if (!status.data.vault) {
    return <CreateVault owner={owner} agentKeyHash={health.agentKeyHash} reached={status.data.creating ?? null} />;
  }
  return <VaultView owner={owner} status={status.data} vault={status.data.vault} />;
}

const fmt = (value: number, digits = 2) =>
  value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits });

function VaultView({ owner, status, vault }: { owner: string; status: VaultStatus; vault: VaultInfo }) {
  const spentShare = vault.dailyLimitAda > 0 ? (vault.spentThisPeriodAda / vault.dailyLimitAda) * 100 : 0;
  const waiting = status.inbox?.waiting ?? 0;
  const token = tokenName(vault.tokenUnit);

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="Vault at a glance"
        className="enter grid gap-px overflow-hidden rounded-2xl bg-border ring-1 ring-border sm:grid-cols-2 xl:grid-cols-4"
      >
        <Readout label="Balance" value={`${fmt(vault.ada)} ADA`} detail="Held by the vault script" />
        <Readout label={token} value={fmt(vault.token, 4)} detail="The agent sells from this when it trades" />
        <Readout
          label="ADA spent today"
          value={`${fmt(vault.spentThisPeriodAda)} / ${fmt(vault.dailyLimitAda)}`}
          detail={<ShareBar share={spentShare} lead={spentShare >= 80} />}
        />
        <Readout
          label="Waiting to collect"
          value={String(waiting)}
          detail={waiting ? 'Exchange payouts the agent will collect shortly' : 'Nothing waiting'}
        />
      </section>

      <div className="enter-2 grid gap-4 lg:grid-cols-12">
        <section className="flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-border lg:col-span-7">
          <header className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px]">What the agent can do</h2>
            <span className="text-xs text-muted-foreground">Enforced by Cardano, not by the agent</span>
          </header>
          <ul className="flex flex-col divide-y divide-border text-[13px]">
            <Rule ok>Place swaps on Minswap and SundaeSwap</Rule>
            <Rule ok>Send funds back to you</Rule>
            <Rule ok>Spend at most {fmt(vault.dailyLimitAda)} ADA a day, counted from midnight UTC</Rule>
            <Rule ok>Have the exchanges pay into a holding address that can only pay this vault</Rule>
            <Rule>Pay itself or anyone else</Rule>
            <Rule>Cancel an order: only you can</Rule>
            <Rule>Take fees from the vault: the agent pays its own</Rule>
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

        <div className="flex flex-col gap-4 lg:col-span-5">
          <Deposit owner={owner} balances={{ ADA: vault.ada, [token]: vault.token }} token={token} />
          <section className="flex flex-col gap-3 rounded-2xl bg-card p-5 ring-1 ring-border">
            <h2 className="text-[15px]">Automations</h2>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              Tell the agent when to trade. It watches Minswap and SundaeSwap and trades from this vault, within the
              rules on the left.
            </p>
            <Button variant="outline" nativeButton={false} render={<Link to="/automations" />} className="self-start">
              Open automations
              <ArrowRightIcon />
            </Button>
          </section>
          <Close owner={owner} />
        </div>
      </div>
    </div>
  );
}

function Readout({ label, value, detail }: { label: string; value: string; detail: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 bg-card px-5 py-5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-[28px] leading-none font-medium tracking-tight tabular-nums">{value}</span>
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
  | { kind: 'confirmed'; txHash: string; amount: number; unit: string; seconds: number }
  | { kind: 'error'; message: string };

function Deposit({ owner, balances, token }: { owner: string; balances: Record<string, number>; token: string }) {
  const { signTx } = useWallet();
  const client = useQueryClient();
  const [amount, setAmount] = useState('50');
  const [unit, setUnit] = useState('ADA');
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const busy = phase !== null;
  const [state, setState] = useState<DepositState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // While a deposit confirms, re-read the vault every 3 s (blocks land about every 20 s) and tick the clock.
  const confirming = state?.kind === 'confirming' ? state : null;
  const balance = balances[confirming?.unit ?? unit] ?? 0;
  useEffect(() => {
    if (!confirming) return;
    if (balance > confirming.from) {
      setState({
        kind: 'confirmed',
        txHash: confirming.txHash,
        amount: confirming.amount,
        unit: confirming.unit,
        seconds: Math.round((Date.now() - confirming.since) / 1000),
      });
      return;
    }
    const timer = setInterval(() => {
      setNow(Date.now());
      void client.invalidateQueries({ queryKey: ['keeper', 'vault', owner] });
    }, 3_000);
    return () => clearInterval(timer);
  }, [confirming, balance, client, owner]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0)
      return setState({ kind: 'error', message: `Enter an amount of ${unit} above zero.` });
    if (busy) return;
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
      setState({ kind: 'error', message: errorText(error) });
    } finally {
      setPhase(null);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-5 ring-1 ring-border">
      <header className="flex items-center justify-between gap-3">
        <h2 className="text-[15px]">Add funds</h2>
        <Segmented
          label="Asset"
          value={unit}
          onChange={setUnit}
          options={[
            { value: 'ADA', label: 'ADA' },
            { value: token, label: token },
          ]}
        />
      </header>
      <form onSubmit={submit} className="flex gap-2">
        <div className="relative flex-1">
          <Input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            aria-label={`${unit} to deposit`}
            className="pr-14 tabular-nums"
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
            {unit}
          </span>
        </div>
        <Button type="submit" disabled={busy || confirming !== null}>
          {busy ? <LoaderIcon className="animate-spin" /> : null}
          {phase ? PHASE_LABELS[phase] : 'Deposit'}
        </Button>
      </form>
      {state?.kind === 'confirming' ? (
        <div className="flex items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-xs" role="status">
          <LoaderIcon className="size-3.5 animate-spin" />
          <span className="flex-1">
            +{fmt(state.amount)} {state.unit} confirming on preprod ·{' '}
            {Math.max(0, Math.round((now - state.since) / 1000))} s
          </span>
          <TxLink txHash={state.txHash} />
        </div>
      ) : state?.kind === 'confirmed' ? (
        <div className="flex items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-xs" role="status">
          <CheckIcon className="size-3.5 text-positive" strokeWidth={3} />
          <span className="flex-1">
            +{fmt(state.amount)} {state.unit} in the vault, confirmed in {state.seconds} s
          </span>
          <TxLink txHash={state.txHash} />
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {balances[token] === 0 ? (
            <>
              To run automations, add about 10 {token} as well: each trade sells some.{' '}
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

function Close({ owner }: { owner: string }) {
  const { signTx } = useWallet();
  const [armed, setArmed] = useState(false);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const busy = phase !== null;
  const [result, setResult] = useState<{ txHash: string } | { error: string } | null>(null);

  async function close() {
    if (!armed) return setArmed(true);
    if (busy) return;
    setPhase('preparing');
    setResult(null);
    try {
      setResult({ txHash: await signAndSubmit(() => keeperTx.close(owner), signTx, setPhase) });
    } catch (error) {
      setResult({ error: errorText(error) });
    } finally {
      setPhase(null);
      setArmed(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-5 ring-1 ring-border">
      <h2 className="text-[15px]">Close the vault</h2>
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        Everything in the vault goes back to your wallet and the agent loses access. Only you can do this.
      </p>
      <div className="flex gap-2">
        <Button variant="destructive" onClick={() => void close()} disabled={busy}>
          {busy ? <LoaderIcon className="animate-spin" /> : null}
          {phase ? PHASE_LABELS[phase] : armed ? 'Sign to close' : 'Close vault'}
        </Button>
        {armed && !busy ? (
          <Button variant="ghost" onClick={() => setArmed(false)}>
            Keep it
          </Button>
        ) : null}
      </div>
      {result && 'txHash' in result ? (
        <p className="text-xs">
          Closing <TxLink txHash={result.txHash} />. This page shows the create form once it confirms.
        </p>
      ) : null}
      {result && 'error' in result ? <Notice>{result.error}</Notice> : null}
    </section>
  );
}

type CreateStep = 'members' | Creating;

const STEPS: { key: CreateStep; label: string }[] = [
  { key: 'members', label: 'Sign the member list: you and the agent' },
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
  const [limit, setLimit] = useState('100');
  const [step, setStep] = useState<CreateStep | null>(null);
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [txs, setTxs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const client = useQueryClient();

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
    if (step !== null) return;
    if (!Number.isFinite(dailyLimitAda) || dailyLimitAda <= 0) return setError('Enter a daily limit above zero.');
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
  // Nothing is being waited for when the next step is the user's own signature.
  const idle = step === null && reached !== 'members-confirming' && reached !== 'vault-confirming';

  return (
    <div className="enter grid gap-4 lg:grid-cols-12">
      <section className="flex flex-col gap-5 rounded-2xl bg-card p-6 ring-1 ring-border lg:col-span-7">
        <div className="flex flex-col gap-2">
          <h2 className="text-[20px]">Create your vault</h2>
          <p className="max-w-[52ch] text-[13px] leading-relaxed text-muted-foreground">
            A wallet on Cardano that you own and the agent can co-sign. Its rules, enforced by Cardano, let the agent
            only place swaps on Minswap and SundaeSwap that pay back into the vault, and never spend more than your
            daily limit.
          </p>
        </div>
        <form onSubmit={create} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground" htmlFor="daily-limit">
            Daily limit
            <div className="relative max-w-60">
              <Input
                id="daily-limit"
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
                inputMode="decimal"
                disabled={step !== null}
                className="pr-12 tabular-nums text-foreground"
              />
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs">ADA</span>
            </div>
          </label>
          <Button type="submit" size="lg" disabled={step !== null} className="self-start">
            {step ? <LoaderIcon className="animate-spin" /> : null}
            {step
              ? phase
                ? PHASE_LABELS[phase]
                : 'Waiting for Cardano to confirm'
              : reached
                ? 'Continue'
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
            state: index < current ? 'done' : index === current && !idle ? 'active' : 'waiting',
            detail: index === current && step ? STEP_DETAILS[phase ?? 'confirming'] : null,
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
          Agent key <span className="font-mono">{shortAddress(agentKeyHash)}</span>. You pay the network fees for these
          two transactions, about 1–2 ADA, plus the ADA locked with the vault.
        </p>
      </section>
    </div>
  );
}
