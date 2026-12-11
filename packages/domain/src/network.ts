import { z } from 'zod';

export const CARDANO_NETWORKS = ['mainnet', 'preprod', 'preview', 'devnet'] as const;

export const CardanoNetworkSchema = z.enum(CARDANO_NETWORKS);

export type CardanoNetwork = z.infer<typeof CardanoNetworkSchema>;

/** The CIP-30 network id: 1 for mainnet and 0 for every testnet, so it cannot tell preprod from preview. */
export type WalletNetworkId = 0 | 1;

export function walletNetworkId(network: CardanoNetwork): WalletNetworkId {
  return network === 'mainnet' ? 1 : 0;
}

/**
 * Resolves a connected wallet to a network. A testnet wallet is taken to be on the configured testnet, because
 * CIP-30 exposes nothing finer; a wallet on the other side of the mainnet/testnet line resolves to null.
 */
export function resolveWalletNetwork(networkId: number, configured: CardanoNetwork): CardanoNetwork | null {
  return networkId === walletNetworkId(configured) ? configured : null;
}

export function addressPrefix(network: CardanoNetwork): 'addr' | 'addr_test' {
  return network === 'mainnet' ? 'addr' : 'addr_test';
}

export function stakeAddressPrefix(network: CardanoNetwork): 'stake' | 'stake_test' {
  return network === 'mainnet' ? 'stake' : 'stake_test';
}

const BECH32_DATA = /^[02-9ac-hj-np-z]+$/;

/** A shape check only: the bech32 prefix and character set. It does not verify the checksum. */
export function looksLikeAddress(value: string, network: CardanoNetwork): boolean {
  return looksLikeBech32(value, addressPrefix(network), 50, 200);
}

/** A shape check for a reward (stake) address, which names one wallet account across all its addresses. */
export function looksLikeStakeAddress(value: string, network: CardanoNetwork): boolean {
  return looksLikeBech32(value, stakeAddressPrefix(network), 50, 70);
}

function looksLikeBech32(value: string, hrp: string, minData: number, maxLength: number): boolean {
  const prefix = `${hrp}1`;
  if (!value.startsWith(prefix) || value.length > maxLength) return false;
  const data = value.slice(prefix.length);
  return data.length >= minData && BECH32_DATA.test(data);
}
