import { describe, expect, it } from 'vitest';
import { gapBps, minimumReceived, quoteExactIn, spotPrice } from '../src/amm.ts';
import {
  encodeSwapExactIn,
  orderAddress,
  orderValue,
  receiverFromAddress,
  type SwapExactInParams,
} from '../src/minswap/build.ts';
import { decodeOrderDatum, STEP_NAMES } from '../src/minswap/order.ts';
import { isAda, MINSWAP_V2_PREPROD, parsePoolUtxo } from '../src/minswap/pool.ts';
import { type PlutusJson, PlutusJsonSchema } from '../src/plutus-json.ts';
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

  it('rejects a pool without the Minswap marker token', () => {
    const [utxo] = pools;
    if (!utxo) throw new Error('fixture has no pool');
    const unmarked = { ...utxo, asset_list: utxo.asset_list.filter((asset) => asset.asset_name !== '4d5350') };
    expect(() => parsePoolUtxo(unmarked)).toThrow(/marker/);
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

describe('Minswap V2 order builder', () => {
  const swaps = orders.filter((entry) => entry.stepConstructor === 0);

  // Re-encode every real swap order found on preprod and require the identical datum: the strongest check
  // that the batchers will accept what we build.
  it('encodes swap orders exactly like the ones batchers already fill', () => {
    expect(swaps.length).toBeGreaterThan(0);
    for (const { utxo } of swaps) {
      const original = PlutusJsonSchema.parse(utxo.inline_datum?.value);
      const decoded = decodeSwapForTest(original);
      expect(normalize(encodeSwapExactIn(decoded))).toEqual(normalize(original));
    }
  });

  it('puts the order at the script with the sender stake key and funds it for fee and deposit', () => {
    const stake = '83ec96719dc0591034b78e472d6f477446261fec4bc517fa4d047f02';
    const address = orderAddress(stake, 'preprod');
    expect(address.startsWith('addr_test1z')).toBe(true);
    const receiver = receiverFromAddress(address);
    expect(receiver.paymentCredential).toEqual({ kind: 'script', hash: MINSWAP_V2_PREPROD.orderScriptHash });
    expect(receiver.stakeCredential).toEqual({ kind: 'key', hash: stake });
    expect(orderValue({ unit: 'lovelace', quantity: 10_000_000n })).toEqual([
      { unit: 'lovelace', quantity: 14_000_000n },
    ]);
    expect(orderValue({ unit: 'abc', quantity: 5n })).toEqual([
      { unit: 'lovelace', quantity: 4_000_000n },
      { unit: 'abc', quantity: 5n },
    ]);
  });

  it('refuses malformed inputs', () => {
    expect(() => orderAddress('zz', 'preprod')).toThrow();
    expect(() => orderAddress(null, 'mainnet')).toThrow();
    expect(() => receiverFromAddress('stake_test1uqevw2xnsc0pvn9t9r9c7qryfqfeerchgrlm3ea2nefr9hqp8n5xl')).toThrow();
  });
});

function normalize(data: PlutusJson): unknown {
  if ('int' in data) return { int: BigInt(data.int).toString() };
  if ('list' in data) return { list: data.list.map(normalize) };
  if ('fields' in data) return { constructor: data.constructor, fields: data.fields.map(normalize) };
  return data;
}

/** Rebuilds the builder's input from a decoded real order, so the encoder is checked against the original bytes. */
function decodeSwapForTest(datum: PlutusJson): SwapExactInParams {
  const order = decodeOrderDatum(datum);
  const fields = (datum as { fields: PlutusJson[] }).fields;
  const step = (fields[6] as { fields: PlutusJson[] }).fields;
  const direction = (step[0] as { constructor: number }).constructor === 1 ? 'a_to_b' : 'b_to_a';
  const amount = ((step[1] as { fields: PlutusJson[] }).fields[0] as { int: number | string }).int;
  const minimum = (step[2] as { int: number | string }).int;
  const killable = (step[3] as { constructor: number }).constructor;
  const expiry = fields[8] as { constructor: number; fields: PlutusJson[] };
  const expiryList = expiry.constructor === 0 ? (expiry.fields[0] as { list: { int: number | string }[] }).list : null;
  return {
    owner: order.canceller.hash,
    successReceiver: order.successReceiver,
    refundReceiver: order.refundReceiver,
    lpAsset: order.lpAsset,
    direction,
    amountIn: BigInt(amount),
    minimumReceived: BigInt(minimum),
    onUnmet: killable === 1 ? 'kill' : 'pending',
    maxBatcherFee: order.maxBatcherFee,
    ...(expiryList?.[0] && expiryList[1]
      ? { expiry: { atMs: BigInt(expiryList[0].int), cancellationTipLovelace: BigInt(expiryList[1].int) } }
      : {}),
  };
}
