import type { ChainTvlPoint, ProtocolRow } from '@ch/data/defillama';
import { AppError } from '@ch/domain/errors';
import { drizzle } from 'drizzle-orm/d1';
import { Hono } from 'hono';

import type { AppEnv } from '../app.ts';
import { readSnapshot } from './store.ts';

const CACHE_CONTROL = 'public, max-age=60';
const TOP_PROTOCOLS = 5;

export function createResearchRoutes() {
  const routes = new Hono<AppEnv>();

  routes.get('/overview', async (c) => {
    const db = drizzle(c.env.DB);
    const now = Date.now();
    const [tvl, protocols] = await Promise.all([
      readSnapshot(db, 'chain_tvl', now),
      readSnapshot(db, 'protocols', now),
    ]);
    c.header('cache-control', CACHE_CONTROL);
    return c.json({
      tvl: tvlSummary(tvl.snapshot.rows),
      protocolCount: protocols.snapshot.rows.length,
      categories: categorySummary(protocols.snapshot.rows),
      topProtocols: protocols.snapshot.rows.slice(0, TOP_PROTOCOLS),
      sources: { chainTvl: tvl.snapshot.source, protocols: protocols.snapshot.source },
      freshness: { chainTvl: tvl.freshness, protocols: protocols.freshness },
    });
  });

  routes.get('/chain-tvl', async (c) => {
    const { snapshot, freshness } = await readSnapshot(drizzle(c.env.DB), 'chain_tvl', Date.now());
    c.header('cache-control', CACHE_CONTROL);
    return c.json({ points: snapshot.rows, source: snapshot.source, freshness });
  });

  routes.get('/protocols', async (c) => {
    const { snapshot, freshness } = await readSnapshot(drizzle(c.env.DB), 'protocols', Date.now());
    const category = c.req.query('category');
    const rows = category ? snapshot.rows.filter((row) => row.category === category) : snapshot.rows;
    c.header('cache-control', CACHE_CONTROL);
    return c.json({ rows, categories: categorySummary(snapshot.rows), source: snapshot.source, freshness });
  });

  routes.get('/protocols/:slug', async (c) => {
    const { snapshot, freshness } = await readSnapshot(drizzle(c.env.DB), 'protocols', Date.now());
    const protocol = snapshot.rows.find((row) => row.slug === c.req.param('slug'));
    if (!protocol) throw new AppError('not_found', 'No Cardano protocol with that name.');
    c.header('cache-control', CACHE_CONTROL);
    return c.json({ protocol, source: snapshot.source, freshness });
  });

  routes.get('/yields', async (c) => {
    const { snapshot, freshness } = await readSnapshot(drizzle(c.env.DB), 'yields', Date.now());
    const project = c.req.query('project');
    const stablecoinOnly = c.req.query('stablecoin') === 'true';
    const rows = snapshot.rows.filter(
      (row) => (!project || row.project === project) && (!stablecoinOnly || row.stablecoin === true),
    );
    const projects = [...new Set(snapshot.rows.map((row) => row.project))].sort();
    c.header('cache-control', CACHE_CONTROL);
    return c.json({ rows, projects, source: snapshot.source, freshness });
  });

  /** Mainnet ADA price history, for the trade page's chart. */
  routes.get('/ada-candles', async (c) => {
    const { snapshot, freshness } = await readSnapshot(drizzle(c.env.DB), 'ada_usd_candles', Date.now());
    c.header('cache-control', CACHE_CONTROL);
    return c.json({ rows: snapshot.rows, source: snapshot.source, freshness });
  });

  routes.get('/lending', async (c) => {
    const { snapshot, freshness } = await readSnapshot(drizzle(c.env.DB), 'lending', Date.now());
    c.header('cache-control', CACHE_CONTROL);
    return c.json({ rows: snapshot.rows, source: snapshot.source, freshness });
  });

  return routes;
}

export interface TvlSummary {
  usd: number | null;
  change1dPct: number | null;
  change7dPct: number | null;
  asOf: string | null;
}

/** Latest Cardano TVL and its change over one and seven daily points. Missing history leaves changes null. */
export function tvlSummary(points: readonly ChainTvlPoint[]): TvlSummary {
  const latest = points.at(-1);
  return {
    usd: latest?.tvlUsd ?? null,
    change1dPct: changePct(latest?.tvlUsd, points.at(-2)?.tvlUsd),
    change7dPct: changePct(latest?.tvlUsd, points.at(-8)?.tvlUsd),
    asOf: latest?.date ?? null,
  };
}

export interface CategorySummary {
  category: string;
  protocolCount: number;
  cardanoTvlUsd: number;
}

export function categorySummary(rows: readonly ProtocolRow[]): CategorySummary[] {
  const byCategory = new Map<string, CategorySummary>();
  for (const row of rows) {
    const category = row.category ?? 'Uncategorized';
    const entry = byCategory.get(category) ?? { category, protocolCount: 0, cardanoTvlUsd: 0 };
    entry.protocolCount += 1;
    entry.cardanoTvlUsd += row.cardanoTvlUsd ?? 0;
    byCategory.set(category, entry);
  }
  return [...byCategory.values()].sort((a, b) => b.cardanoTvlUsd - a.cardanoTvlUsd);
}

function changePct(current: number | undefined, previous: number | undefined): number | null {
  if (current === undefined || previous === undefined || previous === 0) return null;
  return ((current - previous) / previous) * 100;
}
