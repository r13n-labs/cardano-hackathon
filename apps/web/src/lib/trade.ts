import type { CandleRow } from '@ch/data/candles';
import type { SourceRef } from '@ch/data/source';
import { useQuery } from '@tanstack/react-query';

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
