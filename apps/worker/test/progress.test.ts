import { receiverFromAddress } from '@ch/adapters/minswap/build';
import { describe, expect, it } from 'vitest';

import { PAIR } from '../src/trade/pair.ts';
import { readOrderProgress } from '../src/trade/progress.ts';

const ME =
  'addr_test1qqvf2f3dn3knel08pt65jhqtetyjumg8dg95y8veq6e8ccqv3srk53v3k8my76gg4sypd5rmxv3n5lxm4hzqfmw0rd8qdev9gm';
const KEY = receiverFromAddress(ME).paymentCredential.hash;
const SUNDAE = '2d066c461f37f3a41d2b2e57df0bff04cdf1ac799d06cb103f685ff2';
const ORDER = 'ab'.repeat(32);
const FILL = 'cd'.repeat(32);

const tusd = (quantity: number) => [
  { policy_id: PAIR.policyId, asset_name: PAIR.assetNameHex, quantity: String(quantity) },
];
/** The order's transaction as Koios lists it: the order first, then the wallet's change. */
const order = (spent: boolean, assets: unknown[] = []) => [
  { tx_index: 1, payment_cred: KEY, block_height: 10, is_spent: false, asset_list: [] },
  { tx_index: 0, payment_cred: SUNDAE, block_height: 10, is_spent: spent, asset_list: assets },
];
const settlement = (value: number, assets: unknown[], spender = SUNDAE) => ({
  tx_hash: FILL,
  inputs: [
    { tx_hash: 'ef'.repeat(32), tx_index: 3, payment_addr: { cred: spender } },
    { tx_hash: ORDER, tx_index: 0, payment_addr: { cred: SUNDAE } },
  ],
  outputs: [
    { payment_addr: { bech32: 'addr_test1someoneelse' }, value: '9000000', asset_list: tusd(1) },
    { payment_addr: { bech32: ME }, value: String(value), asset_list: assets },
  ],
});

function progress(chain: { utxos: unknown[]; since?: unknown[]; txs?: unknown[] }) {
  const answers: [string, unknown[]][] = [
    ['/utxo_info', chain.utxos],
    ['/address_txs', chain.since ?? []],
    ['/tx_info', chain.txs ?? []],
  ];
  return readOrderProgress(
    {
      fetchFn: async (url) => Response.json(answers.find(([path]) => url.includes(path))?.[1] ?? null),
      koiosToken: undefined,
    },
    { txHash: ORDER, address: ME, paymentKeyHash: KEY },
  );
}

const since = [
  { tx_hash: ORDER, block_height: 10 },
  { tx_hash: FILL, block_height: 11 },
];

describe('following an order', () => {
  it('goes from sent to placed to filled', async () => {
    expect(await progress({ utxos: [] })).toEqual({ stage: 'sent' });
    expect(await progress({ utxos: order(false) })).toEqual({ stage: 'placed' });
    const filled = await progress({ utxos: order(true), since, txs: [settlement(2_720_000, tusd(5_273_500))] });
    expect(filled).toEqual({ stage: 'filled', txHash: FILL, lovelace: 2_720_000n, token: 5_273_500n });
  });

  it('keeps waiting until the payout itself can be read', async () => {
    expect(await progress({ utxos: order(true), since: since.slice(0, 1) })).toEqual({ stage: 'placed' });
    const unrelated = { ...settlement(1, []), inputs: [] };
    expect(await progress({ utxos: order(true), since, txs: [unrelated] })).toEqual({ stage: 'placed' });
  });

  it('tells a sale from a refund by what came back', async () => {
    const sold = { utxos: order(true, tusd(3_000_000)), since, txs: [settlement(8_350_000, [])] };
    expect(await progress(sold)).toMatchObject({ stage: 'filled', lovelace: 8_350_000n, token: 0n });
    const unsold = { ...sold, txs: [settlement(2_700_000, tusd(3_000_000))] };
    expect(await progress(unsold)).toMatchObject({ stage: 'refunded', token: 3_000_000n });
    const unbought = { utxos: order(true), since, txs: [settlement(12_700_000, [])] };
    expect(await progress(unbought)).toMatchObject({ stage: 'refunded', lovelace: 12_700_000n });
  });

  it('knows a cancellation from a refund', async () => {
    const own = { utxos: order(true), since, txs: [settlement(13_800_000, [], KEY)] };
    expect(await progress(own)).toMatchObject({ stage: 'cancelled' });
  });
});
