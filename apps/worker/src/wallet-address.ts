import { receiverFromAddress } from '@ch/adapters/minswap/build';
import { AppError } from '@ch/domain/errors';
import { looksLikeAddress } from '@ch/domain/network';

export type WalletAddress = ReturnType<typeof receiverFromAddress>;

/** A user's wallet address: preprod, and controlled by a key, since a script cannot sign in a browser. */
export function walletAddress(address: string): WalletAddress {
  if (!looksLikeAddress(address, 'preprod')) {
    throw new AppError('invalid_request', 'Connect a wallet that is on the preprod network.');
  }
  let wallet: WalletAddress;
  try {
    wallet = receiverFromAddress(address);
  } catch (cause) {
    throw new AppError('invalid_request', 'That wallet address could not be read.', { cause });
  }
  if (wallet.paymentCredential.kind !== 'key' || (wallet.stakeCredential && wallet.stakeCredential.kind !== 'key')) {
    throw new AppError('invalid_request', 'Connect a normal wallet: script addresses cannot be used here.');
  }
  return wallet;
}
