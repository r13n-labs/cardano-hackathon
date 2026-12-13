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
const ARRAY = 4;
const MAP = 5;
const TAG = 6;

interface Head {
  major: number;
  /** Null for an indefinite-length item. */
  value: number | null;
  next: number;
}

type Span = [start: number, end: number];

export async function addWalletWitnesses(txHex: string, witnessSetHex: string, txHash: string): Promise<string> {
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

function mapEntries(bytes: Uint8Array, at: number): [Span, Span][] {
  const flat = items(bytes, at, MAP);
  const entries: [Span, Span][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const [key, value] = [flat[i], flat[i + 1]];
    if (key && value) entries.push([key, value]);
  }
  return entries;
}

/** The spans of the items directly inside the array or map at `at` (a map's keys and values alternate). */
function items(bytes: Uint8Array, at: number, major: number): Span[] {
  const head = readHead(bytes, at);
  if (head.major !== major) throw new WitnessError('Unexpected transaction encoding.');
  const count = head.value === null ? Number.POSITIVE_INFINITY : head.value * (major === MAP ? 2 : 1);
  const spans: Span[] = [];
  let next = head.next;
  while (spans.length < count && !(head.value === null && bytes[next] === 0xff)) {
    const end = skip(bytes, next);
    spans.push([next, end]);
    next = end;
  }
  return spans;
}

/** The offset just past the item at `at`. */
function skip(bytes: Uint8Array, at: number, depth = 0): number {
  if (depth > 64) throw new WitnessError('The transaction is nested too deeply.');
  const head = readHead(bytes, at);
  if (head.major === 0 || head.major === 1 || (head.major === 7 && head.value !== null)) return head.next;
  if (head.major === TAG) return skip(bytes, head.next, depth + 1);
  if ((head.major === 2 || head.major === 3) && head.value !== null) return within(bytes, head.next + head.value);
  let next = head.next;
  if (head.value === null) {
    while (bytes[next] !== 0xff) next = skip(bytes, next, depth + 1);
    return within(bytes, next + 1);
  }
  for (let left = head.value * (head.major === MAP ? 2 : 1); left > 0; left -= 1) next = skip(bytes, next, depth + 1);
  return next;
}

function readHead(bytes: Uint8Array, at: number): Head {
  const first = bytes[at];
  if (first === undefined) throw new WitnessError('The transaction ends early.');
  const major = first >> 5;
  const info = first & 31;
  if (info < 24) return { major, value: info, next: at + 1 };
  if (info === 31) return { major, value: null, next: at + 1 };
  const size = { 24: 1, 25: 2, 26: 4, 27: 8 }[info];
  if (size === undefined) throw new WitnessError('Unexpected transaction encoding.');
  within(bytes, at + 1 + size);
  let value = 0;
  for (let i = 1; i <= size; i += 1) value = value * 256 + (bytes[at + i] ?? 0);
  return { major, value, next: at + 1 + size };
}

function byteString(bytes: Uint8Array, [start, end]: Span): Uint8Array {
  const head = readHead(bytes, start);
  if (head.major !== 2 || head.value === null) throw new WitnessError('That is not a wallet signature.');
  return bytes.subarray(head.next, end);
}

function encodeHead(major: number, value: number): Uint8Array {
  if (value < 24) return Uint8Array.of((major << 5) | value);
  if (value < 256) return Uint8Array.of((major << 5) | 24, value);
  throw new WitnessError('Too many signatures.');
}

function within(bytes: Uint8Array, end: number): number {
  if (end > bytes.length) throw new WitnessError('The transaction ends early.');
  return end;
}

function slice(bytes: Uint8Array, [start, end]: Span): Uint8Array {
  return bytes.subarray(start, end);
}

/** Web Crypto wants a view over a plain ArrayBuffer of its own. */
function copy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function fromHex(hex: string, maxBytes: number): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex) || hex.length > maxBytes * 2) throw new WitnessError('Expected hex data.');
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
