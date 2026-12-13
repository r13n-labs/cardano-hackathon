import { type CandleRow, parseAdaCandles } from '@ch/data/candles';
import {
  type ChainTvlPoint,
  type ProtocolRow,
  parseChainTvl,
  parseProtocols,
  parseYields,
  type YieldRow,
} from '@ch/data/defillama';
import { type LendingRow, parseLending } from '@ch/data/liqwid';
import type { Snapshot } from '@ch/data/source';
import type { Db } from '@ch/jobs/jobs';
import { and, desc, eq, notInArray } from 'drizzle-orm';

import bundled from '../../../../research/data/cardano-defillama.json' with { type: 'json' };
import bundledMarkets from '../../../../research/data/cardano-markets.json' with { type: 'json' };
import { dataSnapshots, type RESEARCH_DATASETS } from '../db/schema.ts';

export type Dataset = (typeof RESEARCH_DATASETS)[number];

interface RowsOf {
  protocols: ProtocolRow;
  chain_tvl: ChainTvlPoint;
  yields: YieldRow;
  ada_usd_candles: CandleRow;
  lending: LendingRow;
}

/** How current a served dataset is. `bundled` is the dated snapshot shipped with the app. */
export interface Freshness {
  origin: 'live' | 'bundled';
  fetchedAt: string;
  ageSeconds: number;
  stale: boolean;
}

export interface Served<D extends Dataset> {
  snapshot: Snapshot<RowsOf[D]>;
  freshness: Freshness;
}

const HOUR_MS = 3_600_000;

/** After this, a dataset is shown as stale. DefiLlama refreshes protocols and yields hourly, chain TVL daily; a candle
 * covers four hours. */
const STALE_AFTER_MS: Record<Dataset, number> = {
  protocols: 3 * HOUR_MS,
  chain_tvl: 30 * HOUR_MS,
  yields: 3 * HOUR_MS,
  ada_usd_candles: 6 * HOUR_MS,
  lending: 3 * HOUR_MS,
};

/**
 * A feed can keep answering after its data has stopped moving, so a time series is also stale when its newest point is
 * this old, however recently it was fetched.
 */
const STALE_AFTER_LAST_POINT_MS: Partial<Record<Dataset, number>> = { ada_usd_candles: 9 * HOUR_MS };

/** Stored snapshots kept per dataset; older ones are pruned on each save. */
const KEEP_PER_DATASET = 3;

const PARSERS: { [D in Dataset]: (raw: unknown, fetchedAt: Date) => Snapshot<RowsOf[D]> } = {
  protocols: parseProtocols,
  chain_tvl: parseChainTvl,
  yields: parseYields,
  ada_usd_candles: parseAdaCandles,
  lending: parseLending,
};

const BUNDLED: Record<Dataset, { raw: unknown; fetchedAt: string }> = {
  protocols: { raw: bundled.protocols, fetchedAt: bundled.fetchedAt },
  chain_tvl: { raw: bundled.chainTvl, fetchedAt: bundled.fetchedAt },
  yields: { raw: bundled.yields, fetchedAt: bundled.fetchedAt },
  ada_usd_candles: { raw: bundledMarkets.adaCandles, fetchedAt: bundledMarkets.fetchedAt },
  lending: { raw: bundledMarkets.lending, fetchedAt: bundledMarkets.fetchedAt },
};

/**
 * The newest stored snapshot of a dataset, or the bundled one when ingestion has not stored any yet. Stored rows
 * hold the provider's raw subset and are validated by the same parser on every read.
 */
export async function readSnapshot<D extends Dataset>(db: Db, dataset: D, nowMs: number): Promise<Served<D>> {
  const [row] = await db
    .select({ fetchedMs: dataSnapshots.fetchedMs, body: dataSnapshots.body })
    .from(dataSnapshots)
    .where(eq(dataSnapshots.dataset, dataset))
    .orderBy(desc(dataSnapshots.fetchedMs))
    .limit(1);
  if (row) {
    const snapshot = PARSERS[dataset](JSON.parse(row.body), new Date(row.fetchedMs));
    return { snapshot, freshness: freshness('live', row.fetchedMs, dataset, nowMs, snapshot.source.asOf) };
  }
  const { raw, fetchedAt } = BUNDLED[dataset];
  const fetchedMs = Date.parse(fetchedAt);
  const snapshot = PARSERS[dataset](raw, new Date(fetchedMs));
  return { snapshot, freshness: freshness('bundled', fetchedMs, dataset, nowMs, snapshot.source.asOf) };
}

/** Validates and stores a raw subset. Throws, storing nothing, when the provider's data does not parse. */
export async function saveSnapshot(
  db: Db,
  dataset: Dataset,
  raw: unknown,
  fetchedMs: number,
): Promise<Snapshot<unknown>> {
  const snapshot = PARSERS[dataset](raw, new Date(fetchedMs));
  if (snapshot.rows.length === 0) throw new Error(`The ${dataset} feed had no usable rows.`);
  await db.insert(dataSnapshots).values({
    id: crypto.randomUUID(),
    provider: snapshot.source.provider,
    dataset,
    fetchedMs,
    asOf: snapshot.source.asOf,
    rowCount: snapshot.rows.length,
    dropped: snapshot.dropped,
    body: JSON.stringify(raw),
  });
  const keep = db
    .select({ id: dataSnapshots.id })
    .from(dataSnapshots)
    .where(eq(dataSnapshots.dataset, dataset))
    .orderBy(desc(dataSnapshots.fetchedMs))
    .limit(KEEP_PER_DATASET);
  await db.delete(dataSnapshots).where(and(eq(dataSnapshots.dataset, dataset), notInArray(dataSnapshots.id, keep)));
  return snapshot;
}

function freshness(
  origin: Freshness['origin'],
  fetchedMs: number,
  dataset: Dataset,
  nowMs: number,
  asOf: string | null,
): Freshness {
  const ageMs = Math.max(0, nowMs - fetchedMs);
  const pointLimitMs = STALE_AFTER_LAST_POINT_MS[dataset];
  const stalled = pointLimitMs !== undefined && asOf !== null && nowMs - Date.parse(asOf) > pointLimitMs;
  return {
    origin,
    fetchedAt: new Date(fetchedMs).toISOString(),
    ageSeconds: Math.round(ageMs / 1000),
    stale: stalled || ageMs > STALE_AFTER_MS[dataset],
  };
}
