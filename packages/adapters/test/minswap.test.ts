import { describe, expect, it } from 'vitest';
import { gapBps, minimumReceived, quoteExactIn, spotPrice } from '../src/amm.ts';
import { decodeOrderDatum, STEP_NAMES } from '../src/minswap/order.ts';
import { isAda, parsePoolUtxo } from '../src/minswap/pool.ts';
import { PlutusJsonSchema } from '../src/plutus-json.ts';
import orders from './fixtures/minswap-orders.json' with { type: 'json' };
import pools from './fixtures/minswap-pools.json' with { type: 'json' };

describe('Minswap V2 pools (real preprod UTxOs)', () => {
  it('reads reserves, assets and fees from the pool datum', () => {
    for (const utxo of pools) {
      const pool = parsePoolUtxo(utxo);
      expect(isAda(pool.assetA)).toBe(true);
      expect(pool.reserveA).toBeGreaterThan(0n);
      expect(pool.reserveB).toBeGreaterThan(0n);
      expect(pool.feeABps).toBeGreaterThan(0n);
      expect(pool.feeABps).toBeLessThan(1_000n);
    }
  });

  it('rejects a datum that is not a pool', () => {
    expect(() =>
      parsePoolUtxo({ tx_hash: 'a', tx_index: 0, inline_datum: { value: { constructor: 0, fields: [] } } }),
    ).toThrow();
    expect(() => parsePoolUtxo({ tx_hash: 'a', tx_index: 0, inline_datum: null })).toThrow();
  });
});

describe('Minswap V2 orders (real preprod UTxOs)', () => {
  it('decodes every order type found on preprod', () => {
    expect(orders.length).toBeGreaterThanOrEqual(5);
    for (const { stepConstructor, utxo } of orders) {
      const datum = PlutusJsonSchema.parse(utxo.inline_datum?.value);
      const order = decodeOrderDatum(datum);
      expect(order.step.type).toBe(stepConstructor);
      expect(order.step.name).toBe(STEP_NAMES[stepConstructor]);
      expect(order.successReceiver.paymentCredential.hash).toMatch(/^[0-9a-f]{56}$/);
      expect(order.refundReceiver.paymentCredential.hash).toMatch(/^[0-9a-f]{56}$/);
      expect(order.maxBatcherFee).toBeGreaterThan(0n);
    }
  });

  it('exposes the receivers a vault rule has to pin', () => {
    const swap = orders.find((entry) => entry.stepConstructor === 0);
    if (!swap) throw new Error('fixture has no swap order');
    const order = decodeOrderDatum(PlutusJsonSchema.parse(swap.utxo.inline_datum?.value));
    expect(order.canceller.method).toBe(0);
    expect(['key', 'script']).toContain(order.successReceiver.paymentCredential.kind);
  });
});

describe('constant-product quotes', () => {
  it('matches a hand-computed example', () => {
    // 1,000 in against 100,000 / 200,000 with a 0.30% fee: 997·200,000 / (100,000·1,000 + 997) ≈ 1,975.
    const quote = quoteExactIn(100_000n, 200_000n, 1_000n, 30n);
    expect(quote.amountOut).toBe((1_000n * 9_970n * 200_000n) / (100_000n * 10_000n + 1_000n * 9_970n));
    expect(quote.amountOut).toBeLessThan(quote.idealOut);
    expect(quote.priceImpactBps).toBeGreaterThan(0n);
  });

  it('never lets the pool product decrease', () => {
    for (const amountIn of [1n, 17n, 1_000n, 123_456n, 9_999_999n]) {
      const reserveIn = 5_000_000n;
      const reserveOut = 8_000_000n;
      const { amountOut } = quoteExactIn(reserveIn, reserveOut, amountIn, 30n);
      expect((reserveIn + amountIn) * (reserveOut - amountOut)).toBeGreaterThanOrEqual(reserveIn * reserveOut);
    }
  });

  it('rejects impossible inputs', () => {
    expect(() => quoteExactIn(0n, 10n, 1n, 30n)).toThrow(RangeError);
    expect(() => quoteExactIn(10n, 10n, 0n, 30n)).toThrow(RangeError);
    expect(() => quoteExactIn(10n, 10n, 1n, 10_000n)).toThrow(RangeError);
  });

  it('applies slippage and measures venue gaps', () => {
    expect(minimumReceived(10_000n, 100n)).toBe(9_900n);
    expect(gapBps(spotPrice(100n, 100n), spotPrice(101n, 100n))).toBe(100n);
    expect(gapBps(spotPrice(100n, 100n), spotPrice(99n, 100n))).toBe(-100n);
  });
});
