import { z } from 'zod';

import type { Snapshot } from './source.ts';

/** Minswap's ADA/USDM pool on mainnet: the deepest ADA-to-dollar market with public price history. */
const POOL =
  'f5808c2c990d86da54bfc97d89cee6efa20cd8461616359478d96b4c7dd6988c5a86693c76aeec1ea94afa41770be0de21a775ca7a2a1eabdb6a0171';

/** Four-hour candles for about 30 days, priced in USDM per ADA. */
export const ADA_CANDLES_URL =
  `https://api.geckoterminal.com/api/v2/networks/cardano/pools/${POOL}/ohlcv/hour` +
  '?aggregate=4&limit=180&currency=token';

export interface CandleRow {
  /** Start of the candle, in Unix seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

const Price = z.number().positive();
const Candle = z.tuple([z.number().int().positive(), Price, Price, Price, Price, z.number()]);
const Envelope = z.object({ data: z.object({ attributes: z.object({ ohlcv_list: z.array(z.unknown()) }) }) });

export function parseAdaCandles(input: unknown, fetchedAt: Date): Snapshot<CandleRow> {
  const list = Envelope.parse(input).data.attributes.ohlcv_list;
  let dropped = 0;
  const byTime = new Map<number, CandleRow>();
  for (const item of list) {
    const parsed = Candle.safeParse(item);
    if (!parsed.success) {
      dropped += 1;
      continue;
    }
    const [time, open, high, low, close] = parsed.data;
    byTime.set(time, { time, open, high, low, close });
  }
  // Charts need strictly rising times; the provider sends the newest first.
  const rows = [...byTime.values()].sort((a, b) => a.time - b.time);
  const latest = rows.at(-1);
  return {
    source: {
      provider: 'geckoterminal',
      dataset: 'ada_candles',
      url: ADA_CANDLES_URL,
      fetchedAt: fetchedAt.toISOString(),
      asOf: latest ? new Date(latest.time * 1000).toISOString() : null,
    },
    rows,
    dropped,
  };
}

/** Keeps only what the parser reads. */
export function adaCandlesSubset(raw: unknown): unknown {
  return { data: { attributes: { ohlcv_list: Envelope.parse(raw).data.attributes.ohlcv_list } } };
}
