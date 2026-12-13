import { describe, expect, it } from 'vitest';

import { encodeSwapExactIn } from '../src/minswap/build.ts';
import { decodeOrderDatum } from '../src/minswap/order.ts';
import { type PlutusJson, PlutusJsonSchema } from '../src/plutus-json.ts';
import { encodeSundaeSwap, sundaeOrderAddress, sundaeOrderValue } from '../src/sundae/build.ts';
import { parseSundaePools } from '../src/sundae/pool.ts';
import { adaPerToken, quoteVenue, type VenuePool } from '../src/venue.ts';
import real from './fixtures/sundae-order.json' with { type: 'json' };

const STAKE = '958bfbd8800601282f8b502ec1179e94de691e117e3acf52eb2a7f43';

/** Integers come as numbers from Koios and as strings from the encoder. */
function withTextInts(data: PlutusJson): PlutusJson {
  if ('int' in data) return { int: String(data.int) };
  if ('list' in data) return { list: data.list.map(withTextInts) };
  if ('fields' in data) return { constructor: data.constructor, fields: data.fields.map(withTextInts) };
  return data;
}

describe('SundaeSwap V4 orders', () => {
  it('re-encodes a real wallet swap from preprod exactly', () => {
    const datum = encodeSundaeSwap({
      owner: STAKE,
      destination: {
        paymentCredential: { kind: 'key', hash: '017525fb2909f67a140dfcf99f95a503ae446fcbfe25c7c2cb80bb4c' },
        stakeCredential: { kind: 'key', hash: STAKE },
      },
      offer: { unit: 'd8906ca5c7ba124a0407a32dab37b2c82b13b3dcd9111e42940dcea45553444378', quantity: 299_999_999_999n },
      minimumReceived: {
        unit: '0684f582b8abeb4236b20688744eca788a61cd9881422a7113637f6b55534472',
        quantity: 299_700_000_000n,
      },
      serviceBudgetLovelace: 3_000_000n,
    });
    expect(datum).toEqual(withTextInts(PlutusJsonSchema.parse(real.datum)));
    expect(sundaeOrderAddress(STAKE)).toBe(real.address);
  });

  it('holds the offer, the service budget and the deposit', () => {
    expect(sundaeOrderValue({ unit: 'lovelace', quantity: 10_000_000n })).toEqual([
      { unit: 'lovelace', quantity: 14_000_000n },
    ]);
    expect(sundaeOrderValue({ unit: 'ab', quantity: 5n })).toEqual([
      { unit: 'lovelace', quantity: 4_000_000n },
      { unit: 'ab', quantity: 5n },
    ]);
  });
});

describe('Sundae pools', () => {
  const pool = (over: object) => ({
    id: 'p',
    version: 'V4',
    finalFee: [5, 1000],
    prices: ['53', '100'],
    modules: [{ kind: 'invariant', identifier: 'constant_sum' }],
    current: { quantityA: { quantity: '10801740844' }, quantityB: { quantity: '4216358156' } },
    ...over,
  });
  const answer = (...byPair: object[]) => ({ data: { pools: { byPair } } });

  it('reads the fixed price of a constant-sum pool, not its reserve ratio', () => {
    const parsed = parseSundaePools(answer(pool({})));
    if (!parsed) throw new Error('expected a pool');
    expect(adaPerToken(parsed)).toBeCloseTo(1.8868, 4);
    expect(parsed.feeBps).toBe(50n);
  });

  it('ignores older versions and malformed pools', () => {
    expect(parseSundaePools(answer(pool({ version: 'V3' }), { id: 'x' }))).toBeNull();
    expect(() => parseSundaePools({ errors: [] })).toThrow();
  });
});

describe('quotes across venues', () => {
  const fixed: VenuePool = {
    venue: 'sundae',
    reserveAda: 1_000_000_000n,
    reserveToken: 100_000_000n,
    feeBps: 50n,
    fixedTokenPerAda: { numerator: 53n, denominator: 100n },
  };

  it('prices a constant-sum pool at its fixed price after the fee', () => {
    expect(quoteVenue(fixed, 'buy', 100_000_000n).amountOut).toBe(52_735_000n);
    expect(quoteVenue(fixed, 'sell', 53_000_000n).amountOut).toBe(99_500_000n);
  });

  it('refuses a trade the pool cannot fill', () => {
    expect(() => quoteVenue(fixed, 'buy', 500_000_000n)).toThrow(RangeError);
  });
});

describe('reading a Minswap order back', () => {
  it('returns the terms of a limit order', () => {
    const me = { paymentCredential: { kind: 'key' as const, hash: 'ab'.repeat(28) }, stakeCredential: null };
    const datum = encodeSwapExactIn({
      owner: 'ab'.repeat(28),
      successReceiver: me,
      refundReceiver: me,
      lpAsset: { policyId: 'cd'.repeat(28), assetNameHex: '00' },
      direction: 'b_to_a',
      amountIn: 7_000_000n,
      minimumReceived: 15_000_000n,
      onUnmet: 'pending',
    });
    expect(decodeOrderDatum(datum).swap).toEqual({
      direction: 'b_to_a',
      amountIn: 7_000_000n,
      minimumReceived: 15_000_000n,
      onUnmet: 'pending',
    });
  });
});
