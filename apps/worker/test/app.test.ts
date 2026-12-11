import { env, exports } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { beforeEach, describe, expect, it } from 'vitest';

import snapshot from '../../../research/data/cardano-defillama.json' with { type: 'json' };
import { createApp } from '../src/app.ts';
import { dataSnapshots } from '../src/db/schema.ts';
import { categorySummary, tvlSummary } from '../src/research/routes.ts';
import { saveSnapshot } from '../src/research/store.ts';

const ORIGIN = 'https://ch.test';
const db = drizzle(env.DB);

function get(path: string): Promise<Response> {
  return exports.default.fetch(`${ORIGIN}${path}`);
}

beforeEach(async () => {
  await db.delete(dataSnapshots);
});

describe('health and errors', () => {
  it('reports the network and a working database', async () => {
    const response = await get('/api/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      service: 'cardano-hackathon',
      network: 'preprod',
      database: 'ok',
    });
    expect(response.headers.get('x-request-id')).toBeTruthy();
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('answers unknown endpoints with the error envelope', async () => {
    const response = await get('/api/nothing-here');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: 'not_found', message: 'No such endpoint.' } });
  });

  it('answers 503 without naming the variable when configuration is invalid', async () => {
    const response = await createApp().request('/api/health', {}, { ...env, CARDANO_NETWORK: 'moon' });
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(text).not.toContain('CARDANO_NETWORK');
    expect(JSON.parse(text)).toMatchObject({ error: { code: 'unavailable' } });
  });
});

describe('research', () => {
  it('serves the bundled snapshot, marked as such, before ingestion has run', async () => {
    const response = await get('/api/research/protocols');
    expect(response.status).toBe(200);
    const body = await response.json<{ rows: { slug: string }[]; freshness: { origin: string } }>();
    expect(body.freshness.origin).toBe('bundled');
    expect(body.rows.length).toBeGreaterThan(10);
    expect(response.headers.get('cache-control')).toBe('public, max-age=60');
  });

  it('prefers a stored live snapshot', async () => {
    const now = Date.now();
    await saveSnapshot(db, 'protocols', snapshot.protocols, now);
    const body = await (await get('/api/research/protocols')).json<{ freshness: { origin: string; stale: boolean } }>();
    expect(body.freshness).toMatchObject({ origin: 'live', stale: false });
  });

  it('filters protocols by category and finds one by slug', async () => {
    const all = await (await get('/api/research/protocols')).json<{ rows: { slug: string; category: string }[] }>();
    const first = all.rows[0];
    if (!first) throw new Error('expected protocols');
    const filtered = await (await get(`/api/research/protocols?category=${encodeURIComponent(first.category)}`)).json<{
      rows: { category: string }[];
    }>();
    expect(filtered.rows.every((row) => row.category === first.category)).toBe(true);
    const one = await get(`/api/research/protocols/${first.slug}`);
    expect(await one.json()).toMatchObject({ protocol: { slug: first.slug } });
    expect((await get('/api/research/protocols/not-a-protocol')).status).toBe(404);
  });

  it('serves yields, chain TVL and an overview', async () => {
    const yields = await (await get('/api/research/yields?stablecoin=true')).json<{
      rows: { stablecoin: boolean }[];
      projects: string[];
    }>();
    expect(yields.rows.every((row) => row.stablecoin)).toBe(true);
    expect(yields.projects.length).toBeGreaterThan(0);
    const tvl = await (await get('/api/research/chain-tvl')).json<{ points: unknown[] }>();
    expect(tvl.points.length).toBeGreaterThan(30);
    const overview = await (await get('/api/research/overview')).json<{
      tvl: { usd: number };
      topProtocols: unknown[];
    }>();
    expect(overview.tvl.usd).toBeGreaterThan(0);
    expect(overview.topProtocols).toHaveLength(5);
  });

  it('summarises TVL changes and categories without inventing values', () => {
    expect(tvlSummary([])).toEqual({ usd: null, change1dPct: null, change7dPct: null, asOf: null });
    const two = tvlSummary([
      { date: '2026-12-09T00:00:00.000Z', tvlUsd: 100 },
      { date: '2026-12-10T00:00:00.000Z', tvlUsd: 110 },
    ]);
    expect(two).toMatchObject({ usd: 110, change7dPct: null });
    expect(two.change1dPct).toBeCloseTo(10);
    expect(categorySummary([])).toEqual([]);
  });
});

describe('portfolio', () => {
  it('rejects an address for the wrong network without calling the chain', async () => {
    const mainnet =
      'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwqfjkjv7';
    const response = await get(`/api/portfolio/${mainnet}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_request' } });
  });
});
