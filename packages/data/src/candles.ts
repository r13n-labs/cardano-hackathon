import { z } from 'zod';

import type { Snapshot } from './source.ts';

/**
 * Four-hour ADA/USD candles from Kraken's public market data. The on-chain aggregators with keyless price history do
 * not keep Cardano pools current, and ADA's dollar price is the same everywhere that matters for a chart.
 */
export const ADA_CANDLES_URL = 'https://api.kraken.com/0/public/OHLC?pair=ADAUSD&interval=240';

const PAIR = 'ADAUSD';
/** About 30 days. Kraken sends four months. */
const KEEP = 180;

export interface CandleRow {
  /** Start of the candle, in Unix seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/** Prices arrive as decimal text. */
const Price = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .transform(Number)
  .pipe(z.number().positive());
const Candle = z.tuple([z.number().int().positive(), Price, Price, Price, Price]).rest(z.unknown());
const Envelope = z.object({
  error: z.array(z.string()).max(0),
  result: z.object({ [PAIR]: z.array(z.unknown()) }),
});

export function parseAdaCandles(input: unknown, fetchedAt: Date): Snapshot<CandleRow> {
  let dropped = 0;
  const byTime = new Map<number, CandleRow>();
  for (const item of Envelope.parse(input).result[PAIR]) {
    const parsed = Candle.safeParse(item);
    if (!parsed.success) {
      dropped += 1;
      continue;
    }
    const [time, open, high, low, close] = parsed.data;
    byTime.set(time, { time, open, high, low, close });
  }
  // Charts need strictly rising times.
  const rows = [...byTime.values()].sort((a, b) => a.time - b.time);
  const latest = rows.at(-1);
  return {
    source: {
      provider: 'kraken',
      dataset: 'ada_usd_candles',
      url: ADA_CANDLES_URL,
      fetchedAt: fetchedAt.toISOString(),
      asOf: latest ? new Date(latest.time * 1000).toISOString() : null,
    },
    rows,
    dropped,
  };
}

/** Keeps the newest candles; the envelope is checked here so an error answer is never stored. */
export function adaCandlesSubset(raw: unknown): unknown {
  return { error: [], result: { [PAIR]: Envelope.parse(raw).result[PAIR].slice(-KEEP) } };
}
