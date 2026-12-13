import { ADA_CANDLES_URL, adaCandlesSubset } from '@ch/data/candles';
import { cardanoProtocolsSubset, cardanoYieldsSubset, chainTvlSubset, DEFILLAMA_URLS } from '@ch/data/defillama';
import { LIQWID_QUERY, LIQWID_URL, lendingSubset } from '@ch/data/liqwid';
import { claim, complete, type Db, enqueue, fail, prune } from '@ch/jobs/jobs';

import { RESEARCH_DATASETS } from '../db/schema.ts';
import { type Dataset, saveSnapshot } from './store.ts';

const INGEST_KIND = 'research.ingest';

/** Ingestion runs once per window per dataset; the dedupe key makes extra cron ticks no-ops. */
const WINDOW_MS = 15 * 60_000;
const LEASE_MS = 5 * 60_000;
const RETRY_DELAY_MS = 60_000;
const MAX_ATTEMPTS = 3;
/** Finished jobs are kept this long, for looking into a failure. */
const KEEP_FINISHED_MS = 24 * 3_600_000;

interface Source {
  url: string;
  /** Present for a GraphQL source, which takes its query in a POST. */
  query?: string;
  timeoutMs: number;
  subset: (raw: unknown) => unknown;
}

const SOURCES: Record<Dataset, Source> = {
  protocols: { url: DEFILLAMA_URLS.protocols, timeoutMs: 60_000, subset: cardanoProtocolsSubset },
  chain_tvl: { url: DEFILLAMA_URLS.chainTvl, timeoutMs: 30_000, subset: chainTvlSubset },
  // The yields feed is about 10 MB and can take half a minute to arrive.
  yields: { url: DEFILLAMA_URLS.yields, timeoutMs: 120_000, subset: cardanoYieldsSubset },
  ada_usd_candles: { url: ADA_CANDLES_URL, timeoutMs: 30_000, subset: adaCandlesSubset },
  lending: { url: LIQWID_URL, query: LIQWID_QUERY, timeoutMs: 30_000, subset: lendingSubset },
};

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface TickResult {
  enqueued: number;
  ran: { dataset: Dataset; status: 'stored' | 'failed'; rows?: number; error?: string } | null;
}

/**
 * One scheduler tick: enqueue this window's ingestion jobs, then run at most one. Each feed is parsed in its own
 * invocation, which keeps memory per invocation to one large payload.
 */
export async function runIngestionTick(db: Db, fetchFn: FetchFn, nowMs: number, owner: string): Promise<TickResult> {
  const window = Math.floor(nowMs / WINDOW_MS);
  let enqueued = 0;
  for (const dataset of RESEARCH_DATASETS) {
    const job = await enqueue(
      db,
      { kind: INGEST_KIND, payload: { dataset }, dedupeKey: `${dataset}:${window}`, maxAttempts: MAX_ATTEMPTS },
      nowMs,
    );
    if (job.created) enqueued += 1;
  }
  // Once per window is plenty, and keeps the other ticks cheap.
  if (enqueued > 0) await prune(db, nowMs - KEEP_FINISHED_MS);
  const lease = await claim(db, { owner, leaseMs: LEASE_MS, nowMs, kinds: [INGEST_KIND] });
  if (!lease) return { enqueued, ran: null };
  const dataset = datasetOf(lease.payload);
  if (!dataset) {
    await fail(db, lease, 'Unknown dataset in job payload.', nowMs, RETRY_DELAY_MS);
    return { enqueued, ran: null };
  }
  try {
    const rows = await ingest(db, dataset, fetchFn, nowMs);
    await complete(db, lease, Date.now(), { topic: 'research.updated', payload: { dataset, rows } });
    return { enqueued, ran: { dataset, status: 'stored', rows } };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Ingestion failed.';
    await fail(db, lease, message, Date.now(), RETRY_DELAY_MS);
    return { enqueued, ran: { dataset, status: 'failed', error: message } };
  }
}

async function ingest(db: Db, dataset: Dataset, fetchFn: FetchFn, nowMs: number): Promise<number> {
  const source = SOURCES[dataset];
  const response = await fetchFn(source.url, {
    ...(source.query
      ? {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ query: source.query }),
        }
      : { headers: { accept: 'application/json' } }),
    signal: AbortSignal.timeout(source.timeoutMs),
  });
  if (!response.ok) throw new Error(`${new URL(source.url).host} answered ${response.status} for ${dataset}.`);
  const raw = source.subset(await response.json());
  const snapshot = await saveSnapshot(db, dataset, raw, nowMs);
  return snapshot.rows.length;
}

function datasetOf(payload: unknown): Dataset | null {
  if (typeof payload !== 'object' || payload === null || !('dataset' in payload)) return null;
  const { dataset } = payload;
  return RESEARCH_DATASETS.find((known) => known === dataset) ?? null;
}
