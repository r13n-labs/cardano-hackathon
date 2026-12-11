import { describe, expect, it } from 'vitest';

import snapshot from '../../../research/data/cardano-defillama.json' with { type: 'json' };
import {
  CHAIN_TVL_HISTORY_DAYS,
  cardanoProtocolsSubset,
  cardanoYieldsSubset,
  chainTvlSubset,
  parseChainTvl,
  parseProtocols,
  parseYields,
} from '../src/defillama.ts';

const FETCHED_AT = new Date('2026-12-11T00:00:00Z');

describe('parseProtocols', () => {
  it('keeps Cardano DeFi protocols, ranked by Cardano TVL', () => {
    const { rows, source } = parseProtocols(snapshot.protocols, FETCHED_AT);
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.some((row) => row.category === 'CEX')).toBe(false);
    expect(rows.map((row) => row.name)).toEqual(expect.arrayContaining([expect.stringMatching(/Minswap/)]));
    const tvls = rows.map((row) => row.cardanoTvlUsd ?? -1);
    expect(tvls).toEqual([...tvls].sort((a, b) => b - a));
    expect(source).toMatchObject({ provider: 'defillama', dataset: 'protocols', fetchedAt: FETCHED_AT.toISOString() });
  });

  it('drops malformed rows, keeps unknown values as null and refuses unsafe links', () => {
    const { rows, dropped } = parseProtocols(
      [
        { id: 1, slug: 'good', name: 'Good', chains: ['Cardano'], tvl: null, url: 'javascript:alert(1)' },
        { id: 2, name: 'No slug', chains: ['Cardano'] },
        { id: 3, slug: 'elsewhere', name: 'Elsewhere', chains: ['Ethereum'] },
      ],
      FETCHED_AT,
    );
    expect(dropped).toBe(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ slug: 'good', cardanoTvlUsd: null, totalTvlUsd: null, url: null, category: null });
  });

  it('rejects a payload that is not a list', () => {
    expect(() => parseProtocols({ error: 'down' }, FETCHED_AT)).toThrow();
  });
});

describe('parseChainTvl', () => {
  it('orders points by date and reports the latest as as-of', () => {
    const { rows, source } = parseChainTvl(snapshot.chainTvl, FETCHED_AT);
    expect(rows.length).toBeGreaterThan(30);
    expect(rows.map((row) => row.date)).toEqual([...rows.map((row) => row.date)].sort());
    expect(source.asOf).toBe(rows.at(-1)?.date);
  });
});

describe('subsets', () => {
  it('keeps only Cardano entries and only the fields the parsers read', () => {
    const protocols = cardanoProtocolsSubset([
      { slug: 'a', chains: ['Cardano', 'Ethereum'], chainTvls: { Cardano: 5, Ethereum: 9 }, tokenBreakdowns: {} },
      { slug: 'b', chains: ['Ethereum'] },
      'not an object',
    ]);
    expect(protocols).toEqual([{ slug: 'a', chains: ['Cardano', 'Ethereum'], chainTvls: { Cardano: 5 } }]);
    const yields = cardanoYieldsSubset({
      status: 'success',
      data: [
        { chain: 'Cardano', pool: 'p', predictions: {} },
        { chain: 'Solana', pool: 'q' },
      ],
    });
    expect(yields).toEqual({ status: 'success', data: [{ chain: 'Cardano', pool: 'p' }] });
    expect(chainTvlSubset(Array.from({ length: 500 }, (_, index) => index))).toHaveLength(CHAIN_TVL_HISTORY_DAYS);
  });

  it('rejects feeds of the wrong shape', () => {
    expect(() => cardanoProtocolsSubset({})).toThrow();
    expect(() => cardanoYieldsSubset([])).toThrow();
    expect(() => chainTvlSubset(null)).toThrow();
  });
});

describe('parseYields', () => {
  it('keeps Cardano pools and preserves missing APY parts as null', () => {
    const { rows } = parseYields(snapshot.yields, FETCHED_AT);
    expect(rows.length).toBeGreaterThan(5);
    const parsed = parseYields(
      {
        status: 'success',
        data: [
          { chain: 'Cardano', pool: 'p1', project: 'x', symbol: 'ADA', tvlUsd: 10, apy: 5, apyBase: null },
          { chain: 'Solana', pool: 'p2', project: 'y', symbol: 'SOL', tvlUsd: 10, apy: 5 },
        ],
      },
      FETCHED_AT,
    );
    expect(parsed.rows).toEqual([expect.objectContaining({ poolId: 'p1', apyPct: 5, apyBasePct: null })]);
  });

  it('rejects an error envelope', () => {
    expect(() => parseYields({ status: 'error', data: [] }, FETCHED_AT)).toThrow();
  });
});
