// Bech32 (BIP-173) as Cardano uses it for Shelley addresses, which are longer than BIP-173's 90-character limit.

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const MAX_LENGTH = 1023;

export interface Bech32 {
  hrp: string;
  bytes: Uint8Array;
}

export function bech32Encode(hrp: string, bytes: Uint8Array): string {
  const words = convertBits([...bytes], 8, 5, true);
  if (!words) throw new Error('Cannot convert bytes to bech32 words.');
  const checksum = createChecksum(hrp, words);
  return `${hrp}1${[...words, ...checksum].map((word) => CHARSET[word]).join('')}`;
}

/** Decodes and verifies the checksum. Returns null for anything that is not valid bech32. */
export function bech32Decode(text: string): Bech32 | null {
  if (text.length > MAX_LENGTH || text !== text.toLowerCase()) return null;
  const separator = text.lastIndexOf('1');
  if (separator < 1 || separator + 7 > text.length) return null;
  const hrp = text.slice(0, separator);
  const words: number[] = [];
  for (const char of text.slice(separator + 1)) {
    const word = CHARSET.indexOf(char);
    if (word === -1) return null;
    words.push(word);
  }
  if (polymod([...expandHrp(hrp), ...words]) !== 1) return null;
  const data = convertBits(words.slice(0, -6), 5, 8, false);
  return data ? { hrp, bytes: Uint8Array.from(data) } : null;
}

/**
 * Converts a Shelley address in hex, as CIP-30 wallets return it, to bech32. The header byte names the address type
 * (payment types 0-7, reward types 14-15) and the network (1 mainnet, 0 testnet). Byron addresses return null.
 */
export function addressFromHex(hex: string): string | null {
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(hex)) return null;
  const bytes = Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  const header = bytes[0];
  if (header === undefined) return null;
  const type = header >> 4;
  const mainnet = (header & 0x0f) === 1;
  if (type <= 7) return bech32Encode(mainnet ? 'addr' : 'addr_test', bytes);
  if (type === 14 || type === 15) return bech32Encode(mainnet ? 'stake' : 'stake_test', bytes);
  return null;
}

function polymod(values: number[]): number {
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let bit = 0; bit < 5; bit += 1) {
      if ((top >>> bit) & 1) checksum ^= GENERATOR[bit] ?? 0;
    }
  }
  return checksum >>> 0;
}

function expandHrp(hrp: string): number[] {
  const codes = [...hrp].map((char) => char.charCodeAt(0));
  return [...codes.map((code) => code >> 5), 0, ...codes.map((code) => code & 31)];
}

function createChecksum(hrp: string, words: number[]): number[] {
  const mod = polymod([...expandHrp(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  return Array.from({ length: 6 }, (_, index) => (mod >>> (5 * (5 - index))) & 31);
}

function convertBits(data: number[], from: number, to: number, pad: boolean): number[] | null {
  let accumulator = 0;
  let bits = 0;
  const result: number[] = [];
  const max = (1 << to) - 1;
  for (const value of data) {
    if (value < 0 || value >> from !== 0) return null;
    accumulator = (accumulator << from) | value;
    bits += from;
    while (bits >= to) {
      bits -= to;
      result.push((accumulator >> bits) & max);
    }
  }
  if (pad) {
    if (bits > 0) result.push((accumulator << (to - bits)) & max);
  } else if (bits >= from || ((accumulator << (to - bits)) & max) !== 0) {
    return null;
  }
  return result;
}
