import { beforeAll, describe, expect, it } from 'vitest';

import { loadSigningKey, type SigningKey } from '../src/key.ts';
import { isSignedBy } from '../src/message.ts';
import { addWalletWitnesses } from '../src/witness.ts';

const SEED = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
/** RFC 8032, test 1: the public key of that seed. */
const PUBLIC = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const PKCS8 = '302e020100300506032b657004220420';
const MESSAGE = 'Sign in to manage automations.';

const hex = (data: Uint8Array | ArrayBuffer) =>
  Array.from(new Uint8Array(data), (byte) => byte.toString(16).padStart(2, '0')).join('');
const bytes = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
const bstr = (body: string) => {
  const length = body.length / 2;
  const head = length < 24 ? (0x40 | length).toString(16) : `58${length.toString(16).padStart(2, '0')}`;
  return `${head}${body}`;
};
const COSE_KEY = `a401010327200621${bstr(PUBLIC)}`;

let agent: SigningKey;
/** What a wallet's signData returns for a message. */
async function signData(message: string, { tagged = false } = {}) {
  const key = await crypto.subtle.importKey('pkcs8', bytes(`${PKCS8}${SEED}`), { name: 'Ed25519' }, false, ['sign']);
  const header = bstr(`a20127676164647265737341${'60'}`);
  const payload = bstr(hex(new TextEncoder().encode(message)));
  const context = `6a${hex(new TextEncoder().encode('Signature1'))}`;
  const signature = hex(await crypto.subtle.sign('Ed25519', key, bytes(`84${context}${header}40${payload}`)));
  return {
    signature: `${tagged ? 'd2' : ''}84${header}a166686173686564f4${payload}${bstr(signature)}`,
    key: COSE_KEY,
  };
}

beforeAll(async () => {
  agent = await loadSigningKey(SEED);
});

describe('a wallet signing a message', () => {
  it('accepts the wallet that owns the address', async () => {
    expect(await isSignedBy(MESSAGE, await signData(MESSAGE), agent.keyHash)).toBe(true);
    expect(await isSignedBy(MESSAGE, await signData(MESSAGE, { tagged: true }), agent.keyHash)).toBe(true);
  });

  it('refuses another message, another wallet and a changed signature', async () => {
    const signed = await signData(MESSAGE);
    expect(await isSignedBy(`${MESSAGE} `, signed, agent.keyHash)).toBe(false);
    expect(await isSignedBy(MESSAGE, signed, 'ab'.repeat(28))).toBe(false);
    const last = signed.signature.endsWith('00') ? '01' : '00';
    expect(
      await isSignedBy(MESSAGE, { ...signed, signature: signed.signature.slice(0, -2) + last }, agent.keyHash),
    ).toBe(false);
  });

  it('refuses a key that did not sign, and junk', async () => {
    const signed = await signData(MESSAGE);
    expect(await isSignedBy(MESSAGE, { ...signed, key: COSE_KEY.replace('d75a', 'd85a') }, agent.keyHash)).toBe(false);
    for (const junk of ['', 'zz', '80', 'a0', '84', 'ff'.repeat(5_000)]) {
      expect(await isSignedBy(MESSAGE, { signature: junk, key: junk }, agent.keyHash)).toBe(false);
    }
  });
});

describe("the app's own key", () => {
  it('signs a transaction in the form a wallet would', async () => {
    expect(agent.address).toMatch(/^addr_test1v/);
    const signed = await addWalletWitnesses('84a0a0f5f6', await agent.witness('ab'.repeat(32)), 'ab'.repeat(32));
    expect(signed.startsWith(`84a0a10081825820${PUBLIC}5840`)).toBe(true);
  });
});
