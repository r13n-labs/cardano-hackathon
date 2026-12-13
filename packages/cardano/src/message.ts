import { blake2b } from '@noble/hashes/blake2.js';

import {
  ARRAY,
  BYTES,
  byteString,
  CborError,
  concat,
  copy,
  encodeHead,
  fromHex,
  items,
  mapEntries,
  readHead,
  type Span,
  slice,
  TAG,
  toHex,
} from './cbor.ts';
import { keyHash } from './key.ts';

/** What a CIP-30 wallet's `signData` returns: a COSE_Sign1 signature and the COSE_Key that made it, both CBOR hex. */
export interface SignedMessage {
  signature: string;
  key: string;
}

const MAX_BYTES = 4_096;
const text = new TextEncoder();

/**
 * Whether `signed` is this exact message, signed by the key with this hash (CIP-8). The wallet wraps the message
 * before signing, so a transaction can never be passed off as one, or the other way round.
 */
export async function isSignedBy(message: string, signed: SignedMessage, paymentKeyHash: string): Promise<boolean> {
  try {
    const bytes = fromHex(signed.signature, MAX_BYTES);
    const outer = readHead(bytes, 0);
    const [protectedHeader, , payload, signature, ...rest] = items(bytes, outer.major === TAG ? outer.next : 0, ARRAY);
    if (!protectedHeader || !payload || !signature || rest.length > 0) return false;

    const publicKey = publicKeyOf(fromHex(signed.key, MAX_BYTES));
    if (publicKey?.length !== 32 || keyHash(publicKey) !== paymentKeyHash) return false;

    const body = byteString(bytes, payload);
    const expected = text.encode(message);
    // A hardware wallet signs the message's hash, because the whole of it does not fit on the device.
    const same = [expected, blake2b(expected, { dkLen: 28 })].some((candidate) => toHex(candidate) === toHex(body));
    if (!same) return false;

    const context = text.encode('Signature1');
    const toBeSigned = concat([
      encodeHead(ARRAY, 4),
      encodeHead(3, context.length),
      context,
      slice(bytes, protectedHeader),
      encodeHead(BYTES, 0),
      slice(bytes, payload),
    ]);
    const key = await crypto.subtle.importKey('raw', copy(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, copy(byteString(bytes, signature)), copy(toBeSigned));
  } catch (error) {
    if (error instanceof CborError) return false;
    throw error;
  }
}

/** Entry -2 of a COSE_Key: the public key itself. */
function publicKeyOf(bytes: Uint8Array): Uint8Array | null {
  const entry = mapEntries(bytes, 0).find(([key]: [Span, Span]) => toHex(slice(bytes, key)) === '21');
  return entry ? byteString(bytes, entry[1]) : null;
}
