import { bech32Decode } from '@ch/domain/address';
import { type CardanoNetwork, looksLikeAddress, looksLikeStakeAddress } from '@ch/domain/network';

/** Validate locally before sending a pasted value to the balance provider. */
export function addressProblem(value: string, network: CardanoNetwork): string | null {
  const mainnet = network === 'mainnet';
  if (!value) return 'Enter a payment or stake address.';
  if (mainnet ? /^(addr|stake)_test1/.test(value) : /^(addr|stake)1/.test(value)) {
    return `That looks like a ${mainnet ? 'test network' : 'mainnet'} address. Use an address on ${network}.`;
  }
  if (!looksLikeAddress(value, network) && !looksLikeStakeAddress(value, network)) {
    return `Paste a full ${network} address starting with ${mainnet ? 'addr1 or stake1' : 'addr_test1 or stake_test1'}.`;
  }
  if (!bech32Decode(value)) return 'The address checksum is invalid. Copy the full address again.';
  return null;
}
