import { Button } from '@ch/ui/components/button';
import { Dropdown } from '@ch/ui/components/dropdown';
import { Input } from '@ch/ui/components/input';
import { Segmented } from '@ch/ui/components/segmented';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { cn } from 'cn';
import { ArrowLeftIcon, LoaderIcon, XIcon } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';

import { PageHeader } from '../components/app-shell.tsx';
import { CandleChart } from '../components/candle-chart.tsx';
import { FreshnessBadge } from '../components/freshness-badge.tsx';
import { ErrorNotice, LoadingRows } from '../components/states.tsx';
import { type Step, Steps } from '../components/steps.tsx';
import { TxLink } from '../components/tx-link.tsx';
import { Notice, PHASE_LABELS, type TxPhase } from '../components/vault-gate.tsx';
import { WalletAction } from '../components/wallet-button.tsx';
import { formatAge } from '../lib/format.ts';
import {
  estimate,
  isSettled,
  type Money,
  type OpenOrder,
  type OrderKind,
  type OrderProgress,
  type PastTrade,
  type PreparedTrade,
  type Side,
  type TradeMarket,
  tradeApi,
  tradeInputError,
  upfrontCost,
  useAdaCandles,
  useOpenOrders,
  useOrderProgress,
  useTradeHistory,
  useTradeMarket,
  VENUE_NAMES,
  type Venue,
} from '../lib/trade.ts';
import { useWallet } from '../lib/wallet.tsx';

const VENUES: readonly Venue[] = ['minswap', 'sundae'];
const PREPROD_ID = 0;
const FAUCET_URL = 'https://docs.cardano.org/cardano-testnets/tools/faucet';

export function TradePage() {
  const search = useSearch({ from: '/trade' });
  const market = useTradeMarket();
  const { state } = useWallet();
  const address = state.status === 'connected' && state.networkId === PREPROD_ID ? state.address : null;
  const symbol = market.data?.pair.base ?? 'tUSD';

  return (
    <>
      <PageHeader title="Trade" description={`Swap ADA and ${symbol} straight from your wallet.`} />
      <div className="enter-2 grid items-start gap-4 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-7 xl:col-span-8">
          <PriceChart />
          <OpenOrders address={address} />
          {address ? <TradeHistory address={address} /> : null}
        </div>
        {/* On a phone the ticket comes first: trading is what the page is for. */}
        <div className="order-first min-w-0 lg:order-none lg:col-span-5 xl:col-span-4">
          {market.isLoadingError ? (
            <ErrorNotice error={market.error} onRetry={() => void market.refetch()} />
          ) : market.data ? (
            // A link from the assistant may arrive while this page is open: start the ticket over with its values.
            <Ticket key={JSON.stringify(search)} market={market.data} stale={market.isRefetchError} address={address} />
          ) : (
            <Panel>
              <LoadingRows rows={7} />
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-4 rounded-2xl bg-card p-5 ring-1 ring-border', className)}>
      {children}
    </section>
  );
}

function PriceChart() {
  const candles = useAdaCandles();
  const latest = candles.data?.rows.at(-1);
  return (
    <Panel>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-[15px]">ADA / USD on Kraken</h2>
          <p className="text-xs text-muted-foreground">4-hour candles. See the order form for the exchange quote.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {latest ? <span className="text-lg font-medium tabular-nums">${latest.close.toFixed(4)}</span> : null}
          {candles.data ? <FreshnessBadge freshness={candles.data.freshness} source={candles.data.source} /> : null}
        </div>
      </header>
      {candles.data ? (
        <CandleChart rows={candles.data.rows} />
      ) : candles.isLoadingError ? (
        <ErrorNotice error={candles.error} onRetry={() => void candles.refetch()} />
      ) : (
        <LoadingRows rows={8} />
      )}
    </Panel>
  );
}

const SLIPPAGES = [
  { value: '0.5', label: '0.5%' },
  { value: '1', label: '1%' },
  { value: '3', label: '3%' },
] as const;

type Slippage = (typeof SLIPPAGES)[number]['value'];

function Ticket({ market, address, stale }: { market: TradeMarket; address: string | null; stale: boolean }) {
  const search = useSearch({ from: '/trade' });
  const { state } = useWallet();
  const [side, setSide] = useState<Side>(search.side ?? 'buy');
  const [kind, setKind] = useState<OrderKind>(search.price ? 'limit' : 'market');
  const [chosen, setChosen] = useState<Venue | null>(search.venue ?? null);
  const [amount, setAmount] = useState(search.amount ?? '10');
  const [limitPrice, setLimitPrice] = useState(search.price ?? '');
  const [slippage, setSlippage] = useState<Slippage>('1');
  // Editing a pending draft or changing accounts detaches the old request and its review.
  const prepare = useMutation({
    mutationKey: ['trade', 'prepare', address, side, kind, chosen, amount, limitPrice, slippage],
    mutationFn: tradeApi.prepare,
  });

  const { base, quote } = market.pair;
  const paySymbol = side === 'buy' ? quote : base;
  const receiveSymbol = side === 'buy' ? base : quote;
  const amountError = tradeInputError(amount, side);
  const priceError = kind === 'limit' ? tradeInputError(limitPrice) : null;
  const results = VENUES.map((venue) => {
    const pool = market.venues[venue];
    return { venue, pool, out: pool ? estimate(pool, side, amountError ? 0 : Number(amount)) : null };
  });
  const available = results.filter(({ out }) => out !== null).sort((a, b) => (b.out ?? 0) - (a.out ?? 0));
  const best = available[0]?.venue;
  const venue = kind === 'limit' ? 'minswap' : (chosen ?? best ?? 'minswap');
  const unavailable = !available.some((row) => row.venue === venue);
  const canReview = !prepare.isPending && !amountError && !priceError && !unavailable;
  const reference = market.venues.minswap?.adaPerToken;

  function review(event: FormEvent) {
    event.preventDefault();
    if (!address || !canReview) return;
    const common = { address, venue, side, amount: amount.trim() };
    prepare.mutate(
      kind === 'market'
        ? { ...common, kind, slippagePct: Number(slippage) }
        : { ...common, kind, limitPrice: limitPrice.trim() },
    );
  }

  if (prepare.isSuccess && address === prepare.variables.address) {
    return <Review trade={prepare.data} address={address} limitPrice={limitPrice.trim()} onClose={prepare.reset} />;
  }

  return (
    <Panel>
      <form onSubmit={review} className="flex flex-col gap-4">
        <Segmented<Side>
          label="Direction"
          value={side}
          onChange={setSide}
          options={[
            { value: 'buy', label: `Buy ${base}` },
            { value: 'sell', label: `Sell ${base}` },
          ]}
        />
        <Dropdown<OrderKind>
          label="Order type"
          prefix="Order"
          value={kind}
          onChange={(next) => setKind(next ?? 'market')}
          className="w-full"
          options={[
            { value: 'market', label: 'Swap now' },
            { value: 'limit', label: 'Limit order' },
          ]}
        />
        <Field
          id="trade-amount"
          label="You pay"
          unit={paySymbol}
          value={amount}
          onChange={setAmount}
          error={amountError}
          hint={`Min. ${side === 'buy' ? 5 : 2} ${paySymbol}`}
        />

        {kind === 'limit' ? (
          <Field
            id="trade-price"
            label={side === 'buy' ? 'Pay no more than' : 'Accept no less than'}
            unit={`${quote}/${base}`}
            value={limitPrice}
            onChange={setLimitPrice}
            error={limitPrice ? priceError : null}
            hint={
              reference ? (
                <button
                  type="button"
                  onClick={() => setLimitPrice(reference.toFixed(4))}
                  aria-label={`Use current Minswap price of ${reference.toFixed(4)} ADA per tUSD`}
                  className="rounded text-link underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Use {reference.toFixed(4)}
                </button>
              ) : null
            }
          />
        ) : (
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 w-full text-xs text-muted-foreground">
              <span className="flex flex-wrap justify-between gap-2">
                <span>Exchange</span>
                <span>Est. received</span>
              </span>
            </legend>
            {results.map(({ venue: option, pool, out }) => (
              <VenueOption
                key={option}
                venue={option}
                market={pool}
                out={out}
                receiveSymbol={receiveSymbol}
                best={best === option && available.length > 1}
                checked={venue === option && out !== null}
                onSelect={() => setChosen(option)}
              />
            ))}
          </fieldset>
        )}

        {kind === 'market' ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs text-muted-foreground">Accept up to this much less than quoted</span>
            <Segmented<Slippage> label="Slippage" value={slippage} onChange={setSlippage} options={SLIPPAGES} />
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Minswap waits for your price or better. You can cancel an open order for a network fee.
          </p>
        )}

        {unavailable ? (
          <p role="status" className="text-xs leading-relaxed text-warning">
            {kind === 'market' && best
              ? `Choose ${VENUE_NAMES[best]} or change the amount to continue.`
              : kind === 'limit'
                ? 'Minswap is unavailable for limit orders. Prices refresh every 20 seconds.'
                : results.every((row) => !row.pool)
                  ? 'Both exchanges are unavailable. Prices refresh every 20 seconds.'
                  : 'No exchange can quote this amount. Try a smaller amount.'}
          </p>
        ) : stale ? (
          <p role="status" className="text-xs leading-relaxed text-warning">
            Prices could not refresh. Review the latest quote before signing.
          </p>
        ) : null}
        {prepare.error ? <Notice>{prepare.error.message}</Notice> : null}
        {address ? (
          <Button type="submit" size="lg" disabled={!canReview}>
            {prepare.isPending ? <LoaderIcon className="animate-spin" /> : null}
            {prepare.isPending ? 'Preparing' : 'Review order'}
          </Button>
        ) : (
          <>
            <WalletAction className="w-full" />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {state.status === 'connected' ? (
                'Your wallet is on another network. Trading here runs on Preprod.'
              ) : (
                <>
                  Get free test ADA from the{' '}
                  <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="text-link hover:underline">
                    Cardano faucet
                  </a>
                  .
                </>
              )}
            </p>
          </>
        )}
      </form>
    </Panel>
  );
}

function Field({
  id,
  label,
  unit,
  value,
  onChange,
  error,
  hint,
}: {
  id: string;
  label: string;
  unit: string;
  value: string;
  onChange(value: string): void;
  error: string | null;
  hint?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id}>
          {label}
          <span className="sr-only"> in {unit}</span>
        </label>
        {hint}
      </div>
      <div className="relative">
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          inputMode="decimal"
          autoComplete="off"
          placeholder={id === 'trade-price' ? 'Enter price' : 'Enter amount'}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-11 pr-24 text-base text-foreground tabular-nums md:text-base"
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm">{unit}</span>
      </div>
      {error ? (
        <span id={`${id}-error`} role="status" className="text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  );
}

function VenueOption({
  venue,
  market,
  out,
  receiveSymbol,
  best,
  checked,
  onSelect,
}: {
  venue: Venue;
  market: TradeMarket['venues'][Venue];
  out: number | null;
  receiveSymbol: string;
  best: boolean;
  checked: boolean;
  onSelect(): void;
}) {
  return (
    <label
      className={cn(
        'flex flex-col gap-1 rounded-xl border px-3 py-3 transition-colors duration-150 has-focus-visible:ring-3 has-focus-visible:ring-ring/40',
        checked && 'border-foreground/45 bg-popover',
        out === null
          ? 'cursor-not-allowed text-muted-foreground'
          : 'cursor-pointer hover:border-foreground/40 hover:bg-secondary/50',
      )}
    >
      <input
        type="radio"
        name="venue"
        value={venue}
        checked={checked}
        disabled={out === null}
        onChange={onSelect}
        className="sr-only"
      />
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <span className="flex items-center gap-2 text-sm font-medium">
          <span className={cn('size-1.5 shrink-0', checked ? 'bg-primary' : 'bg-khaki')} />
          {VENUE_NAMES[venue]}
        </span>
        <span className="ml-auto text-sm tabular-nums">
          {out ? `≈ ${out.toFixed(out < 0.01 ? 6 : 2)} ${receiveSymbol}` : '—'}
        </span>
      </span>
      <span className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-xs">
        <span className="text-muted-foreground tabular-nums">
          {!market
            ? 'Unavailable'
            : out === null
              ? 'Not enough liquidity'
              : `${market.adaPerToken.toFixed(4)} ADA/tUSD · ${market.feePct}% fee`}
        </span>
        {best && out ? <span className="ml-auto text-positive">Best price</span> : null}
      </span>
    </label>
  );
}

const money = ({ amount, symbol }: Money) => `${amount} ${symbol}`;

/** On a short screen the button that opens a new step can be a full screen below its heading. */
function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus();
}

/** The only way to a signature: every term of the order, as the Worker built it, then the wallet's own prompt. */
function Review({
  trade,
  address,
  limitPrice,
  onClose,
}: {
  trade: PreparedTrade;
  address: string;
  limitPrice: string;
  onClose(): void;
}) {
  const { signTx } = useWallet();
  const client = useQueryClient();
  const [step, setStep] = useState<'review' | 'signing' | 'sending' | 'sent'>('review');
  const [error, setError] = useState<string | null>(null);
  const { review } = trade;
  const busy = step === 'signing' || step === 'sending';

  async function sign() {
    setError(null);
    setStep('signing');
    try {
      const witnessSet = await signTx(trade.tx);
      setStep('sending');
      await tradeApi.submit(trade.tx, witnessSet);
      setStep('sent');
      void client.invalidateQueries({ queryKey: ['trade', 'orders', address] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The order could not be sent.');
      setStep('review');
    }
  }

  if (step === 'sent') return <Progress trade={trade} address={address} onClose={onClose} />;

  const terms: [string, string][] = [
    ['Exchange', VENUE_NAMES[review.venue]],
    ['Trade amount', money(review.pay)],
    ...(review.expected ? ([['Estimated return', money(review.expected)]] as [string, string][]) : []),
    ['Minimum received', money(review.minimumReceived)],
    ...(review.kind === 'limit'
      ? ([['Limit price', `${limitPrice} ADA/tUSD`]] as [string, string][])
      : ([['Pool fee + price impact', `${review.priceImpactPct.toFixed(2)}%`]] as [string, string][])),
    ['Max. exchange fee', `${review.exchangeFeeAda} ADA`],
    ['Refundable deposit', `${review.depositAda} ADA`],
    ['Network fee', `${review.networkFeeAda} ADA`],
  ];
  return (
    <Panel>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={focusHeading} tabIndex={-1} className="scroll-mt-8 text-[15px] outline-none">
          Review your {review.kind === 'limit' ? 'limit order' : 'swap'}
        </h2>
        <Button size="xs" variant="ghost" onClick={onClose} disabled={busy}>
          <ArrowLeftIcon />
          Change
        </Button>
      </header>
      <dl className="flex flex-col text-[13px]">
        {terms.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 border-b border-border/70 py-2.5">
            <dt className="flex-1 text-muted-foreground">{label}</dt>
            <dd className="max-w-3/5 text-right tabular-nums wrap-anywhere">{value}</dd>
          </div>
        ))}
        <div className="flex flex-wrap justify-between gap-2 pt-3 text-sm font-medium">
          <dt>Total upfront</dt>
          <dd className="ml-auto text-right tabular-nums wrap-anywhere">{upfrontCost(review)}</dd>
        </div>
      </dl>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Your deposit and any unused exchange fee return to your wallet.{' '}
        {review.venue === 'sundae'
          ? 'This app cannot cancel SundaeSwap orders.'
          : 'You can cancel an open Minswap order for a network fee.'}
      </p>
      {error ? <Notice>{error}</Notice> : null}
      <Button size="lg" onClick={() => void sign()} disabled={busy}>
        {busy ? <LoaderIcon className="animate-spin" /> : null}
        {step === 'signing' ? 'Approve it in your wallet' : step === 'sending' ? 'Sending' : 'Sign and send'}
      </Button>
    </Panel>
  );
}

/** Past this, say it is slow rather than let the steps look stuck. Orders usually settle within two minutes. */
const SLOW_AFTER_S = 180;

/** A sent order, step by step, until the exchange has paid it out. */
function Progress({ trade, address, onClose }: { trade: PreparedTrade; address: string; onClose(): void }) {
  const { review, txHash } = trade;
  const client = useQueryClient();
  const tracking = useOrderProgress({ txHash, address, kind: review.kind });
  const progress = tracking.data;
  const settled = isSettled(progress);
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  const exchange = VENUE_NAMES[review.venue];
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  const confirmed = settled || progress?.stage === 'placed';
  const resting = review.kind === 'limit' && progress?.stage === 'placed';

  useEffect(() => {
    if (settled || resting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [settled, resting]);

  // The order leaves or joins the open orders, and the pool's price moves, at each step.
  useEffect(() => {
    if (!confirmed) return;
    void client.invalidateQueries({ queryKey: ['trade', 'orders', address] });
    void client.invalidateQueries({ queryKey: ['portfolio'] });
    void client.invalidateQueries({ queryKey: ['trade', 'history', address] });
    if (settled) void client.invalidateQueries({ queryKey: ['trade', 'market'] });
  }, [confirmed, settled, client, address]);

  const slow = seconds > SLOW_AFTER_S;
  const steps: Step[] = [
    { label: 'Order sent', state: 'done', detail: <TxLink txHash={txHash} label="View the order" /> },
    {
      label: confirmed ? 'Confirmed by Cardano' : 'Waiting for Cardano to confirm',
      state: confirmed ? 'done' : 'active',
      detail: confirmed
        ? null
        : slow
          ? `Slower than usual · ${seconds} s. Nothing leaves your wallet until it is confirmed.`
          : `Usually 20 to 60 seconds · ${seconds} s`,
    },
    settled
      ? {
          label: OUTCOMES[progress.stage](exchange),
          state: progress.stage === 'filled' ? 'done' : 'failed',
          detail: <TxLink txHash={progress.txHash} label="View the transaction" />,
        }
      : {
          label:
            review.kind === 'limit' ? `Waiting on ${exchange} for your price` : `Waiting for ${exchange} to fill it`,
          state: confirmed ? 'active' : 'waiting',
          detail: !confirmed
            ? null
            : resting
              ? 'You can cancel this order under Open Minswap orders.'
              : slow
                ? `Slower than usual · ${seconds} s. The order still belongs to your wallet.`
                : `${exchange} fills orders in batches · ${seconds} s`,
        },
  ];

  return (
    <Panel>
      <h2 ref={focusHeading} tabIndex={-1} className="scroll-mt-8 text-[15px] outline-none" aria-live="polite">
        {headline(progress, review.kind)}
      </h2>
      {tracking.isError && !settled ? (
        <p className="text-xs leading-relaxed text-warning" role="status">
          Order sent. Status updates are delayed. We’ll keep checking. <TxLink txHash={txHash} label="View order" />
        </p>
      ) : (
        <Steps steps={steps} />
      )}
      {settled ? <Payout progress={progress} side={review.side} /> : null}
      <Button variant={settled ? 'default' : 'outline'} onClick={onClose}>
        New order
      </Button>
    </Panel>
  );
}

const OUTCOMES: Record<'filled' | 'refunded' | 'cancelled', (exchange: string) => string> = {
  filled: (exchange) => `Filled by ${exchange}`,
  refunded: (exchange) => `Refunded by ${exchange}`,
  cancelled: () => 'Cancelled by you',
};

function headline(progress: OrderProgress | undefined, kind: OrderKind): string {
  if (isSettled(progress)) return progress.stage === 'filled' ? 'Trade complete' : 'Your funds are back';
  return kind === 'limit' && progress?.stage === 'placed' ? 'Limit order placed' : 'Order on its way';
}

/** What reached the wallet. The exchange pays the result, the deposit and any unused fee together. */
function Payout({ progress, side }: { progress: Extract<OrderProgress, { ada: string }>; side: Side }) {
  const { stage, ada, token } = progress;
  // A cancellation can also pay back change from wallet inputs. Its total is not the order's refund.
  if (stage === 'cancelled') {
    return (
      <p className="text-xs text-muted-foreground">Your wallet received the cancelled order, less the network fee.</p>
    );
  }
  const bought = stage === 'filled' && side === 'buy' && token;
  return (
    <dl className="flex flex-col gap-1 rounded-xl bg-secondary px-4 py-3">
      <dt className="text-xs text-muted-foreground">{stage === 'filled' ? 'You received' : 'Returned to you'}</dt>
      <dd className="text-xl font-medium tabular-nums">{bought ? money(token) : `${ada} ADA`}</dd>
      <dd className="text-xs leading-relaxed text-muted-foreground">
        {bought
          ? `Plus ${ada} ADA for your deposit and any unused exchange fee.`
          : token
            ? `Plus ${money(token)}.`
            : 'This includes your deposit and the part of the fee that was not used.'}
      </dd>
    </dl>
  );
}

function OpenOrders({ address }: { address: string | null }) {
  const orders = useOpenOrders(address);
  return (
    <Panel className="gap-2">
      <h2 className="pb-1 text-[15px]">Open Minswap orders</h2>
      {orders.isRefetchError ? (
        <p className="text-xs text-warning" role="status">
          Could not refresh orders. Showing the last known status.
        </p>
      ) : null}
      {address === null ? (
        <p className="py-4 text-[13px] text-muted-foreground">Connect a wallet on Preprod to see and cancel orders.</p>
      ) : orders.isLoadingError ? (
        <ErrorNotice error={orders.error} onRetry={() => void orders.refetch()} />
      ) : !orders.data ? (
        <LoadingRows rows={2} />
      ) : orders.data.orders.length === 0 ? (
        <p className="py-4 text-[13px] text-muted-foreground">No open orders. Filled orders leave this list.</p>
      ) : (
        <ul className="flex flex-col">
          {orders.data.orders.map((order) => (
            <OrderRow key={order.id} order={order} address={address} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Rows shown before the rest is asked for. */
const HISTORY_ROWS = 6;

function TradeHistory({ address }: { address: string }) {
  const history = useTradeHistory(address);
  const [all, setAll] = useState(false);
  const trades = history.data?.trades ?? [];
  const shown = all ? trades : trades.slice(0, HISTORY_ROWS);
  return (
    <Panel className="gap-2">
      <header className="flex items-baseline justify-between gap-2 pb-1">
        <h2 className="text-[15px]">Your trades</h2>
        <span className="hidden text-xs text-muted-foreground sm:inline">Both exchanges, read from the chain</span>
      </header>
      {history.isLoadingError ? (
        <ErrorNotice error={history.error} onRetry={() => void history.refetch()} />
      ) : !history.data ? (
        <LoadingRows rows={3} />
      ) : trades.length === 0 ? (
        <p className="py-4 text-[13px] text-muted-foreground">
          No trades yet. They show here as soon as you place one.
        </p>
      ) : (
        <ul className="flex flex-col">
          {shown.map((trade) => (
            <TradeRow key={trade.id} trade={trade} />
          ))}
        </ul>
      )}
      {trades.length > shown.length ? (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setAll(true)}>
          Show all {trades.length}
        </Button>
      ) : null}
    </Panel>
  );
}

const STATUS: Record<PastTrade['status'], { label: string; tone?: 'signal' | 'warn' }> = {
  open: { label: 'Waiting', tone: 'signal' },
  filled: { label: 'Filled' },
  refunded: { label: 'Refunded', tone: 'warn' },
  cancelled: { label: 'Cancelled', tone: 'warn' },
};

function TradeRow({ trade }: { trade: PastTrade }) {
  const { label, tone } = STATUS[trade.status];
  const age = Math.max(0, Math.round((Date.now() - Date.parse(trade.placedAt)) / 1000));
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border/70 py-3 text-[13px]">
      <div className="flex min-w-0 flex-col gap-1">
        <span>{summary(trade)}</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{VENUE_NAMES[trade.venue]}</span>
          <span title={new Date(trade.placedAt).toLocaleString()}>{formatAge(age)}</span>
          <TxLink txHash={trade.id.split('#')[0] ?? ''} label="Order" />
          {trade.settledTx ? <TxLink txHash={trade.settledTx} label="Payout" /> : null}
        </span>
      </div>
      <span className="tag h-6" data-tone={tone}>
        <span className="dot" />
        {label}
      </span>
    </li>
  );
}

/** A trade in a sentence. A sale's ADA arrives together with the order's deposit, so it says so. */
function summary({ side, status, paid, ada, token }: PastTrade): string {
  if (status === 'filled') {
    return side === 'buy' && token
      ? `Bought ${money(token)} for ${money(paid)}`
      : `Sold ${money(paid)} and received ${ada} ADA with the deposit`;
  }
  if (status === 'open') return `${money(paid)}, waiting to be filled`;
  return status === 'cancelled' ? `${money(paid)}, cancelled and returned` : `${money(paid)} returned: the price moved`;
}

function OrderRow({ order, address }: { order: OpenOrder; address: string }) {
  const { signTx } = useWallet();
  const client = useQueryClient();
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [cancelled, setCancelled] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setPhase('preparing');
    setError(null);
    try {
      const prepared = await tradeApi.prepareCancel(address, order.id);
      setPhase('signing');
      const witnessSet = await signTx(prepared.tx);
      setPhase('sending');
      setCancelled((await tradeApi.submit(prepared.tx, witnessSet)).txHash);
      void client.invalidateQueries({ queryKey: ['trade'] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The order could not be cancelled.');
    } finally {
      setPhase(null);
    }
  }

  const age = Math.max(0, Math.round((Date.now() - Date.parse(order.placedAt)) / 1000));
  return (
    <li className="flex flex-col gap-2 border-t border-border/70 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px]">
        <div className="flex flex-col gap-1">
          <span>
            {order.kind === 'limit' ? 'Limit' : 'Swap'}: {money(order.pay)} for at least {money(order.minimumReceived)}
          </span>
          <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            {order.price === null ? null : <span className="tabular-nums">at {order.price.toFixed(4)} ADA/tUSD</span>}
            <span>{formatAge(age)}</span>
            <TxLink txHash={order.id.split('#')[0] ?? ''} />
          </span>
        </div>
        {cancelled ? (
          <span className="text-xs text-muted-foreground">
            Cancelling <TxLink txHash={cancelled} />
          </span>
        ) : (
          <Button size="sm" variant="outline" disabled={!!phase} onClick={() => void cancel()}>
            {phase ? <LoaderIcon className="animate-spin" /> : <XIcon />}
            {phase ? PHASE_LABELS[phase] : 'Cancel'}
          </Button>
        )}
      </div>
      {error ? <Notice>{error}</Notice> : null}
    </li>
  );
}
