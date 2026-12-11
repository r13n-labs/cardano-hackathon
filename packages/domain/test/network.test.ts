import { describe, expect, it } from 'vitest';

import { looksLikeAddress, looksLikeStakeAddress, resolveWalletNetwork, walletNetworkId } from '../src/network.ts';

const TESTNET_ADDRESS =
  'addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp';

describe('wallet networks', () => {
  it('maps networks to CIP-30 ids', () => {
    expect(walletNetworkId('mainnet')).toBe(1);
    expect(walletNetworkId('preprod')).toBe(0);
  });

  it('resolves a testnet wallet to the configured testnet and rejects the other side', () => {
    expect(resolveWalletNetwork(0, 'preprod')).toBe('preprod');
    expect(resolveWalletNetwork(0, 'preview')).toBe('preview');
    expect(resolveWalletNetwork(1, 'preprod')).toBeNull();
    expect(resolveWalletNetwork(0, 'mainnet')).toBeNull();
  });
});

describe('looksLikeAddress', () => {
  it('checks the prefix for the network', () => {
    expect(looksLikeAddress(TESTNET_ADDRESS, 'preprod')).toBe(true);
    expect(looksLikeAddress(TESTNET_ADDRESS, 'mainnet')).toBe(false);
    expect(looksLikeAddress('addr_test1short', 'preprod')).toBe(false);
    expect(looksLikeAddress(`${TESTNET_ADDRESS}B`, 'preprod')).toBe(false);
  });

  it('recognises stake addresses separately from payment addresses', () => {
    const stake = 'stake_test1updrffaedl0yp270fr3y5rrr90wrh99sa3wvktul6k53ftsg93skg';
    expect(looksLikeStakeAddress(stake, 'preprod')).toBe(true);
    expect(looksLikeStakeAddress(stake, 'mainnet')).toBe(false);
    expect(looksLikeAddress(stake, 'preprod')).toBe(false);
    expect(looksLikeStakeAddress(TESTNET_ADDRESS, 'preprod')).toBe(false);
  });
});
