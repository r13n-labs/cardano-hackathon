import { bech32Encode } from '@ch/domain/address';

import type { OrderAddress } from './minswap/order.ts';
import { DatumError, type PlutusJson } from './plutus-json.ts';

/** Builders for the Plutus data both venues' order datums are made of. */
export function constr(index: number, fields: PlutusJson[]): PlutusJson {
  return { constructor: index, fields };
}

export function bytes(hex: string): PlutusJson {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new DatumError('Expected lowercase hex.');
  return { bytes: hex };
}

export function int(value: bigint): PlutusJson {
  if (value < 0n) throw new DatumError('Order amounts are never negative.');
  return { int: value.toString() };
}

export function addressData(receiver: OrderAddress): PlutusJson {
  const credential = (c: { kind: 'key' | 'script'; hash: string }) => constr(c.kind === 'key' ? 0 : 1, [bytes(c.hash)]);
  return constr(0, [
    credential(receiver.paymentCredential),
    receiver.stakeCredential ? constr(0, [constr(0, [credential(receiver.stakeCredential)])]) : constr(1, []),
  ]);
}

/** A testnet script address, with the sender's stake key when there is one so the ADA keeps earning their rewards. */
export function testnetScriptAddress(scriptHash: string, stakeKeyHash: string | null): string {
  if (stakeKeyHash !== null && !/^[0-9a-f]{56}$/.test(stakeKeyHash)) {
    throw new DatumError('A stake key hash is 28 bytes of hex.');
  }
  // Header 0x10: script payment and key stake credentials. 0x70: script payment only. Both on a testnet.
  const hex = stakeKeyHash === null ? `70${scriptHash}` : `10${scriptHash}${stakeKeyHash}`;
  return bech32Encode('addr_test', hexToBytes(hex));
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}
