#!/usr/bin/env node
// Saves a dated, Cardano-only subset of DefiLlama's public data to research/data/cardano-defillama.json.
// The Worker serves it, marked with its capture time, until its own ingestion has stored a live snapshot.
// It uses the same subset helpers as the Worker, so the same parsers read both. Node 26 runs the TypeScript
// source directly.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  cardanoProtocolsSubset,
  cardanoYieldsSubset,
  chainTvlSubset,
  DEFILLAMA_URLS,
} from '../packages/data/src/defillama.ts';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'research', 'data', 'cardano-defillama.json');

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

const fetchedAt = new Date().toISOString();
const snapshot = {
  fetchedAt,
  protocols: cardanoProtocolsSubset(await getJson(DEFILLAMA_URLS.protocols)),
  chainTvl: chainTvlSubset(await getJson(DEFILLAMA_URLS.chainTvl)),
  yields: cardanoYieldsSubset(await getJson(DEFILLAMA_URLS.yields)),
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(snapshot, null, 1)}\n`);
console.log(
  `Saved ${snapshot.protocols.length} protocols, ${snapshot.chainTvl.length} TVL points and ` +
    `${snapshot.yields.data.length} yield pools to ${OUT}`,
);
