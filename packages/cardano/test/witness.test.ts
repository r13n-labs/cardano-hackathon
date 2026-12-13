import { beforeAll, describe, expect, it } from 'vitest';

import { addWalletWitnesses, WitnessError } from '../src/witness.ts';

const HASH = 'ab'.repeat(32);
/** Four items: a body, a witness set, the validity flag and no auxiliary data. */
const BODY = 'a20080021a000186a0';
const UNSIGNED = `84${BODY}a0f5f6`;

let key: string;
let signature: string;

const hex = (data: ArrayBuffer) =>
  Array.from(new Uint8Array(data), (byte) => byte.toString(16).padStart(2, '0')).join('');
const witness = (pk = key, sig = signature) => `825820${pk}5840${sig}`;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  if (!('privateKey' in pair)) throw new Error('expected a key pair');
  key = hex(await crypto.subtle.exportKey('raw', pair.publicKey));
  const message = Uint8Array.from(HASH.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
  signature = hex(await crypto.subtle.sign('Ed25519', pair.privateKey, message));
});

describe('merging a wallet signature', () => {
  it('adds it and leaves the body untouched', async () => {
    const signed = await addWalletWitnesses(UNSIGNED, `a10081${witness()}`, HASH);
    expect(signed).toBe(`84${BODY}a10081${witness()}f5f6`);
  });

  it('reads the tagged set encoding some wallets return', async () => {
    const signed = await addWalletWitnesses(UNSIGNED, `a100d9010281${witness()}`, HASH);
    expect(signed).toBe(`84${BODY}a10081${witness()}f5f6`);
  });

  it('keeps the scripts and redeemers a cancel carries', async () => {
    const redeemers = '05a182000082d87a80821903e81903e8';
    const signed = await addWalletWitnesses(`84${BODY}a1${redeemers}f5f6`, `a10081${witness()}`, HASH);
    expect(signed).toBe(`84${BODY}a20081${witness()}${redeemers}f5f6`);
  });

  it('does not add the same signature twice', async () => {
    const once = await addWalletWitnesses(UNSIGNED, `a10081${witness()}`, HASH);
    expect(await addWalletWitnesses(once, `a10081${witness()}`, HASH)).toBe(once);
  });

  it('ignores anything else a wallet puts in its witness set', async () => {
    const signed = await addWalletWitnesses(UNSIGNED, `a20081${witness()}0380`, HASH);
    expect(signed).toBe(`84${BODY}a10081${witness()}f5f6`);
  });

  it('refuses a signature of another transaction', async () => {
    await expect(addWalletWitnesses(UNSIGNED, `a10081${witness()}`, 'cd'.repeat(32))).rejects.toThrow(WitnessError);
  });

  it('refuses an empty answer and malformed input', async () => {
    await expect(addWalletWitnesses(UNSIGNED, 'a0', HASH)).rejects.toThrow(WitnessError);
    await expect(addWalletWitnesses('84a0', `a10081${witness()}`, HASH)).rejects.toThrow(WitnessError);
    await expect(addWalletWitnesses('not hex', 'a0', HASH)).rejects.toThrow(WitnessError);
    await expect(addWalletWitnesses(UNSIGNED, 'a1009fff', HASH)).rejects.toThrow(WitnessError);
    await expect(addWalletWitnesses(UNSIGNED, 'a100', HASH)).rejects.toThrow(WitnessError);
  });
});
