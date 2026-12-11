import { env } from 'cloudflare:workers';
import { jobs, outbox } from '@harness/jobs/schema';
import { drizzle } from 'drizzle-orm/d1';
import { beforeEach, describe, expect, it } from 'vitest';

import snapshot from '../../../research/data/cardano-defillama.json' with { type: 'json' };
import { dataSnapshots } from '../src/db/schema.ts';
import { type FetchFn, runIngestionTick } from '../src/research/ingest.ts';
import { readSnapshot } from '../src/research/store.ts';

const db = drizzle(env.DB);
const WINDOW_MS = 15 * 60_000;
const T0 = 1_000 * WINDOW_MS;

const FEEDS: Record<string, unknown> = {
  'https://api.llama.fi/protocols': snapshot.protocols,
  'https://api.llama.fi/v2/historicalChainTvl/Cardano': snapshot.chainTvl,
  'https://yields.llama.fi/pools': snapshot.yields,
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
    expect(first.enqueued).toBe(3);
    expect(first.ran).toMatchObject({ status: 'stored' });
    const second = await runIngestionTick(db, feeds, T0 + 60_000, 'tick-2');
    const third = await runIngestionTick(db, feeds, T0 + 120_000, 'tick-3');
    const idle = await runIngestionTick(db, feeds, T0 + 180_000, 'tick-4');
    expect([second.enqueued, third.enqueued, idle.enqueued]).toEqual([0, 0, 0]);
    expect(idle.ran).toBeNull();
    const datasets = [first, second, third].map((tick) => tick.ran?.dataset).sort();
    expect(datasets).toEqual(['chain_tvl', 'protocols', 'yields']);
    expect((await readSnapshot(db, 'yields', T0 + 180_000)).freshness.origin).toBe('live');
    expect(await db.select().from(outbox)).toHaveLength(3);
    expect((await runIngestionTick(db, feeds, T0 + WINDOW_MS, 'tick-5')).enqueued).toBe(3);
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

  it('keeps only the newest few snapshots per dataset', async () => {
    for (let window = 0; window < 5; window += 1) {
      for (let tick = 0; tick < 3; tick += 1) {
        await runIngestionTick(db, feeds, T0 + window * WINDOW_MS + tick * 60_000, `w${window}-t${tick}`);
      }
    }
    const rows = await db.select({ dataset: dataSnapshots.dataset }).from(dataSnapshots);
    const perDataset = rows.reduce<Record<string, number>>((counts, row) => {
      counts[row.dataset] = (counts[row.dataset] ?? 0) + 1;
      return counts;
    }, {});
    expect(perDataset).toEqual({ protocols: 3, chain_tvl: 3, yields: 3 });
  });
});
