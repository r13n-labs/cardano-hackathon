import { receiverFromAddress } from '@ch/adapters/minswap/build';
import { describe, expect, it } from 'vitest';

import { readTradeHistory } from '../src/trade/history.ts';
import { PAIR } from '../src/trade/pair.ts';

const ME =
  'addr_test1qqvf2f3dn3knel08pt65jhqtetyjumg8dg95y8veq6e8ccqv3srk53v3k8my76gg4sypd5rmxv3n5lxm4hzqfmw0rd8qdev9gm';
const KEY = receiverFromAddress(ME).paymentCredential.hash;
const MINSWAP = 'da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a';
const SUNDAE = '2d066c461f37f3a41d2b2e57df0bff04cdf1ac799d06cb103f685ff2';

const tusd = (quantity: number) => ({
  policy_id: PAIR.policyId,
  asset_name: PAIR.assetNameHex,
  quantity: String(quantity),
});
const other = { policy_id: 'ee'.repeat(28), asset_name: '00', quantity: '5' };
const id = (letter: string) => letter.repeat(64);
const out = (tx_index: number, to: string, ada: number, assets: unknown[] = []) => ({
  tx_index,
  payment_addr: to === ME ? { bech32: ME, cred: KEY } : { bech32: 'addr_test1script', cred: to },
  value: String(ada * 1e6),
  asset_list: assets,
});
const place = (hash: string, at: number, order: ReturnType<typeof out>) => ({
  tx_hash: id(hash),
  tx_timestamp: at,
  inputs: [{ tx_hash: id('0'), tx_index: 0, payment_addr: { cred: KEY } }],
  outputs: [order, out(1, ME, 100)],
});
const settle = (hash: string, order: string, payout: ReturnType<typeof out>, by = 'batcher') => ({
  tx_hash: id(hash),
  tx_timestamp: 99,
  inputs: [
    { tx_hash: id(order), tx_index: 0, payment_addr: { cred: MINSWAP } },
    { tx_hash: id('9'), tx_index: 0, payment_addr: { cred: by } },
  ],
  outputs: [payout],
});

const read = (txs: { tx_hash: string }[]) =>
  readTradeHistory(
    {
      fetchFn: async (url) =>
        Response.json(url.includes('/address_txs') ? txs.map(({ tx_hash }) => ({ tx_hash, block_height: 1 })) : txs),
      koiosToken: undefined,
    },
    { address: ME, paymentKeyHash: KEY },
  );

describe('trade history', () => {
  it('pairs each order with what came of it, newest first', async () => {
    const trades = await read([
      place('a', 1, out(0, SUNDAE, 14)),
      settle('1', 'a', out(2, ME, 2.72, [tusd(5_273_500)])),
      place('b', 2, out(0, MINSWAP, 4, [tusd(3_000_000)])),
      settle('2', 'b', out(0, ME, 8.4)),
      place('c', 3, out(0, MINSWAP, 14)),
      settle('3', 'c', out(0, ME, 12.7)),
      place('d', 4, out(0, MINSWAP, 14)),
      settle('4', 'd', out(0, ME, 13.6), KEY),
      place('e', 5, out(0, SUNDAE, 24)),
    ]);
    expect(trades.map(({ side, venue, status, offered }) => [side, venue, status, offered])).toEqual([
      ['buy', 'sundae', 'open', 20_000_000n],
      ['buy', 'minswap', 'cancelled', 10_000_000n],
      ['buy', 'minswap', 'refunded', 10_000_000n],
      ['sell', 'minswap', 'filled', 3_000_000n],
      ['buy', 'sundae', 'filled', 10_000_000n],
    ]);
    expect(trades[4]).toMatchObject({ token: 5_273_500n, lovelace: 2_720_000n, settledTx: id('1') });
    expect(trades[3]).toMatchObject({ token: 0n, lovelace: 8_400_000n });
  });

  it('leaves out orders in other pairs and orders someone else placed', async () => {
    const stranger = { ...place('c', 3, out(0, MINSWAP, 14)), inputs: [] };
    const trades = await read([
      place('a', 1, out(0, MINSWAP, 4, [other])),
      place('b', 2, out(0, MINSWAP, 14)),
      settle('2', 'b', out(0, ME, 2, [other])),
      stranger,
    ]);
    expect(trades).toEqual([]);
  });

  it('is empty for a wallet that has never been used', async () => {
    expect(await read([])).toEqual([]);
  });
});
