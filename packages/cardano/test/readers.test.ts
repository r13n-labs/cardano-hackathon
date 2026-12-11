import { describe, expect, it } from 'vitest';

import { createBlockfrostReader } from '../src/blockfrost.ts';
import { ChainReadError, type FetchFn } from '../src/chain.ts';
import { createKoiosReader } from '../src/koios.ts';

const ADDRESS = 'addr_test1wqquh2r9luk3tyv5ttkx2vtgjywtrm67d35340n3yy7qpdsctquc6';
const STAKE = 'stake_test1updrffaedl0yp270fr3y5rrr90wrh99sa3wvktul6k53ftsg93skg';
const POLICY = '01cba865ff2d1591945aec653168911cb1ef5e6c691abe71213c00b6';

const KOIOS_TIP = [{ abs_slot: 141319966, block_height: 5517050, block_time: 1797003166, epoch_no: 330 }];

function fakeFetch(routes: Record<string, unknown | (() => Response)>): FetchFn & { calls: string[] } {
  const calls: string[] = [];
  const fn = async (input: string) => {
    calls.push(input);
    const path = new URL(input).pathname.replace(/^\/api\/v1/, '');
    const route = routes[path];
    if (route === undefined) return new Response('not found', { status: 404 });
    if (typeof route === 'function') return (route as () => Response)();
    return Response.json(route);
  };
  return Object.assign(fn, { calls });
}

describe('Koios reader', () => {
  it('reads a payment address with its native assets', async () => {
    const fetch = fakeFetch({
      '/tip': KOIOS_TIP,
      '/address_info': [{ address: ADDRESS, balance: '4000000', stake_address: null }],
      '/address_assets': [
        { policy_id: POLICY, asset_name: '4144', fingerprint: 'asset1wu33', decimals: 0, quantity: '1' },
      ],
    });
    const reader = createKoiosReader({ network: 'preprod', fetch });
    const holdings = await reader.holdings({ kind: 'address', value: ADDRESS });
    expect(holdings).toMatchObject({
      network: 'preprod',
      lovelace: '4000000',
      rewardsLovelace: null,
      tip: { slot: 141319966, blockHeight: 5517050 },
      source: { provider: 'koios' },
    });
    expect(holdings.assets).toEqual([
      expect.objectContaining({ unit: `${POLICY}4144`, name: 'AD', decimals: 0, quantity: '1' }),
    ]);
    expect(fetch.calls[0]).toMatch(/^https:\/\/preprod\.koios\.rest\/api\/v1\//);
  });

  it('reads a whole account through its stake address', async () => {
    const fetch = fakeFetch({
      '/tip': KOIOS_TIP,
      '/account_info': [
        { stake_address: STAKE, total_balance: '20000000', rewards_available: '15', delegated_pool: null },
      ],
      '/account_assets': [],
    });
    const holdings = await createKoiosReader({ network: 'preprod', fetch }).holdings({ kind: 'stake', value: STAKE });
    expect(holdings).toMatchObject({ lovelace: '20000000', rewardsLovelace: '15', assets: [] });
  });

  it('treats an unused address as empty', async () => {
    const fetch = fakeFetch({ '/tip': KOIOS_TIP, '/address_info': [], '/address_assets': [] });
    const holdings = await createKoiosReader({ network: 'preprod', fetch }).holdings({
      kind: 'address',
      value: ADDRESS,
    });
    expect(holdings.lovelace).toBe('0');
  });

  it('rejects malformed quantities instead of guessing', async () => {
    const fetch = fakeFetch({
      '/tip': KOIOS_TIP,
      '/address_info': [{ address: ADDRESS, balance: '4e6' }],
      '/address_assets': [],
    });
    await expect(
      createKoiosReader({ network: 'preprod', fetch }).holdings({ kind: 'address', value: ADDRESS }),
    ).rejects.toBeInstanceOf(ChainReadError);
  });

  it('retries transient failures a bounded number of times', async () => {
    let attempts = 0;
    const fetch = fakeFetch({
      '/tip': () => {
        attempts += 1;
        return attempts < 2 ? new Response('busy', { status: 429 }) : Response.json(KOIOS_TIP);
      },
    });
    await expect(createKoiosReader({ network: 'preprod', fetch, retries: 2 }).tip()).resolves.toMatchObject({
      blockHeight: 5517050,
    });
    const failing = fakeFetch({ '/tip': () => new Response('down', { status: 503 }) });
    await expect(createKoiosReader({ network: 'preprod', fetch: failing, retries: 1 }).tip()).rejects.toMatchObject({
      transient: true,
      status: 503,
    });
    expect(failing.calls).toHaveLength(2);
  });

  it('has no endpoint for the local devnet', () => {
    expect(() => createKoiosReader({ network: 'devnet' })).toThrow(ChainReadError);
  });
});

describe('Blockfrost-compatible reader', () => {
  it('reads an address from a local devnet indexer', async () => {
    const fetch = fakeFetch({
      '/blocks/latest': { slot: 1838, height: 44, time: 1797000000 },
      [`/addresses/${ADDRESS}`]: {
        amount: [
          { unit: 'lovelace', quantity: '10000000000' },
          { unit: `${POLICY}4144`, quantity: '3' },
        ],
      },
    });
    const reader = createBlockfrostReader({ network: 'devnet', baseUrl: 'http://localhost:8080/api/v1/', fetch });
    const holdings = await reader.holdings({ kind: 'address', value: ADDRESS });
    expect(holdings).toMatchObject({ lovelace: '10000000000', tip: { blockHeight: 44 } });
    expect(holdings.assets).toEqual([expect.objectContaining({ name: 'AD', quantity: '3', decimals: null })]);
  });

  it('treats an unknown address as empty and refuses stake reads', async () => {
    const fetch = fakeFetch({ '/blocks/latest': { slot: 1, height: 1, time: 1797000000 } });
    const reader = createBlockfrostReader({ network: 'devnet', baseUrl: 'http://localhost:8080/api/v1', fetch });
    await expect(reader.holdings({ kind: 'address', value: ADDRESS })).resolves.toMatchObject({ lovelace: '0' });
    await expect(reader.holdings({ kind: 'stake', value: STAKE })).rejects.toBeInstanceOf(ChainReadError);
  });
});
