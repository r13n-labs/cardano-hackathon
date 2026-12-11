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

const BECH32_DATA = /^[02-9ac-hj-np-z]+$/;

/** A shape check only: the bech32 prefix and character set. It does not verify the checksum. */
export function looksLikeAddress(value: string, network: CardanoNetwork): boolean {
  const prefix = `${addressPrefix(network)}1`;
  if (!value.startsWith(prefix) || value.length > 200) return false;
  const data = value.slice(prefix.length);
  return data.length >= 50 && BECH32_DATA.test(data);
}
