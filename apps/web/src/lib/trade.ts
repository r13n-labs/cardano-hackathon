import type { CandleRow } from '@ch/data/candles';
import type { SourceRef } from '@ch/data/source';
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
  side?: Side;
  venue?: Venue;
  amount?: string;
  price?: string;
}

export function parseTradeSearch(search: Record<string, unknown>): TradeSearch {
  const decimal = (value: unknown) => {
    const text = typeof value === 'number' ? String(value) : value;
    return typeof text === 'string' && /^\d{1,12}(\.\d{1,6})?$/.test(text) ? text : undefined;
  };
  const amount = decimal(search.amount);
  const price = decimal(search.price);
  return {
    ...(search.side === 'buy' || search.side === 'sell' ? { side: search.side } : {}),
    ...(search.venue === 'minswap' || search.venue === 'sundae' ? { venue: search.venue } : {}),
    ...(amount ? { amount } : {}),
    ...(price ? { price } : {}),
  };
}

/** A rough result for the ticket while typing. The review shows the exact figures the Worker computed. */
export function estimate(market: VenueMarket, side: Side, amount: number): number {
  const afterFee = amount * (1 - market.feePct / 100);
  const [reserveIn, reserveOut] =
    side === 'buy'
      ? [Number(market.reserveAda), Number(market.reserveToken)]
      : [Number(market.reserveToken), Number(market.reserveAda)];
  if (market.fixedPrice) return side === 'buy' ? afterFee / market.adaPerToken : afterFee * market.adaPerToken;
  return (afterFee * reserveOut) / (reserveIn + afterFee);
}
