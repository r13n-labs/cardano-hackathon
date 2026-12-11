import { createBlockfrostReader } from '@harness/cardano/blockfrost';
import { ChainReadError, type ChainReader, type HoldingsTarget } from '@harness/cardano/chain';
import { createKoiosReader } from '@harness/cardano/koios';
import { AppError } from '@harness/domain/errors';
import { looksLikeAddress, looksLikeStakeAddress } from '@harness/domain/network';

import type { Config } from './config.ts';

export function chainReaderFor(config: Config): ChainReader {
  if (config.network === 'devnet') {
    if (!config.devnetIndexerUrl) throw new AppError('unavailable', 'The local devnet is not available.');
    return createBlockfrostReader({ network: 'devnet', baseUrl: config.devnetIndexerUrl });
  }
  return createKoiosReader({ network: config.network, ...(config.koiosToken ? { token: config.koiosToken } : {}) });
}

/** Reads a payment or stake address for the configured network; anything else is a request error. */
export function holdingsTarget(value: string, config: Config): HoldingsTarget {
  const trimmed = value.trim();
  if (looksLikeStakeAddress(trimmed, config.network)) return { kind: 'stake', value: trimmed };
  if (looksLikeAddress(trimmed, config.network)) return { kind: 'address', value: trimmed };
  throw new AppError('invalid_request', `That is not a ${config.network} address.`);
}

/** Maps chain read failures to public errors without exposing the provider's details. */
export function chainError(error: unknown): unknown {
  if (!(error instanceof ChainReadError)) return error;
  return error.transient
    ? new AppError('provider_unavailable', 'The chain data provider is busy. Try again shortly.', { cause: error })
    : new AppError('unavailable', 'Chain data is not available for that request.', { cause: error });
}
