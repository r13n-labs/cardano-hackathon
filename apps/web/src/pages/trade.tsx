import { Button } from '@ch/ui/components/button';
import { Dropdown } from '@ch/ui/components/dropdown';
import { Input } from '@ch/ui/components/input';
import { Segmented } from '@ch/ui/components/segmented';
import { useQueryClient } from '@tanstack/react-query';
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
import { Notice } from '../components/vault-gate.tsx';
import { WalletAction } from '../components/wallet-button.tsx';
import { formatAge } from '../lib/format.ts';
import {
  estimate,
  isSettled,
  type Money,
  type OpenOrder,
  type OrderKind,
  type OrderProgress,
  type PreparedTrade,
  type Side,
  type TradeMarket,
  tradeApi,
  useAdaCandles,
  useOpenOrders,
  useOrderProgress,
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
      <PageHeader
        title="Trade"
        description={`Swap ADA and ${symbol} on Cardano's preprod test network, straight from your wallet. You review every order before your wallet signs it.`}
        actions={
          <span className="tag">
            <span className="dot" />
            Orders on preprod
          </span>
        }
      />
      <div className="enter-2 grid items-start gap-4 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-7 xl:col-span-8">
          <PriceChart />
          <OpenOrders address={address} />
        </div>
        {/* On a phone the ticket comes first: trading is what the page is for. */}
        <div className="order-first lg:order-none lg:col-span-5 xl:col-span-4">
          {market.isLoadingError ? (
            <ErrorNotice error={market.error} onRetry={() => void market.refetch()} />
          ) : market.data ? (
            // A link from the assistant may arrive while this page is open: start the ticket over with its values.
            <Ticket key={JSON.stringify(search)} market={market.data} address={address} />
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
          <h2 className="text-[15px]">ADA price</h2>
          <p className="text-xs text-muted-foreground">
            US dollars on Kraken, 4-hour candles. Orders here trade on preprod, at its own test prices.
          </p>
        </div>
        <div className="flex items-center gap-3">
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

function Ticket({ market, address }: { market: TradeMarket; address: string | null }) {
  const search = useSearch({ from: '/trade' });
  const { state } = useWallet();
  const [side, setSide] = useState<Side>(search.side ?? 'buy');
  const [kind, setKind] = useState<OrderKind>(search.price ? 'limit' : 'market');
  const [chosen, setChosen] = useState<Venue | null>(search.venue ?? null);
  const [amount, setAmount] = useState(search.amount ?? '10');
  const [limitPrice, setLimitPrice] = useState(search.price ?? '');
  const [slippage, setSlippage] = useState<Slippage>('1');
  const [prepared, setPrepared] = useState<PreparedTrade | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { base, quote } = market.pair;
  const [paySymbol, receiveSymbol] = side === 'buy' ? [quote, base] : [base, quote];
  const value = Number(amount);
  const results = VENUES.flatMap((venue) => {
    const pool = market.venues[venue];
    return pool ? [{ venue, out: value > 0 ? estimate(pool, side, value) : 0 }] : [];
  });
  const best = results.reduce<Venue | null>(
    (winner, row) =>
      winner === null || row.out > (results.find((r) => r.venue === winner)?.out ?? 0) ? row.venue : winner,
    null,
  );
  const venue: Venue = kind === 'limit' ? 'minswap' : (chosen ?? best ?? 'minswap');
  const reference = market.venues.minswap?.adaPerToken;

  async function review(event: FormEvent) {
    event.preventDefault();
    if (!address || preparing) return;
    setPreparing(true);
    setError(null);
    try {
      const common = { address, venue, side, amount: amount.trim() };
      setPrepared(
        await tradeApi.prepare(
          kind === 'market'
            ? { ...common, kind, slippagePct: Number(slippage) }
            : { ...common, kind, limitPrice: limitPrice.trim() },
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The trade could not be prepared.');
    } finally {
      setPreparing(false);
    }
  }

  if (prepared) {
    return <Review trade={prepared} address={address} limitPrice={limitPrice} onClose={() => setPrepared(null)} />;
  }

  const limitMissing = kind === 'limit' && !(Number(limitPrice) > 0);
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
        <Field id="trade-amount" label="You pay" unit={paySymbol ?? ''} value={amount} onChange={setAmount} />

        {kind === 'limit' ? (
          <Field
            id="trade-price"
            label={side === 'buy' ? 'Pay no more than' : 'Accept no less than'}
            unit={`${quote}/${base}`}
            value={limitPrice}
            onChange={setLimitPrice}
            hint={
              reference ? (
                <button
                  type="button"
                  onClick={() => setLimitPrice(reference.toFixed(4))}
                  className="text-link underline-offset-4 hover:underline"
                >
                  Now {reference.toFixed(4)}
                </button>
              ) : null
            }
          />
        ) : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-xs text-muted-foreground">Exchange</legend>
            {VENUES.map((option) => (
              <VenueOption
                key={option}
                venue={option}
                market={market.venues[option]}
                out={results.find((row) => row.venue === option)?.out ?? 0}
                receiveSymbol={receiveSymbol ?? ''}
                best={best === option && results.length > 1}
                checked={venue === option}
                onSelect={() => setChosen(option)}
              />
            ))}
          </fieldset>
        )}

        {kind === 'market' ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs text-muted-foreground">Cancel if the price moves by more than</span>
            <Segmented<Slippage> label="Slippage" value={slippage} onChange={setSlippage} options={SLIPPAGES} />
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Waits on Minswap until the pool reaches your price. You can cancel it at any time and get everything back
            except the network fee.
          </p>
        )}

        {error ? <Notice>{error}</Notice> : null}
        {address ? (
          <Button type="submit" size="lg" disabled={preparing || !(value > 0) || limitMissing}>
            {preparing ? <LoaderIcon className="animate-spin" /> : null}
            {preparing ? 'Preparing' : 'Review order'}
          </Button>
        ) : (
          <>
            <WalletAction className="w-full" />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {state.status === 'connected' ? (
                'Your wallet is on another network. Trading here runs on Preprod.'
              ) : (
                <>
                  Trading here runs on Preprod, with test ADA that is free from the{' '}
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
  hint,
}: {
  id: string;
  label: string;
  unit: string;
  value: string;
  onChange(value: string): void;
  hint?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id}>{label}</label>
        {hint}
      </div>
      <div className="relative">
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          inputMode="decimal"
          autoComplete="off"
          className="h-11 pr-24 text-base text-foreground tabular-nums md:text-base"
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm">{unit}</span>
      </div>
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
  out: number;
  receiveSymbol: string;
  best: boolean;
  checked: boolean;
  onSelect(): void;
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-colors duration-150 has-focus-visible:ring-3 has-focus-visible:ring-ring/40',
        checked ? 'border-foreground/45 bg-popover' : 'hover:border-[#1b1a1733]',
        market === null && 'pointer-events-none opacity-55',
      )}
    >
      <input
        type="radio"
        name="venue"
        value={venue}
        checked={checked}
        disabled={market === null}
        onChange={onSelect}
        className="sr-only"
      />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-2 text-sm font-medium">
          <span className={cn('size-1.5 shrink-0', checked ? 'bg-primary' : 'bg-khaki')} />
          {VENUE_NAMES[venue]}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {market ? `${market.adaPerToken.toFixed(4)} ADA, ${market.feePct}% fee` : 'Not answering right now'}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1 text-right whitespace-nowrap">
        <span className="text-sm tabular-nums">{market && out > 0 ? `≈ ${out.toFixed(2)} ${receiveSymbol}` : '—'}</span>
        {best && out > 0 ? <span className="text-xs text-positive">Best price</span> : null}
      </span>
    </label>
  );
}

const money = ({ amount, symbol }: Money) => `${amount} ${symbol}`;

/** The only way to a signature: every term of the order, as the Worker built it, then the wallet's own prompt. */
function Review({
  trade,
  address,
  limitPrice,
  onClose,
}: {
  trade: PreparedTrade;
  address: string | null;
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

  if (step === 'sent' && address) return <Progress trade={trade} address={address} onClose={onClose} />;

  const terms: [string, string][] = [
    ['Exchange', VENUE_NAMES[review.venue]],
    ['You pay', money(review.pay)],
    ...(review.expected ? ([['You should receive', money(review.expected)]] as [string, string][]) : []),
    ['At least', money(review.minimumReceived)],
    ...(review.kind === 'limit'
      ? ([['Your price', `${limitPrice} ADA`]] as [string, string][])
      : ([['Fee and price impact', `${review.priceImpactPct.toFixed(2)}%`]] as [string, string][])),
    ['Exchange fee, up to', `${review.exchangeFeeAda} ADA`],
    ['Deposit, returned', `${review.depositAda} ADA`],
    ['Network fee', `${review.networkFeeAda} ADA`],
  ];
  return (
    <Panel>
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-[15px]">Review your {review.kind === 'limit' ? 'limit order' : 'swap'}</h2>
        <Button size="xs" variant="ghost" onClick={onClose} disabled={busy}>
          <ArrowLeftIcon />
          Change
        </Button>
      </header>
      <dl className="flex flex-col text-[13px]">
        {terms.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 border-b border-border/70 py-2.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Only your wallet can place this order, and only your wallet can cancel it. The result and any refund go straight
        to your address.
      </p>
      {error ? <Notice>{error}</Notice> : null}
      <Button size="lg" onClick={() => void sign()} disabled={busy || !address}>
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
  const progress = useOrderProgress({ txHash, address, kind: review.kind }).data;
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
              ? 'It can stay here as long as you like. Cancel it any time under open orders.'
              : slow
                ? `Slower than usual · ${seconds} s. The order still belongs to your wallet.`
                : `${exchange} fills orders in batches · ${seconds} s`,
        },
  ];

  return (
    <Panel>
      <header className="flex items-center justify-between gap-3" aria-live="polite">
        <h2 className="text-[15px]">{headline(progress, review.kind)}</h2>
        {settled ? null : <span className="text-xs text-muted-foreground">You can leave this page</span>}
      </header>
      <Steps steps={steps} />
      {settled ? <Payout progress={progress} side={review.side} /> : null}
      <Button variant={settled ? 'default' : 'outline'} onClick={onClose}>
        New order
      </Button>
    </Panel>
  );
}

const OUTCOMES: Record<'filled' | 'refunded' | 'cancelled', (exchange: string) => string> = {
  filled: (exchange) => `Filled by ${exchange}`,
  refunded: (exchange) => `Not filled: the price moved on ${exchange}`,
  cancelled: () => 'Cancelled by you',
};

function headline(progress: OrderProgress | undefined, kind: OrderKind): string {
  if (isSettled(progress)) return progress.stage === 'filled' ? 'Trade complete' : 'Your funds are back';
  return kind === 'limit' && progress?.stage === 'placed' ? 'Limit order placed' : 'Order on its way';
}

/** What reached the wallet. The exchange pays the result, the deposit and any unused fee together. */
function Payout({ progress, side }: { progress: Extract<OrderProgress, { ada: string }>; side: Side }) {
  const { stage, ada, token } = progress;
  const bought = stage === 'filled' && side === 'buy' && token;
  return (
    <dl className="flex flex-col gap-1 rounded-xl bg-secondary px-4 py-3">
      <dt className="text-xs text-muted-foreground">{stage === 'filled' ? 'You received' : 'Returned to you'}</dt>
      <dd className="text-xl font-medium tabular-nums">{bought ? money(token) : `${ada} ADA`}</dd>
      <dd className="text-xs leading-relaxed text-muted-foreground">
        {bought
          ? `Plus ${ada} ADA: your deposit and the part of the fee that was not used.`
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
      <header className="flex items-baseline justify-between gap-2 pb-1">
        <h2 className="text-[15px]">Open orders</h2>
        <span className="hidden text-xs text-muted-foreground sm:inline">Minswap, read from the chain</span>
      </header>
      {address === null ? (
        <p className="py-4 text-[13px] text-muted-foreground">
          Your open orders show here once your wallet is connected.
        </p>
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

function OrderRow({ order, address }: { order: OpenOrder; address: string }) {
  const { signTx } = useWallet();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      const prepared = await tradeApi.prepareCancel(address, order.id);
      const witnessSet = await signTx(prepared.tx);
      setCancelled((await tradeApi.submit(prepared.tx, witnessSet)).txHash);
      void client.invalidateQueries({ queryKey: ['trade', 'orders', address] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The order could not be cancelled.');
    } finally {
      setBusy(false);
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
            {order.price === null ? null : <span className="tabular-nums">at {order.price.toFixed(4)} ADA</span>}
            <span>{formatAge(age)}</span>
            <TxLink txHash={order.id.split('#')[0] ?? ''} />
          </span>
        </div>
        {cancelled ? (
          <span className="text-xs text-muted-foreground">
            Cancelling <TxLink txHash={cancelled} />
          </span>
        ) : (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void cancel()}>
            {busy ? <LoaderIcon className="animate-spin" /> : <XIcon />}
            {busy ? 'Approve in wallet' : 'Cancel'}
          </Button>
        )}
      </div>
      {error ? <Notice>{error}</Notice> : null}
    </li>
  );
}
