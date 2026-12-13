import { env } from 'cloudflare:workers';
import { ADA_CANDLES_URL } from '@ch/data/candles';
import { LIQWID_URL } from '@ch/data/liqwid';
import { jobs, outbox } from '@ch/jobs/schema';
import { drizzle } from 'drizzle-orm/d1';
import { beforeEach, describe, expect, it } from 'vitest';
import snapshot from '../../../research/data/cardano-defillama.json' with { type: 'json' };
import markets from '../../../research/data/cardano-markets.json' with { type: 'json' };
import { dataSnapshots, RESEARCH_DATASETS } from '../src/db/schema.ts';
import { type FetchFn, runIngestionTick } from '../src/research/ingest.ts';
import { readSnapshot, saveSnapshot } from '../src/research/store.ts';

const db = drizzle(env.DB);
const WINDOW_MS = 15 * 60_000;
const T0 = 1_000 * WINDOW_MS;
const DATASETS = RESEARCH_DATASETS.length;

const FEEDS: Record<string, unknown> = {
  'https://api.llama.fi/protocols': snapshot.protocols,
  'https://api.llama.fi/v2/historicalChainTvl/Cardano': snapshot.chainTvl,
  'https://yields.llama.fi/pools': snapshot.yields,
  [ADA_CANDLES_URL]: markets.adaCandles,
  [LIQWID_URL]: markets.lending,
};

const feeds: FetchFn = async (input) => {
  const body = FEEDS[input];
  return body === undefined ? new Response('missing', { status: 404 }) : Response.json(body);
};

beforeEach(async () => {
  await db.delete(dataSnapshots);
  await db.delete(outbox);
  await db.delete(jobs);
});

describe('research ingestion', () => {
  it('enqueues each dataset once per window and stores one per tick', async () => {
    const first = await runIngestionTick(db, feeds, T0, 'tick-1');
    expect(first.enqueued).toBe(DATASETS);
    const ticks = [first];
    for (let minute = 1; minute < DATASETS; minute += 1) {
      ticks.push(await runIngestionTick(db, feeds, T0 + minute * 60_000, `tick-${minute + 1}`));
    }
    const idle = await runIngestionTick(db, feeds, T0 + DATASETS * 60_000, 'tick-idle');
    expect(ticks.slice(1).every((tick) => tick.enqueued === 0)).toBe(true);
    expect(ticks.every((tick) => tick.ran?.status === 'stored')).toBe(true);
    expect([idle.enqueued, idle.ran]).toEqual([0, null]);
    expect(ticks.map((tick) => tick.ran?.dataset).sort()).toEqual([...RESEARCH_DATASETS].sort());
    for (const dataset of RESEARCH_DATASETS) {
      expect((await readSnapshot(db, dataset, T0 + DATASETS * 60_000)).freshness.origin).toBe('live');
    }
    expect(await db.select().from(outbox)).toHaveLength(DATASETS);
    expect((await runIngestionTick(db, feeds, T0 + WINDOW_MS, 'next-window')).enqueued).toBe(DATASETS);
  });

  it('stores nothing from a broken feed and retries later', async () => {
    const broken: FetchFn = async () => Response.json({ unexpected: true });
    const tick = await runIngestionTick(db, broken, T0, 'tick-1');
    expect(tick.ran).toMatchObject({ status: 'failed' });
    expect(await db.select().from(dataSnapshots)).toHaveLength(0);
    const [failed] = await db.select().from(jobs).where(undefined);
    expect(failed).toBeDefined();
    expect((await readSnapshot(db, 'protocols', T0)).freshness.origin).toBe('bundled');
  });

  it('marks a price feed stale when its newest candle is old, even if it was just fetched', async () => {
    const newest = markets.adaCandles.result.ADAUSD.at(-1)?.[0];
    if (typeof newest !== 'number') throw new Error('expected a candle');
    const newestMs = newest * 1000;
    const hour = 60 * 60_000;
    for (const [fetchedMs, stale] of [
      [newestMs + 5 * hour, false],
      [newestMs + 70 * hour, true],
    ] as const) {
      await saveSnapshot(db, 'ada_usd_candles', markets.adaCandles, fetchedMs);
      const { freshness } = await readSnapshot(db, 'ada_usd_candles', fetchedMs + 60_000);
      expect(freshness).toMatchObject({ origin: 'live', stale });
    }
  });

  it('keeps only the newest few snapshots per dataset', async () => {
    for (let window = 0; window < 5; window += 1) {
      for (let tick = 0; tick < DATASETS; tick += 1) {
        await runIngestionTick(db, feeds, T0 + window * WINDOW_MS + tick * 60_000, `w${window}-t${tick}`);
      }
    }
    const rows = await db.select({ dataset: dataSnapshots.dataset }).from(dataSnapshots);
    const perDataset = rows.reduce<Record<string, number>>((counts, row) => {
      counts[row.dataset] = (counts[row.dataset] ?? 0) + 1;
      return counts;
    }, {});
    expect(perDataset).toEqual(Object.fromEntries(RESEARCH_DATASETS.map((dataset) => [dataset, 3])));
  });
});
