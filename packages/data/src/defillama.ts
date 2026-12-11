import { z } from 'zod';

import { finiteOrNull, type Snapshot, type SourceRef, safeUrl } from './source.ts';

export const DEFILLAMA_URLS = {
  protocols: 'https://api.llama.fi/protocols',
  chainTvl: 'https://api.llama.fi/v2/historicalChainTvl/Cardano',
  yields: 'https://yields.llama.fi/pools',
} as const;

const CHAIN = 'Cardano';

/** Days of chain TVL history kept when storing a subset. */
export const CHAIN_TVL_HISTORY_DAYS = 365;

const PROTOCOL_FIELDS = [
  'id',
  'slug',
  'name',
  'chains',
  'category',
  'tvl',
  'change_1d',
  'change_7d',
  'symbol',
  'url',
  'logo',
  'twitter',
  'description',
  'listedAt',
] as const;

const YIELD_FIELDS = [
  'chain',
  'pool',
  'project',
  'symbol',
  'tvlUsd',
  'apy',
  'apyBase',
  'apyReward',
  'apyMean30d',
  'stablecoin',
  'ilRisk',
  'exposure',
  'poolMeta',
  'rewardTokens',
  'outlier',
] as const;

/** Custodial venues report balances held on Cardano, not on-chain DeFi activity. */
const EXCLUDED_CATEGORIES = new Set(['CEX']);

export interface ProtocolRow {
  id: string;
  slug: string;
  name: string;
  category: string | null;
  /** TVL on Cardano alone, in USD. */
  cardanoTvlUsd: number | null;
  /** TVL across every chain the protocol runs on, in USD. */
  totalTvlUsd: number | null;
  change1dPct: number | null;
  change7dPct: number | null;
  chainCount: number;
  symbol: string | null;
  url: string | null;
  logoUrl: string | null;
  twitter: string | null;
  description: string | null;
  listedAt: string | null;
}

export interface ChainTvlPoint {
  date: string;
  tvlUsd: number;
}

export interface YieldRow {
  poolId: string;
  project: string;
  symbol: string;
  tvlUsd: number | null;
  /** Total APY in percent: base plus reward. */
  apyPct: number | null;
  apyBasePct: number | null;
  apyRewardPct: number | null;
  apyMean30dPct: number | null;
  stablecoin: boolean | null;
  ilRisk: string | null;
  exposure: string | null;
  poolMeta: string | null;
  rewardTokens: string[];
  /** DefiLlama marks APYs far outside a pool's history as outliers. */
  outlier: boolean;
}

// Numeric and link fields are read loosely (`finiteOrNull`, `safeUrl`): providers mix null, NaN, strings and
// missing keys for "unknown", and one odd value should not cost the whole row.
const loose = z.unknown().optional();

const ProtocolItem = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  slug: z.string().min(1),
  name: z.string().min(1),
  chains: z.array(z.string()),
  category: z.string().nullish(),
  tvl: loose,
  chainTvls: z.record(z.string(), z.unknown()).nullish(),
  change_1d: loose,
  change_7d: loose,
  symbol: z.string().nullish(),
  url: loose,
  logo: loose,
  twitter: z.string().nullish(),
  description: z.string().nullish(),
  listedAt: z.number().nullish(),
});

const ChainTvlItem = z.object({ date: z.number().int().positive(), tvl: z.number().nonnegative() });

const YieldItem = z.object({
  chain: z.string(),
  pool: z.string().min(1),
  project: z.string().min(1),
  symbol: z.string().min(1),
  tvlUsd: loose,
  apy: loose,
  apyBase: loose,
  apyReward: loose,
  apyMean30d: loose,
  stablecoin: z.boolean().nullish(),
  ilRisk: z.string().nullish(),
  exposure: z.string().nullish(),
  poolMeta: z.string().nullish(),
  rewardTokens: z.array(z.string()).nullish(),
  outlier: z.boolean().nullish(),
});

const YieldsEnvelope = z.object({ status: z.literal('success'), data: z.array(z.unknown()) });

export function parseProtocols(input: unknown, fetchedAt: Date): Snapshot<ProtocolRow> {
  const items = z.array(z.unknown()).parse(input);
  let dropped = 0;
  const rows: ProtocolRow[] = [];
  for (const item of items) {
    const parsed = ProtocolItem.safeParse(item);
    if (!parsed.success) {
      dropped += 1;
      continue;
    }
    const p = parsed.data;
    if (!p.chains.includes(CHAIN) || EXCLUDED_CATEGORIES.has(p.category ?? '')) continue;
    rows.push({
      id: p.id,
      slug: p.slug,
      name: p.name,
      category: p.category ?? null,
      cardanoTvlUsd: finiteOrNull(p.chainTvls?.[CHAIN]),
      totalTvlUsd: finiteOrNull(p.tvl),
      change1dPct: finiteOrNull(p.change_1d),
      change7dPct: finiteOrNull(p.change_7d),
      chainCount: p.chains.length,
      symbol: p.symbol && p.symbol !== '-' ? p.symbol : null,
      url: safeUrl(p.url),
      logoUrl: safeUrl(p.logo),
      twitter: p.twitter ?? null,
      description: p.description ?? null,
      listedAt: p.listedAt ? new Date(p.listedAt * 1000).toISOString() : null,
    });
  }
  rows.sort((a, b) => (b.cardanoTvlUsd ?? -1) - (a.cardanoTvlUsd ?? -1));
  return { source: source('protocols', DEFILLAMA_URLS.protocols, fetchedAt, null), rows, dropped };
}

export function parseChainTvl(input: unknown, fetchedAt: Date): Snapshot<ChainTvlPoint> {
  const items = z.array(z.unknown()).parse(input);
  let dropped = 0;
  const rows: ChainTvlPoint[] = [];
  for (const item of items) {
    const parsed = ChainTvlItem.safeParse(item);
    if (!parsed.success) {
      dropped += 1;
      continue;
    }
    rows.push({ date: new Date(parsed.data.date * 1000).toISOString(), tvlUsd: parsed.data.tvl });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  const asOf = rows.at(-1)?.date ?? null;
  return { source: source('chain_tvl', DEFILLAMA_URLS.chainTvl, fetchedAt, asOf), rows, dropped };
}

export function parseYields(input: unknown, fetchedAt: Date): Snapshot<YieldRow> {
  const envelope = YieldsEnvelope.parse(input);
  let dropped = 0;
  const rows: YieldRow[] = [];
  for (const item of envelope.data) {
    const parsed = YieldItem.safeParse(item);
    if (!parsed.success) {
      dropped += 1;
      continue;
    }
    const y = parsed.data;
    if (y.chain !== CHAIN) continue;
    rows.push({
      poolId: y.pool,
      project: y.project,
      symbol: y.symbol,
      tvlUsd: finiteOrNull(y.tvlUsd),
      apyPct: finiteOrNull(y.apy),
      apyBasePct: finiteOrNull(y.apyBase),
      apyRewardPct: finiteOrNull(y.apyReward),
      apyMean30dPct: finiteOrNull(y.apyMean30d),
      stablecoin: y.stablecoin ?? null,
      ilRisk: y.ilRisk ?? null,
      exposure: y.exposure ?? null,
      poolMeta: y.poolMeta ?? null,
      rewardTokens: y.rewardTokens ?? [],
      outlier: y.outlier ?? false,
    });
  }
  rows.sort((a, b) => (b.tvlUsd ?? -1) - (a.tvlUsd ?? -1));
  return { source: source('yields', DEFILLAMA_URLS.yields, fetchedAt, null), rows, dropped };
}

/**
 * The Cardano part of the raw protocols feed, keeping only the fields the parser reads. The result is still in
 * DefiLlama's shape and still unvalidated: it is small enough to store, and `parseProtocols` reads it like the feed.
 */
export function cardanoProtocolsSubset(input: unknown): unknown[] {
  if (!Array.isArray(input)) throw new Error('The protocols feed is not a list.');
  return input.filter(isRecord).flatMap((item) => {
    const chains = item.chains;
    if (!Array.isArray(chains) || !chains.includes(CHAIN)) return [];
    const chainTvls = isRecord(item.chainTvls) ? item.chainTvls : {};
    return [{ ...pick(item, PROTOCOL_FIELDS), chainTvls: { [CHAIN]: chainTvls[CHAIN] ?? null } }];
  });
}

/** The most recent chain TVL points, unvalidated. */
export function chainTvlSubset(input: unknown): unknown[] {
  if (!Array.isArray(input)) throw new Error('The chain TVL feed is not a list.');
  return input.slice(-CHAIN_TVL_HISTORY_DAYS);
}

/** The Cardano pools of the raw yields feed, keeping only the fields the parser reads; still unvalidated. */
export function cardanoYieldsSubset(input: unknown): { status: unknown; data: unknown[] } {
  if (!isRecord(input) || !Array.isArray(input.data)) throw new Error('The yields feed has no data list.');
  return {
    status: input.status,
    data: input.data.filter(isRecord).flatMap((item) => (item.chain === CHAIN ? [pick(item, YIELD_FIELDS)] : [])),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pick(item: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(fields.filter((field) => field in item).map((field) => [field, item[field]]));
}

function source(dataset: SourceRef['dataset'], url: string, fetchedAt: Date, asOf: string | null): SourceRef {
  return { provider: 'defillama', dataset, url, fetchedAt: fetchedAt.toISOString(), asOf };
}
