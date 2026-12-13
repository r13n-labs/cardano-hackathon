import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseProtocols } from '@ch/data/defillama';

import { matchingProtocols, parseResearchSearch, trackedTvl } from '../src/lib/research.ts';

const { rows } = parseProtocols(
  [
    { name: 'Liqwid', symbol: 'LQ', category: 'Lending', tvl: 15, change_1d: -2 },
    { name: 'Minswap DEX', symbol: 'MIN', category: 'Dexs', tvl: 30, change_1d: 1 },
    { name: 'Unknown', category: 'Dexs' },
    { name: 'Inactive', tvl: 0, change_1d: 0 },
  ].map(({ tvl, ...protocol }, id) => ({
    ...protocol,
    id,
    slug: protocol.name.toLowerCase().replaceAll(' ', '-'),
    chains: ['Cardano'],
    chainTvls: { Cardano: tvl },
  })),
  new Date(0),
);

test('sorts missing TVL and changes last in both directions without mutating the source', () => {
  assert.deepEqual(
    matchingProtocols(rows, { asc: true }).map((row) => row.cardanoTvlUsd),
    [0, 15, 30, null],
  );
  assert.deepEqual(
    matchingProtocols(rows, {}).map((row) => row.cardanoTvlUsd),
    [30, 15, 0, null],
  );
  for (const asc of [true, false]) {
    const changes = matchingProtocols(rows, { sort: 'change1dPct', asc }).map((row) => row.change1dPct);
    assert.deepEqual(changes, asc ? [-2, 0, 1, null] : [1, 0, -2, null]);
  }
  assert.equal(rows[0]?.name, 'Minswap DEX');
});

test('combines category with symbol, name and slug search, including the uncategorized bucket', () => {
  for (const q of [' lq ', 'LIQWID']) {
    assert.equal(matchingProtocols(rows, { q, category: 'Lending' })[0]?.name, 'Liqwid');
    assert.equal(matchingProtocols(rows, { q, category: 'Dexs' }).length, 0);
  }
  assert.equal(matchingProtocols(rows, { q: 'minswap-dex' })[0]?.symbol, 'MIN');
  assert.equal(matchingProtocols(rows, { category: 'Uncategorized' })[0]?.name, 'Inactive');
});

test('keeps valid list state on detail links and drops malformed URL parameters', () => {
  const state = { q: 'LQ', category: 'Lending', sort: 'change7dPct', asc: true };
  assert.deepEqual(parseResearchSearch(state), state);
  assert.deepEqual(parseResearchSearch({ q: [], category: null, sort: 'missing', asc: 1 }), {});
});

test('category and protocol shares use the full tracked TVL, even with missing values', () => {
  assert.equal(trackedTvl(rows), 45);
  const categories = ['Lending', 'Dexs', 'Uncategorized'].map((category) => ({
    cardanoTvlUsd: trackedTvl(matchingProtocols(rows, { category })),
  }));
  assert.equal(trackedTvl(categories), trackedTvl(rows));
});
