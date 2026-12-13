import { exports } from 'cloudflare:workers';
import { encodeSwapExactIn, receiverFromAddress } from '@ch/adapters/minswap/build';
import type { PlutusJson } from '@ch/adapters/plutus-json';
import { describe, expect, it } from 'vitest';

import pools from '../../../packages/adapters/test/fixtures/minswap-pools.json' with { type: 'json' };
import { type FetchFn, readOpenOrders, readPools } from '../src/trade/chain.ts';
import { PAIR } from '../src/trade/pair.ts';
import { limitMinimum } from '../src/trade/routes.ts';

const ORIGIN = 'https://ch.test';
const ME =
  'addr_test1qqvf2f3dn3knel08pt65jhqtetyjumg8dg95y8veq6e8ccqv3srk53v3k8my76gg4sypd5rmxv3n5lxm4hzqfmw0rd8qdev9gm';
const MAINNET = 'addr1qyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyfzyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3qd5sgwv';

async function post(path: string, body: unknown): Promise<{ status: number; message: string }> {
  const response = await exports.default.fetch(`${ORIGIN}/api/trade${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = (await response.json()) as { error?: { message: string } };
  return { status: response.status, message: answer.error?.message ?? '' };
}

const swap = { kind: 'market', address: ME, venue: 'minswap', side: 'buy', amount: '10', slippagePct: 1 };

describe('trade requests are refused before anything is read or built', () => {
  it.each([
    ['a mainnet wallet', { ...swap, address: MAINNET }, /preprod/],
    [
      'a script address',
      { ...swap, address: `addr_test1wrdf2f2x8pq3wwk3yv936ksmt59rz94mm66yzge8zj9pk7s0kjph3` },
      /normal/,
    ],
    ['a trade below the minimum', { ...swap, amount: '1' }, /smallest/],
    ['too much precision', { ...swap, amount: '10.1234567' }, /6 decimal/],
    ['words for an amount', { ...swap, amount: 'ten' }, /plain number/],
    ['a negative amount', { ...swap, amount: '-10' }, /plain number/],
    ['slippage over 20%', { ...swap, slippagePct: 50 }, /Check/],
    ['a limit order on Sundae', { ...swap, kind: 'limit', venue: 'sundae', limitPrice: '1.8' }, /Check/],
    ['unknown fields', { ...swap, payout: ME }, /Check/],
  ])('%s', async (_name, body, message) => {
    const answer = await post('/swap', body);
    expect(answer.status).toBe(400);
    expect(answer.message).toMatch(message);
  });

  // This one loads Mesh, which the test runner compiles on first use.
  it('rejects a malformed order reference and an unsigned submission', { timeout: 60_000 }, async () => {
    expect((await post('/cancel', { address: ME, order: 'nope' })).status).toBe(400);
    expect((await post('/submit', { tx: '84a0a0f5f6', witnessSet: 'a0' })).status).toBe(400);
    expect((await post('/submit', { tx: 'zz', witnessSet: 'a0' })).status).toBe(400);
  });
});

describe('limit prices', () => {
  it('never accepts a worse price than asked', () => {
    // 10 ADA at 3 ADA per token is 3.333334 tokens, rounded up.
    expect(limitMinimum('buy', 10_000_000n, 3_000_000n)).toBe(3_333_334n);
    expect(limitMinimum('sell', 3_333_333n, 1_900_001n)).toBe(6_333_337n);
    expect(() => limitMinimum('buy', 10n, 0n)).toThrow(/above zero/);
  });
});

/** A real preprod pool, renamed to trade the app's token. */
function tusdPool() {
  const pool = structuredClone(pools[0]);
  if (!pool?.inline_datum) throw new Error('fixture has no pool');
  const fields = pool.inline_datum.value.fields as unknown[];
  fields[2] = { constructor: 0, fields: [{ bytes: PAIR.policyId }, { bytes: PAIR.assetNameHex }] };
  return pool;
}

const SUNDAE = {
  data: {
    pools: {
      byPair: [
        {
          id: 'p',
          version: 'V4',
          finalFee: [5, 1000],
          prices: ['53', '100'],
          modules: [{ kind: 'invariant', identifier: 'constant_sum' }],
          current: { quantityA: { quantity: '10801740844' }, quantityB: { quantity: '4216358156' } },
        },
      ],
    },
  },
};

describe('reading the market', () => {
  it('reads both venues and ignores UTxOs that only pretend to be a pool', async () => {
    const fake = { ...tusdPool(), asset_list: [] };
    const fetchFn: FetchFn = async (url) => Response.json(url.includes('sundae') ? SUNDAE : [fake, tusdPool()]);
    const { minswap, sundae } = await readPools({ fetchFn, koiosToken: undefined });
    expect(minswap?.reserveAda).toBeGreaterThan(0n);
    expect(minswap?.lpAsset).toBeDefined();
    expect(sundae?.fixedTokenPerAda).toEqual({ numerator: 53n, denominator: 100n });
  });

  it('still shows one exchange when the other is down', async () => {
    const fetchFn: FetchFn = async (url) =>
      url.includes('sundae') ? new Response('down', { status: 502 }) : Response.json([tusdPool()]);
    const market = await readPools({ fetchFn, koiosToken: undefined });
    expect(market.minswap).not.toBeNull();
    expect(market.sundae).toBeNull();
  });
});

describe('open orders', () => {
  it("lists the wallet's own orders and nobody else's", async () => {
    const me = receiverFromAddress(ME);
    const { minswap } = await readPools({
      fetchFn: async (url) => Response.json(url.includes('sundae') ? SUNDAE : [tusdPool()]),
      koiosToken: undefined,
    });
    if (!minswap?.lpAsset) throw new Error('expected a pool');
    const { lpAsset } = minswap;
    const order = (owner: string): PlutusJson =>
      encodeSwapExactIn({
        owner,
        successReceiver: me,
        refundReceiver: me,
        lpAsset,
        direction: 'a_to_b',
        amountIn: 18_000_000n,
        minimumReceived: 10_000_000n,
        onUnmet: 'pending',
      });
    const row = (value: PlutusJson, index: number) => ({
      tx_hash: 'ab'.repeat(32),
      tx_index: index,
      block_time: 1_797_000_000,
      inline_datum: { value },
    });
    const rows = [row(order(me.paymentCredential.hash), 0), row(order('ff'.repeat(28)), 1), row({ bytes: '' }, 2)];
    const orders = await readOpenOrders(
      {
        fetchFn: async (url) => Response.json(url.includes('address_utxos') ? rows : [tusdPool()]),
        koiosToken: undefined,
      },
      { paymentKeyHash: me.paymentCredential.hash, stakeKeyHash: me.stakeCredential?.hash ?? null },
    );
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ id: `${'ab'.repeat(32)}#0`, side: 'buy', kind: 'limit', amountIn: 18_000_000n });
  });
});
