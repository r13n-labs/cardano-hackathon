/**
 * The little CBOR this app needs to read what a wallet returns: spans into the original bytes, so nothing is ever
 * decoded and encoded again.
 */
export class CborError extends Error {
  override name = 'CborError';
}

export const BYTES = 2;
export const ARRAY = 4;
export const MAP = 5;
export const TAG = 6;

interface Head {
  major: number;
  /** Null for an indefinite-length item. */
  value: number | null;
  next: number;
}

export type Span = [start: number, end: number];

export function mapEntries(bytes: Uint8Array, at: number): [Span, Span][] {
  const flat = items(bytes, at, MAP);
  const entries: [Span, Span][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const [key, value] = [flat[i], flat[i + 1]];
    if (key && value) entries.push([key, value]);
  }
  return entries;
}

/** The spans of the items directly inside the array or map at `at` (a map's keys and values alternate). */
export function items(bytes: Uint8Array, at: number, major: number): Span[] {
  const head = readHead(bytes, at);
  if (head.major !== major) throw new CborError('Unexpected transaction encoding.');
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
  if (depth > 64) throw new CborError('The transaction is nested too deeply.');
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

export function readHead(bytes: Uint8Array, at: number): Head {
  const first = bytes[at];
  if (first === undefined) throw new CborError('The transaction ends early.');
  const major = first >> 5;
  const info = first & 31;
  if (info < 24) return { major, value: info, next: at + 1 };
  if (info === 31) return { major, value: null, next: at + 1 };
  const size = { 24: 1, 25: 2, 26: 4, 27: 8 }[info];
  if (size === undefined) throw new CborError('Unexpected transaction encoding.');
  within(bytes, at + 1 + size);
  let value = 0;
  for (let i = 1; i <= size; i += 1) value = value * 256 + (bytes[at + i] ?? 0);
  return { major, value, next: at + 1 + size };
}

export function byteString(bytes: Uint8Array, [start, end]: Span): Uint8Array {
  const head = readHead(bytes, start);
  if (head.major !== 2 || head.value === null) throw new CborError('Expected a byte string.');
  return bytes.subarray(head.next, end);
}

export function encodeHead(major: number, value: number): Uint8Array {
  if (value < 24) return Uint8Array.of((major << 5) | value);
  if (value < 256) return Uint8Array.of((major << 5) | 24, value);
  throw new CborError('Too many items.');
}

function within(bytes: Uint8Array, end: number): number {
  if (end > bytes.length) throw new CborError('The transaction ends early.');
  return end;
}

export function slice(bytes: Uint8Array, [start, end]: Span): Uint8Array {
  return bytes.subarray(start, end);
}

/** Web Crypto wants a view over a plain ArrayBuffer of its own. */
export function copy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function fromHex(hex: string, maxBytes: number): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex) || hex.length > maxBytes * 2) throw new CborError('Expected hex data.');
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
