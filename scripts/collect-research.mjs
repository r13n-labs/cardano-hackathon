#!/usr/bin/env node
// Saves a dated, Cardano-only subset of DefiLlama's public data to research/data/cardano-defillama.json.
// The Worker serves it, marked with its capture time, whenever a live fetch fails. Rows keep DefiLlama's
// own field names so the same parsers read the live feed and this file.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'research', 'data', 'cardano-defillama.json');
const CHAIN = 'Cardano';
const HISTORY_DAYS = 365;

const PROTOCOL_FIELDS = [
  'id',
  'slug',
  'name',
  'chains',
  'category',
  'tvl',
  'chainTvls',
  'change_1d',
  'change_7d',
  'symbol',
  'url',
  'logo',
  'twitter',
  'description',
  'listedAt',
];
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
];

// The yields feed is about 10 MB and sometimes stalls, so each request gets a long timeout and one retry.
async function getJson(url, attempts = 2) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(240_000) });
      if (!response.ok) throw new Error(`${url} returned ${response.status}`);
      return await response.json();
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.warn(`Retrying ${url} after: ${error}`);
    }
  }
}

function pick(item, fields) {
  return Object.fromEntries(fields.filter((field) => field in item).map((field) => [field, item[field]]));
}

const fetchedAt = new Date().toISOString();
const protocols = await getJson('https://api.llama.fi/protocols');
const chainTvl = await getJson(`https://api.llama.fi/v2/historicalChainTvl/${CHAIN}`);
const yields = await getJson('https://yields.llama.fi/pools');

const snapshot = {
  fetchedAt,
  protocols: protocols
    .filter((p) => Array.isArray(p.chains) && p.chains.includes(CHAIN))
    .map((p) => ({ ...pick(p, PROTOCOL_FIELDS), chainTvls: { [CHAIN]: p.chainTvls?.[CHAIN] ?? null } })),
  chainTvl: chainTvl.slice(-HISTORY_DAYS),
  yields: {
    status: yields.status,
    data: yields.data.filter((p) => p.chain === CHAIN).map((p) => pick(p, YIELD_FIELDS)),
  },
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(snapshot, null, 1)}\n`);
console.log(
  `Saved ${snapshot.protocols.length} protocols, ${snapshot.chainTvl.length} TVL points and ` +
    `${snapshot.yields.data.length} yield pools to ${OUT}`,
);
