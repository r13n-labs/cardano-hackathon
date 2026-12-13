import { describe, expect, it } from 'vitest';

import type { FetchFn } from '../src/trade/chain.ts';
import { DEMO_VAULT, readDemoVault, vaultEvent } from '../src/vault/demo.ts';
import { spentThisPeriod } from '../src/vault/state.ts';

const spentToday = (value: unknown, nowMs: number) => spentThisPeriod(value, DEMO_VAULT.limitScriptHash, nowMs);

const MINSWAP = 'da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a';
const SUNDAE = '2d066c461f37f3a41d2b2e57df0bff04cdf1ac799d06cb103f685ff2';
const AGENT = '8a66ec3dea92d2a35988a8885e1ffb848e5a6bacecdd784280b50c23';
const PERIOD_END = 1_797_206_400_000;

const put = (cred: string, ada: number) => ({ payment_addr: { cred }, value: String(Math.round(ada * 1e6)) });
const tx = (inputs: ReturnType<typeof put>[], outputs: ReturnType<typeof put>[]) =>
  vaultEvent({ tx_hash: 'ab'.repeat(32), tx_timestamp: 1_797_122_615, inputs, outputs });

/** The vault's real datum shape: rule scripts mapped to their state. */
const datum: unknown = {
  constructor: 0,
  fields: [
    {
      map: [
        { k: { bytes: '083fbedeedea416b4f3a552d17b49a798cbf50f10299b7316b939e8d' }, v: { int: 0 } },
        {
          k: { bytes: DEMO_VAULT.limitScriptHash },
          v: { constructor: 0, fields: [{ int: PERIOD_END }, { int: 299_000_000 }] },
        },
      ],
    },
    { map: [] },
  ],
};

describe('what a vault transaction did', () => {
  const vault = DEMO_VAULT.scriptHash;

  it('recognises trades, collections, deposits and creation', () => {
    expect(
      tx([put(vault, 861.66), put(AGENT, 50)], [put(MINSWAP, 4), put(SUNDAE, 19), put(vault, 838.66)]),
    ).toMatchObject({
      kind: 'trade',
      exchanges: ['Minswap', 'SundaeSwap'],
      adaChange: '-23',
    });
    expect(tx([put(vault, 841), put(DEMO_VAULT.inboxHash, 17)], [put(vault, 858)])).toMatchObject({
      kind: 'collect',
      adaChange: '+17',
    });
    expect(tx([put(vault, 5), put('owner', 1_002)], [put(vault, 1_005)])).toMatchObject({ kind: 'deposit' });
    expect(tx([put('owner', 20)], [put(vault, 5)])).toMatchObject({ kind: 'create' });
  });
});

describe("the limit script's state", () => {
  it('counts spending only until its period ends', () => {
    expect(spentToday(datum, PERIOD_END - 1)).toBe(299_000_000n);
    expect(spentToday(datum, PERIOD_END)).toBe(0n);
  });

  it('refuses a datum it cannot read instead of showing zero', () => {
    expect(() => spentToday({ fields: [] }, 0)).toThrow();
    expect(() => spentToday(undefined, 0)).toThrow();
  });
});

describe('reading the demo vault', () => {
  const utxo = (policy: string) => ({
    address: DEMO_VAULT.address,
    value: '858458405',
    inline_datum: { value: datum },
    asset_list: [
      { policy_id: policy, asset_name: '5641554c54', quantity: '1', decimals: 0 },
      { policy_id: '11'.repeat(28), asset_name: '0014df10745553444d', quantity: '30858390', decimals: 0 },
    ],
  });
  const answers =
    (vaultPolicy: string): FetchFn =>
    async (url) =>
      Response.json(url.includes('address_utxos') ? [{ value: '1' }, utxo(vaultPolicy)] : []);

  it('reports balances and today’s spending', async () => {
    const vault = await readDemoVault(
      { fetchFn: answers(DEMO_VAULT.scriptHash), koiosToken: undefined },
      PERIOD_END - 1,
    );
    expect(vault).toMatchObject({
      ada: '858.458405',
      tokens: [{ name: 'tUSDM', amount: '30.85839' }],
      spentTodayAda: '299',
      dailyLimitAda: '500',
    });
  });

  it('is not fooled by a UTxO without the vault token', async () => {
    const deps = { fetchFn: answers('22'.repeat(28)), koiosToken: undefined };
    await expect(readDemoVault(deps, PERIOD_END)).rejects.toThrow(/could not be read/);
  });
});
