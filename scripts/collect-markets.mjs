#!/usr/bin/env node
// Saves a dated snapshot of mainnet ADA candles and Liqwid's lending markets to research/data/cardano-markets.json.
// Like collect-research.mjs: the Worker serves it, marked with its capture time, until its own ingestion has run.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ADA_CANDLES_URL, adaCandlesSubset } from '../packages/data/src/candles.ts';
import { LIQWID_QUERY, LIQWID_URL, lendingSubset } from '../packages/data/src/liqwid.ts';

const OUT = join(import.meta.dirname, '..', 'research', 'data', 'cardano-markets.json');

async function getJson(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return response.json();
}

const snapshot = {
  fetchedAt: new Date().toISOString(),
  adaCandles: adaCandlesSubset(await getJson(ADA_CANDLES_URL)),
  lending: lendingSubset(
    await getJson(LIQWID_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: LIQWID_QUERY }),
    }),
  ),
};
writeFileSync(OUT, `${JSON.stringify(snapshot, null, 1)}\n`);
console.log(
  `Saved ${snapshot.adaCandles.data.attributes.ohlcv_list.length} candles and ` +
    `${snapshot.lending.data.liqwid.data.markets.results.length} lending markets to ${OUT}`,
);
