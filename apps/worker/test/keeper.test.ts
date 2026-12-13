import { runInDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { loadSigningKey, type SigningKey } from '@ch/cardano/key';
import type { ArbRule } from '@ch/off-chain/keeper/plan';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { KeeperDb, type VaultRecord } from '../src/keeper/db.ts';
import { PAIR } from '../src/trade/pair.ts';

const OWNER_SEED = '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb';
const STRANGER_SEED = 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7';
const PKCS8 = '302e020100300506032b657004220420';
const TX = 'ab'.repeat(32);
const RULE = { text: 'arb over 1%', minGapPct: 1, tradeAda: 15, slippagePct: 1, minProfitAda: 0, cooldownSec: 60 };

const hex = (data: Uint8Array | ArrayBuffer) =>
  Array.from(new Uint8Array(data), (byte) => byte.toString(16).padStart(2, '0')).join('');
const bytes = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
const utf8 = (text: string) => hex(new TextEncoder().encode(text));
function bstr(body: string): string {
  const length = body.length / 2;
  if (length < 24) return `${(0x40 | length).toString(16)}${body}`;
  return length < 256
    ? `58${length.toString(16).padStart(2, '0')}${body}`
    : `59${length.toString(16).padStart(4, '0')}${body}`;
}

/** What a CIP-30 wallet's signData returns. */
async function signData(seed: string, message: string) {
  const key = await crypto.subtle.importKey('pkcs8', bytes(`${PKCS8}${seed}`), { name: 'Ed25519' }, true, ['sign']);
  const { x = '' } = (await crypto.subtle.exportKey('jwk', key)) as JsonWebKey;
  const publicKey = hex(Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0)));
  const [header, payload] = [bstr('a10127'), bstr(utf8(message))];
  const signature = await crypto.subtle.sign('Ed25519', key, bytes(`846a${utf8('Signature1')}${header}40${payload}`));
  return { signature: `84${header}a0${payload}${bstr(hex(signature))}`, key: `a401010327200621${bstr(publicKey)}` };
}

let owner: SigningKey;
let stranger: SigningKey;
let record: VaultRecord;
let koios: Record<string, unknown>;

const keeper = () => env.KEEPER.getByName('global');
const withDb = <T>(run: (db: KeeperDb) => T) =>
  runInDurableObject(keeper(), (_instance, state) => run(new KeeperDb(state.storage.sql)));
const api = (path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
  exports.default.fetch(`https://ch.test/api/keeper${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

async function signIn(seed: string, address: string): Promise<Response> {
  const challenge = await api(`/vaults/${address}/challenge`, { body: {} });
  const { message } = await challenge.json<{ message: string }>();
  return api(`/vaults/${address}/sign-in`, { body: { message, ...(await signData(seed, message)) } });
}

beforeAll(async () => {
  owner = await loadSigningKey(OWNER_SEED);
  stranger = await loadSigningKey(STRANGER_SEED);
  const seed = { txHash: TX, outputIndex: 0 };
  record = {
    owner: owner.keyHash,
    deployment: {
      settingsSeed: seed,
      walletSeed: seed,
      ownerKeyHash: owner.keyHash,
      agentKeyHash: 'aa'.repeat(28),
      rules: { allowed: [{ kind: 'key', hash: owner.keyHash }], dailyLimitLovelace: 100_000_000 },
    },
    place: { address: 'vault', scriptHash: 'bb'.repeat(28), inboxAddress: 'inbox', limitScriptHash: 'cc'.repeat(28) },
  };
});

beforeEach(async () => {
  koios = {};
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const found = Object.entries(koios).find(([path]) => url.href.includes(path));
    return found ? Response.json(found[1]) : new Response('unexpected', { status: 500 });
  });
  await runInDurableObject(keeper(), (_instance, state) => {
    for (const table of ['vaults', 'members', 'pending', 'rules', 'activity', 'challenges', 'sessions', 'agent_tx']) {
      state.storage.sql.exec(`delete from ${table}`);
    }
  });
});

afterEach(() => vi.restoreAllMocks());

describe('who may change a vault', () => {
  it('lets the owner sign in with their wallet and manage rules', async () => {
    await withDb((db) => db.addVault(record));
    const session = await signIn(OWNER_SEED, owner.address);
    expect(session.status).toBe(201);
    const { token } = await session.json<{ token: string }>();
    const added = await api(`/vaults/${owner.address}/rules`, { body: RULE, token });
    expect(added.status).toBe(201);
    const { id } = await added.json<ArbRule>();
    const path = `/vaults/${owner.address}/rules/${id}`;
    expect((await api(path, { method: 'PATCH', body: { enabled: false }, token })).status).toBe(200);
    const [rule] = await (await api(`/vaults/${owner.address}/rules`)).json<ArbRule[]>();
    expect(rule).toMatchObject({ enabled: false, minGapBps: 100, tradeLovelace: 15_000_000, cooldownMs: 60_000 });
    expect((await api(path, { method: 'DELETE', token })).status).toBe(200);
    expect(await (await api(`/vaults/${owner.address}/rules`)).json()).toEqual([]);
  });

  it('refuses everyone else', async () => {
    await withDb((db) => {
      db.addVault(record);
      db.addVault({ ...record, owner: stranger.keyHash });
    });
    expect((await signIn(STRANGER_SEED, owner.address)).status).toBe(401);
    const rules = `/vaults/${owner.address}/rules`;
    expect((await api(rules, { body: RULE })).status).toBe(401);
    // A real session, but for another vault.
    const { token } = await (await signIn(STRANGER_SEED, stranger.address)).json<{ token: string }>();
    expect((await api(rules, { body: RULE, token })).status).toBe(401);
    expect(await (await api(rules)).json()).toEqual([]);
  });

  it('takes a signed message once, and only one it handed out', async () => {
    await withDb((db) => db.addVault(record));
    const { message } = await (await api(`/vaults/${owner.address}/challenge`, { body: {} })).json<{
      message: string;
    }>();
    const signed = { message, ...(await signData(OWNER_SEED, message)) };
    const path = `/vaults/${owner.address}/sign-in`;
    expect((await api(path, { body: signed })).status).toBe(201);
    expect((await api(path, { body: signed })).status).toBe(401);
    const made = { message: 'let me in', ...(await signData(OWNER_SEED, 'let me in')) };
    expect((await api(path, { body: made })).status).toBe(401);
  });

  it('refuses rules outside the limits and says which number is wrong', async () => {
    await withDb((db) => db.addVault(record));
    const { token } = await (await signIn(OWNER_SEED, owner.address)).json<{ token: string }>();
    const response = await api(`/vaults/${owner.address}/rules`, { body: { ...RULE, tradeAda: 50_000 }, token });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('ADA per trade must be between 5 and 500');
  });
});

describe('following a vault through its transactions', () => {
  it('registers the vault only once its transaction is on chain', async () => {
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: null }];
    await withDb((db) => {
      db.built(TX, record.owner, { kind: 'vault', deployment: record.deployment, place: record.place }, Date.now());
    });
    expect(await (await api(`/vaults/${owner.address}`)).json()).toMatchObject({ vault: null });
    await withDb((db) => db.markSent(TX, Date.now()));
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: null }];
    expect(await (await api(`/vaults/${owner.address}`)).json()).toMatchObject({ vault: null });

    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: 1 }];
    koios['/address_utxos'] = [
      vaultUtxo({ ada: 100, token: 7.5, spent: 23 }),
      { address: 'inbox', value: '2000000', inline_datum: null, asset_list: [] },
    ];
    expect(await (await api(`/vaults/${owner.address}`)).json()).toEqual({
      vault: {
        address: 'vault',
        ada: 100,
        token: 7.5,
        tokenUnit: PAIR.unit,
        spentThisPeriodAda: 23,
        dailyLimitAda: 100,
        agentKeyHash: 'aa'.repeat(28),
      },
      inbox: { address: 'inbox', waiting: 1 },
    });
  });

  it('asks a wallet to wait for its member list, and lets it start over if that never lands', async () => {
    await withDb((db) => {
      db.built(TX, record.owner, { kind: 'members', seed: record.deployment.settingsSeed }, Date.now());
      db.markSent(TX, Date.now());
    });
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: null }];
    const waiting = await api('/tx/vault/create', { body: { owner: owner.address, dailyLimitAda: 100 } });
    expect(waiting.status).toBe(409);
    await withDb((db) => db.markSent(TX, Date.now() - 20 * 60_000));
    await api(`/vaults/${owner.address}`);
    expect(await withDb((db) => db.allSent().length)).toBe(0);
  });

  it('forgets a closed vault and its rules', async () => {
    await withDb((db) => {
      db.addVault(record);
      db.addRule(record.owner, rule({}), Date.now());
      db.built(TX, record.owner, { kind: 'close' }, Date.now());
      db.markSent(TX, Date.now());
    });
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: 3 }];
    expect(await (await api(`/vaults/${owner.address}`)).json()).toMatchObject({ vault: null });
    expect(await withDb((db) => db.rulesOf(record.owner).rules)).toEqual([]);
  });

  it('rides out a chain index that has not caught up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
    const status = async () => {
      later(10_000);
      const response = await api(`/vaults/${owner.address}`);
      return response.status === 200 ? (await response.json<{ vault: unknown }>()).vault : response.status;
    };
    const there = [vaultUtxo({ ada: 5, token: 0, spent: 0 })];
    await withDb((db) => {
      db.built(TX, record.owner, { kind: 'vault', deployment: record.deployment, place: record.place }, Date.now());
      db.markSent(TX, Date.now());
    });
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: 1 }];
    koios['/address_utxos'] = [];
    expect(await status()).toBeNull(); // Confirmed, but nowhere to be read yet: still being created.
    koios['/address_utxos'] = there;
    expect(await status()).toMatchObject({ ada: 5 });
    koios['/address_utxos'] = [];
    expect(await status()).toMatchObject({ ada: 5 }); // A server that is behind does not make it disappear.

    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: null }];
    await withDb((db) => {
      db.built(TX, record.owner, { kind: 'close' }, Date.now());
      db.markSent(TX, Date.now());
    });
    expect(await status()).toBeNull(); // Gone, and its owner asked for that.
    koios['/address_utxos'] = there;
    expect(await status()).toBeNull(); // Nor does a server that is behind bring it back.
    expect(await withDb((db) => db.vault(record.owner))).not.toBeNull(); // Kept until that is confirmed.
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: 1 }];
    expect(await status()).toBeNull();
    expect(await withDb((db) => db.vault(record.owner))).toBeNull();
    vi.useRealTimers();
  });

  it('says so when a vault cannot be found and nobody closed it', async () => {
    await withDb((db) => db.addVault({ ...record, owner: stranger.keyHash }));
    koios['/address_utxos'] = [];
    expect((await api(`/vaults/${stranger.address}`)).status).toBe(503);
  });
});

describe('picking up where the owner left off', () => {
  const given = (db: KeeperDb) =>
    db.built(TX, record.owner, { kind: 'members', seed: record.deployment.settingsSeed }, Date.now());
  const creating = async () =>
    (await (await api(`/vaults/${owner.address}`)).json<{ creating: string | null }>()).creating;

  it('finds a member list that landed although sending it seemed to fail', async () => {
    await withDb((db) => {
      given(db);
      db.markSent(TX, Date.now());
      db.markSent(TX, null); // The same transaction, sent again from another tab and refused as already spent.
    });
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: null }];
    expect(await creating()).toBeNull();
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: 1 }];
    expect(await creating()).toBe('vault');
    expect(await withDb((db) => db.members(record.owner))).toMatchObject({
      seed: record.deployment.settingsSeed,
      txHash: TX,
    });
  });

  it('does not forget that a transaction was sent when the same one is built again', async () => {
    await withDb((db) => {
      given(db);
      db.markSent(TX, Date.now());
      given(db);
    });
    expect(await withDb((db) => db.isSent(TX))).toBe(true);
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: null }];
    expect(await creating()).toBe('members-confirming');
  });
});

describe('the keeper', () => {
  it('does nothing when no vault needs it', async () => {
    await withDb((db) => db.addVault(record));
    expect(await keeper().tick()).toBe('idle');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('waits while its last transaction is still on its way', async () => {
    await withDb((db) => {
      db.addVault(record);
      db.addRule(record.owner, rule({}), Date.now());
      db.setAgentTx({ txHash: TX, sentMs: Date.now() });
    });
    koios['/tx_status'] = [{ tx_hash: TX, num_confirmations: null }];
    expect(await keeper().tick()).toBe('waiting');
  });

  it('never undoes what the owner changed while a trade was being built', async () => {
    const held = rule({ id: 'r1' });
    const after = await withDb((db) => {
      db.addVault(record);
      db.addRule(record.owner, held, 1);
      db.addRule(record.owner, rule({ id: 'r2' }), 2);
      db.setRuleEnabled(record.owner, 'r1', false);
      db.removeRule(record.owner, 'r2');
      const store = db.rulesOf(record.owner);
      store.upsertRule({ ...held, lastFiredAt: 5 });
      store.upsertRule({ ...held, id: 'r2', lastFiredAt: 5 });
      return store.rules;
    });
    expect(after).toEqual([{ ...held, enabled: false, lastFiredAt: 5 }]);
  });

  it('starts a new vault with no history of the one before', async () => {
    const left = await withDb((db) => {
      db.addVault(record);
      db.rulesOf(record.owner).log({ at: 1, kind: 'trade', message: 'Bought and sold' });
      db.removeVault(record.owner);
      db.addVault(record);
      return db.rulesOf(record.owner).activity();
    });
    expect(left).toEqual([]);
  });

  it('keeps the newest activity', async () => {
    const kept = await withDb((db) => {
      const store = db.rulesOf(record.owner);
      for (let at = 1; at <= 620; at += 1) store.log({ at, kind: 'check', message: 'Prices are too close to trade' });
      return store.activity(1_000).map((entry) => entry.at);
    });
    expect(kept[0]).toBe(620);
    expect(kept.length).toBeGreaterThanOrEqual(500);
    expect(kept.length).toBeLessThan(551);
  });
});

function rule(change: Partial<ArbRule>): ArbRule {
  return {
    id: crypto.randomUUID(),
    text: 'arb over 1%',
    enabled: true,
    minGapBps: 100,
    tradeLovelace: 15_000_000,
    slippageBps: 100,
    minProfitLovelace: 0,
    cooldownMs: 60_000,
    ...change,
  };
}

function vaultUtxo({ ada, token, spent }: { ada: number; token: number; spent: number }) {
  return {
    address: 'vault',
    value: String(ada * 1e6),
    inline_datum: {
      value: {
        fields: [
          {
            map: [
              {
                k: { bytes: 'cc'.repeat(28) },
                v: { fields: [{ int: Date.now() + 3_600_000 }, { int: spent * 1e6 }] },
              },
            ],
          },
          { map: [] },
        ],
      },
    },
    asset_list: [
      { policy_id: 'bb'.repeat(28), asset_name: '5641554c54', quantity: '1', decimals: 0 },
      { policy_id: PAIR.policyId, asset_name: PAIR.assetNameHex, quantity: String(token * 1e6), decimals: 0 },
    ],
  };
}
