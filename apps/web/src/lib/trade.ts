import type { CandleRow } from '@ch/data/candles';
import type { SourceRef } from '@ch/data/source';
import { ADA_DECIMALS, formatRawAmount, parseDecimalAmount } from '@ch/domain/amount';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { type Freshness, getJson, postJson } from './api.ts';

// Manual trading on preprod, through this app's own Worker: it prices and builds each order, and the user's wallet
// signs it. Nothing here depends on the agent's service.

export type Venue = 'minswap' | 'sundae';
export type Side = 'buy' | 'sell';
export type OrderKind = 'market' | 'limit';

export const VENUE_NAMES: Record<Venue, string> = { minswap: 'Minswap', sundae: 'SundaeSwap' };

export interface VenueMarket {
  /** ADA per token. */
  adaPerToken: number;
  feePct: number;
  reserveAda: string;
  reserveToken: string;
  fixedPrice: boolean;
}

export interface TradeMarket {
  pair: { base: string; quote: string; unit: string; decimals: number };
  readAt: string;
  venues: Record<Venue, VenueMarket | null>;
}

export interface Money {
  symbol: string;
  amount: string;
}

interface TradeReview {
  venue: Venue;
  side: Side;
  kind: OrderKind;
  pay: Money;
  expected: Money | null;
  minimumReceived: Money;
  priceImpactPct: number;
  exchangeFeeAda: string;
  depositAda: string;
  networkFeeAda: string;
}

export interface PreparedTrade {
  tx: string;
  txHash: string;
  review: TradeReview;
}

export interface OpenOrder {
  id: string;
  venue: Venue;
  side: Side;
  kind: OrderKind;
  placedAt: string;
  pay: Money;
  minimumReceived: Money;
  price: number | null;
}

export type SwapRequest = { address: string; venue: Venue; side: Side; amount: string } & (
  | { kind: 'market'; slippagePct: number }
  | { kind: 'limit'; limitPrice: string }
);

export function useTradeMarket() {
  return useQuery({
    queryKey: ['trade', 'market'],
    queryFn: ({ signal }) => getJson<TradeMarket>('/api/trade/market', signal),
    refetchInterval: 20_000,
    staleTime: 10_000,
  });
}

export function useAdaCandles() {
  return useQuery({
    queryKey: ['research', 'ada-candles'],
    queryFn: ({ signal }) =>
      getJson<{ rows: CandleRow[]; source: SourceRef; freshness: Freshness }>('/api/research/ada-candles', signal),
    staleTime: 5 * 60_000,
  });
}

export function useOpenOrders(address: string | null) {
  return useQuery({
    queryKey: ['trade', 'orders', address],
    queryFn: ({ signal }) =>
      getJson<{ orders: OpenOrder[] }>(`/api/trade/orders?address=${encodeURIComponent(address ?? '')}`, signal),
    enabled: address !== null,
    refetchInterval: 20_000,
  });
}

/** One past trade. `ada` and `token` are what reached the wallet when it settled, the order's deposit included. */
export interface PastTrade {
  id: string;
  venue: Venue;
  side: Side;
  status: 'open' | 'filled' | 'refunded' | 'cancelled';
  placedAt: string;
  paid: Money;
  ada: string;
  token: Money | null;
  settledTx: string | null;
}

export function useTradeHistory(address: string | null) {
  return useQuery({
    queryKey: ['trade', 'history', address],
    queryFn: ({ signal }) =>
      getJson<{ trades: PastTrade[] }>(`/api/trade/history?address=${encodeURIComponent(address ?? '')}`, signal),
    enabled: address !== null,
    refetchInterval: 60_000,
  });
}

/** Where an order has got to, read from the chain. `ada` and `token` are what reached the wallet when it settled. */
export type OrderProgress =
  | { stage: 'sent' | 'placed' }
  | { stage: 'filled' | 'refunded' | 'cancelled'; txHash: string; ada: string; token: Money | null };

const STAGE_ORDER: OrderProgress['stage'][] = ['sent', 'placed', 'filled', 'refunded', 'cancelled'];

export function isSettled(
  progress: OrderProgress | undefined,
): progress is Exclude<OrderProgress, { stage: 'sent' | 'placed' }> {
  return progress !== undefined && progress.stage !== 'sent' && progress.stage !== 'placed';
}

/** Follows one order until it settles. A limit order can wait for days, so it is looked at less often. */
export function useOrderProgress(order: { txHash: string; address: string; kind: OrderKind }) {
  const client = useQueryClient();
  const queryKey = ['trade', 'progress', order.txHash];
  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const query = new URLSearchParams({ address: order.address, tx: order.txHash });
      const next = await getJson<OrderProgress>(`/api/trade/progress?${query}`, signal);
      // The chain index runs on several servers, and one that is behind must not move an order backwards.
      const last = client.getQueryData<OrderProgress>(queryKey);
      return last && STAGE_ORDER.indexOf(last.stage) > STAGE_ORDER.indexOf(next.stage) ? last : next;
    },
    refetchInterval: ({ state: { data } }) =>
      isSettled(data) ? false : order.kind === 'limit' && data?.stage === 'placed' ? 20_000 : 5_000,
  });
}

export const tradeApi = {
  prepare: (request: SwapRequest) => postJson<PreparedTrade>('/api/trade/swap', request),
  prepareCancel: (address: string, order: string) =>
    postJson<{ tx: string; txHash: string; networkFeeAda: string }>('/api/trade/cancel', { address, order }),
  submit: (tx: string, witnessSet: string) => postJson<{ txHash: string }>('/api/trade/submit', { tx, witnessSet }),
};

/** What a link to the trade page may prefill, for example from the assistant. Anything malformed is ignored. */
export interface TradeSearch {
  side?: Side | undefined;
  venue?: Venue | undefined;
  amount?: string | undefined;
  price?: string | undefined;
}

export function parseTradeSearch(search: Record<string, unknown>): TradeSearch {
  const decimal = (value: unknown) => {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && /^\d{1,12}(\.\d{1,6})?$/.test(text) ? text : undefined;
  };
  // The router merges validated keys into the raw search. Overwrite malformed keys explicitly.
  return {
    side: search.side === 'buy' || search.side === 'sell' ? search.side : undefined,
    venue: search.venue === 'minswap' || search.venue === 'sundae' ? search.venue : undefined,
    amount: decimal(search.amount),
    price: decimal(search.price),
  };
}

/** Match the Worker's decimal input and minimums before showing a quote. Both assets have six decimals. */
export function tradeInputError(text: string, side?: Side): string | null {
  if (!text.trim()) return side ? 'Enter an amount.' : 'Enter a limit price.';
  if (text.trim().length > 24) return 'Enter a shorter number.';
  let raw: bigint;
  try {
    raw = parseDecimalAmount(text, ADA_DECIMALS);
  } catch {
    return 'Enter a plain number with up to 6 decimal places.';
  }
  if (side === 'buy' && raw < 5_000_000n) return 'The minimum is 5 ADA.';
  if (side === 'sell' && raw < 2_000_000n) return 'The minimum is 2 tUSD.';
  return raw === 0n ? 'Enter a price above zero.' : null;
}

/** The exchange fee budget and refundable deposit both leave the wallet up front, even on a sale. */
export function upfrontCost(review: TradeReview): string {
  const amounts = [review.exchangeFeeAda, review.depositAda, review.networkFeeAda];
  if (review.side === 'buy') amounts.push(review.pay.amount);
  const total = amounts.reduce((sum, amount) => sum + parseDecimalAmount(amount, ADA_DECIMALS), 0n);
  const ada = `${formatRawAmount(total, ADA_DECIMALS)} ADA`;
  return review.side === 'buy' ? ada : `${review.pay.amount} ${review.pay.symbol} + ${ada}`;
}

/** A rough result while typing. A fixed-price pool cannot fill a trade beyond its remaining reserves. */
export function estimate(market: VenueMarket, side: Side, amount: number): number | null {
  const afterFee = amount * (1 - market.feePct / 100);
  const [reserveIn, reserveOut] =
    side === 'buy'
      ? [Number(market.reserveAda), Number(market.reserveToken)]
      : [Number(market.reserveToken), Number(market.reserveAda)];
  if (market.fixedPrice) {
    // Like the Worker, round the input after the pool fee before converting it to the other asset.
    const net = Math.floor((Math.round(amount * 1e6) * (10_000 - Math.round(market.feePct * 100))) / 10_000);
    const out = Math.floor(side === 'buy' ? net / market.adaPerToken : net * market.adaPerToken);
    return out > Math.round(reserveOut * 1e6) ? null : out / 1e6;
  }
  return (afterFee * reserveOut) / (reserveIn + afterFee);
}
