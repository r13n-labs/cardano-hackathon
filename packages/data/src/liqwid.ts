import { z } from 'zod';

import { finiteOrNull, type Snapshot } from './source.ts';

export const LIQWID_URL = 'https://v2.api.liqwid.finance/graphql';

export const LIQWID_QUERY =
  '{ liqwid { data { markets(input: { perPage: 100 }) { results { id symbol displayName supplyAPY lqSupplyAPY borrowAPY ' +
  'utilization supply borrow liquidity private delisting frozen asset { price } } } } } }';

/** A Liqwid lending market on mainnet. Rates are what the protocol reports now, not promises. */
export interface LendingRow {
  id: string;
  symbol: string;
  name: string;
  supplyApyPct: number | null;
  /** Extra yield paid in Liqwid's LQ token, on top of `supplyApyPct`. */
  rewardApyPct: number | null;
  borrowApyPct: number | null;
  utilizationPct: number | null;
  suppliedUsd: number | null;
  availableUsd: number | null;
  /** Liqwid is winding this market down: its rates can look extreme and funds may be hard to withdraw. */
  delisting: boolean;
  frozen: boolean;
}

const loose = z.unknown().optional();

const Market = z.object({
  id: z.string().min(1),
  symbol: z.string().min(1),
  displayName: z.string().nullish(),
  supplyAPY: loose,
  lqSupplyAPY: loose,
  borrowAPY: loose,
  utilization: loose,
  supply: loose,
  liquidity: loose,
  private: z.boolean().nullish(),
  delisting: z.boolean().nullish(),
  frozen: z.boolean().nullish(),
  asset: z.object({ price: loose }).nullish(),
});

const Envelope = z.object({
  data: z.object({
    liqwid: z.object({ data: z.object({ markets: z.object({ results: z.array(z.unknown()) }) }) }),
  }),
});

export function parseLending(input: unknown, fetchedAt: Date): Snapshot<LendingRow> {
  let dropped = 0;
  const rows: LendingRow[] = [];
  for (const item of Envelope.parse(input).data.liqwid.data.markets.results) {
    const parsed = Market.safeParse(item);
    if (!parsed.success) {
      dropped += 1;
      continue;
    }
    const market = parsed.data;
    if (market.private) continue;
    const price = finiteOrNull(market.asset?.price);
    rows.push({
      id: market.id,
      symbol: market.symbol,
      name: market.displayName ?? market.symbol,
      supplyApyPct: percent(market.supplyAPY),
      rewardApyPct: percent(market.lqSupplyAPY),
      borrowApyPct: percent(market.borrowAPY),
      utilizationPct: percent(market.utilization),
      suppliedUsd: usd(market.supply, price),
      availableUsd: usd(market.liquidity, price),
      delisting: market.delisting === true,
      frozen: market.frozen === true,
    });
  }
  // Open markets first, then the largest.
  rows.sort((a, b) => Number(a.delisting) - Number(b.delisting) || (b.suppliedUsd ?? -1) - (a.suppliedUsd ?? -1));
  return {
    source: {
      provider: 'liqwid',
      dataset: 'lending',
      url: LIQWID_URL,
      fetchedAt: fetchedAt.toISOString(),
      asOf: fetchedAt.toISOString(),
    },
    rows,
    dropped,
  };
}

/** Keeps only the markets list; the envelope is checked here so an error answer is never stored. */
export function lendingSubset(raw: unknown): unknown {
  return { data: { liqwid: { data: { markets: { results: Envelope.parse(raw).data.liqwid.data.markets.results } } } } };
}

function percent(fraction: unknown): number | null {
  const value = finiteOrNull(fraction);
  return value === null ? null : value * 100;
}

function usd(amount: unknown, price: number | null): number | null {
  const value = finiteOrNull(amount);
  return value === null || price === null ? null : value * price;
}
