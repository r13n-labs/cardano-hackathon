import { describe, expect, it } from 'vitest';

import snapshot from '../../../research/data/cardano-markets.json' with { type: 'json' };
import { adaCandlesSubset, parseAdaCandles } from '../src/candles.ts';
import { lendingSubset, parseLending } from '../src/liqwid.ts';

const NOW = new Date('2026-12-13T10:00:00Z');

describe('ADA candles (saved Kraken answer)', () => {
  it('returns rising, well-formed candles', () => {
    const { rows, dropped, source } = parseAdaCandles(snapshot.adaCandles, NOW);
    expect(rows.length).toBeGreaterThan(100);
    expect(dropped).toBe(0);
    for (const [index, row] of rows.entries()) {
      expect(row.time).toBeGreaterThan(rows[index - 1]?.time ?? 0);
      expect(row.high).toBeGreaterThanOrEqual(Math.max(row.open, row.close));
      expect(row.low).toBeLessThanOrEqual(Math.min(row.open, row.close));
    }
    expect(source.provider).toBe('kraken');
  });

  it('drops malformed candles and rejects an answer that is not candles', () => {
    const list = [[1, '1', '1', '1', '1', 'x', 'x', 0], [2, '1', '1', 'x', '1'], [3, '-1', '1', '1', '1'], null];
    const parsed = parseAdaCandles({ error: [], result: { ADAUSD: list } }, NOW);
    expect([parsed.rows.length, parsed.dropped]).toEqual([1, 3]);
    expect(() => adaCandlesSubset({ error: ['EAPI:Rate limit exceeded'], result: {} })).toThrow();
  });
});

describe('Liqwid markets (saved answer)', () => {
  const { rows } = parseLending(snapshot.lending, NOW);

  it('reads rates as percentages and sizes in dollars', () => {
    const ada = rows.find((row) => row.id === 'Ada');
    if (!ada) throw new Error('expected the ADA market');
    expect(ada.supplyApyPct).toBeGreaterThan(0.1);
    expect(ada.supplyApyPct).toBeLessThan(100);
    expect(ada.borrowApyPct).toBeGreaterThan(ada.supplyApyPct ?? 0);
    expect(ada.suppliedUsd).toBeGreaterThan(100_000);
  });

  it('lists markets being wound down last, however high their rate', () => {
    const firstDelisting = rows.findIndex((row) => row.delisting);
    expect(firstDelisting).toBeGreaterThan(0);
    expect(rows.slice(firstDelisting).every((row) => row.delisting)).toBe(true);
  });

  it('rejects an error answer', () => {
    expect(() => lendingSubset({ errors: [{ message: 'no' }], data: null })).toThrow();
  });
});
