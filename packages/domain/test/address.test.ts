import { describe, expect, it } from 'vitest';

import { addressFromHex, bech32Decode, bech32Encode } from '../src/address.ts';

const PAYMENT =
  'addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp';
const STAKE = 'stake_test1uqevw2xnsc0pvn9t9r9c7qryfqfeerchgrlm3ea2nefr9hqp8n5xl';
const SCRIPT = 'addr_test1wqquh2r9luk3tyv5ttkx2vtgjywtrm67d35340n3yy7qpdsctquc6';

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('bech32', () => {
  it('round-trips real Cardano addresses', () => {
    for (const address of [PAYMENT, STAKE, SCRIPT]) {
      const decoded = bech32Decode(address);
      if (!decoded) throw new Error(`failed to decode ${address}`);
      expect(bech32Encode(decoded.hrp, decoded.bytes)).toBe(address);
    }
  });

  it('rejects a changed character, mixed case and a missing separator', () => {
    const changed = `${PAYMENT.slice(0, -1)}${PAYMENT.endsWith('q') ? 'p' : 'q'}`;
    expect(bech32Decode(changed)).toBeNull();
    expect(bech32Decode(PAYMENT.toUpperCase())).toBeNull();
    expect(bech32Decode('addrtest')).toBeNull();
  });
});

describe('addressFromHex', () => {
  it('turns the hex a CIP-30 wallet returns into bech32', () => {
    for (const address of [PAYMENT, STAKE, SCRIPT]) {
      const decoded = bech32Decode(address);
      if (!decoded) throw new Error('decode failed');
      expect(addressFromHex(toHex(decoded.bytes))).toBe(address);
    }
  });

  it('labels mainnet by the header network bits', () => {
    const decoded = bech32Decode(PAYMENT);
    if (!decoded) throw new Error('decode failed');
    const mainnet = Uint8Array.from(decoded.bytes);
    mainnet[0] = ((mainnet[0] ?? 0) & 0xf0) | 1;
    expect(addressFromHex(toHex(mainnet))).toMatch(/^addr1/);
  });

  it('returns null for Byron addresses and malformed hex', () => {
    expect(addressFromHex('82d818')).toBeNull();
    expect(addressFromHex('xyz')).toBeNull();
    expect(addressFromHex('')).toBeNull();
  });
});
