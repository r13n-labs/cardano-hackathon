import { bech32Encode } from '@ch/domain/address';
import { blake2b } from '@noble/hashes/blake2.js';

import { copy, fromHex, toHex } from './cbor.ts';

/** How Cardano names a key on chain: the 28-byte BLAKE2b hash of its public half. */
export function keyHash(publicKey: Uint8Array): string {
  return toHex(blake2b(publicKey, { dkLen: 28 }));
}

/** A key held by this app rather than by a user's wallet. Testnets only. */
export interface SigningKey {
  keyHash: string;
  /** The testnet address it spends from, with no stake part. */
  address: string;
  /** A witness set holding this key's signature of a transaction, in the form a wallet returns. */
  witness(txHash: string): Promise<string>;
}

/** PKCS#8 wrapping of a 32-byte Ed25519 seed, the only private form Web Crypto imports. */
const PKCS8_ED25519 = '302e020100300506032b657004220420';

export async function loadSigningKey(seedHex: string): Promise<SigningKey> {
  const pkcs8 = copy(fromHex(`${PKCS8_ED25519}${seedHex}`, 48));
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', key);
  if (!('x' in jwk) || typeof jwk.x !== 'string') throw new Error('The signing key has no public half.');
  const publicKey = Uint8Array.from(atob(jwk.x.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
  const hash = keyHash(publicKey);
  return {
    keyHash: hash,
    // Header 0x60: a key payment credential alone, on a testnet.
    address: bech32Encode('addr_test', fromHex(`60${hash}`, 29)),
    async witness(txHash) {
      const signature = await crypto.subtle.sign('Ed25519', key, copy(fromHex(txHash, 32)));
      return `a10081825820${toHex(publicKey)}5840${toHex(new Uint8Array(signature))}`;
    },
  };
}
