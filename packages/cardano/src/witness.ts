import {
  ARRAY,
  byteString,
  CborError,
  concat,
  copy,
  encodeHead,
  fromHex,
  items,
  MAP,
  mapEntries,
  readHead,
  type Span,
  slice,
  TAG,
  toHex,
} from './cbor.ts';

/**
 * Adds a wallet's signatures to a transaction built elsewhere. A CIP-30 wallet returns only a witness set, so it has
 * to be merged into the transaction before submission. The body is copied byte for byte, never decoded and
 * re-encoded, so the hash the wallet signed cannot change; every signature is checked against that hash first.
 */
export class WitnessError extends Error {
  override name = 'WitnessError';
}

const MAX_TX_BYTES = 16_384;
const MAX_WITNESS_BYTES = 8_192;

export async function addWalletWitnesses(txHex: string, witnessSetHex: string, txHash: string): Promise<string> {
  try {
    return await merge(txHex, witnessSetHex, txHash);
  } catch (error) {
    if (error instanceof CborError) throw new WitnessError(error.message, { cause: error });
    throw error;
  }
}

async function merge(txHex: string, witnessSetHex: string, txHash: string): Promise<string> {
  const tx = fromHex(txHex, MAX_TX_BYTES);
  const wallet = fromHex(witnessSetHex, MAX_WITNESS_BYTES);
  const [body, witnesses, ...rest] = items(tx, 0, ARRAY);
  if (!body || !witnesses || rest.length !== 2) throw new WitnessError('That is not a transaction.');

  const added = await verified(wallet, vkeys(wallet, mapEntries(wallet, 0)), txHash);
  if (added.length === 0) throw new WitnessError('The wallet returned no signature for this transaction.');

  const entries = mapEntries(tx, witnesses[0]);
  const existing = vkeys(tx, entries).map((span) => slice(tx, span));
  const merged = new Map([...existing, ...added].map((witness) => [toHex(witness), witness]));
  const others = entries.filter(([key]) => toHex(slice(tx, key)) !== '00');
  return toHex(
    concat([
      tx.subarray(0, body[0]),
      slice(tx, body),
      encodeHead(MAP, others.length + 1),
      Uint8Array.of(0),
      encodeHead(ARRAY, merged.size),
      ...merged.values(),
      ...others.flatMap(([key, value]) => [slice(tx, key), slice(tx, value)]),
      tx.subarray(witnesses[1]),
    ]),
  );
}

/** The witnesses whose Ed25519 signature is of this transaction. Any other signature is an error, not a skip. */
async function verified(bytes: Uint8Array, spans: Span[], txHash: string): Promise<Uint8Array[]> {
  const message = fromHex(txHash, 32);
  return Promise.all(
    spans.map(async (span) => {
      const [key, signature] = items(bytes, span[0], ARRAY).map((item) => byteString(bytes, item));
      if (key?.length !== 32 || signature?.length !== 64) throw new WitnessError('That is not a wallet signature.');
      const publicKey = await crypto.subtle.importKey('raw', copy(key), { name: 'Ed25519' }, false, ['verify']);
      if (!(await crypto.subtle.verify('Ed25519', publicKey, copy(signature), copy(message)))) {
        throw new WitnessError('The signature is not for this transaction.');
      }
      return slice(bytes, span);
    }),
  );
}

/** Key-witness spans: entry 0 of a witness set, an array that may be wrapped in the "set" tag. */
function vkeys(bytes: Uint8Array, entries: [Span, Span][]): Span[] {
  const entry = entries.find(([key]) => toHex(slice(bytes, key)) === '00');
  if (!entry) return [];
  const head = readHead(bytes, entry[1][0]);
  return items(bytes, head.major === TAG ? head.next : entry[1][0], ARRAY);
}
