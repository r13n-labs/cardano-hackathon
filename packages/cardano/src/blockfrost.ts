import { assetNameText, LOVELACE } from '@harness/domain/asset';
import type { CardanoNetwork } from '@harness/domain/network';
import { z } from 'zod';

import {
  ChainReadError,
  type ChainReader,
  type ChainTip,
  type Holdings,
  type HoldingsTarget,
  type HttpOptions,
  holdingFrom,
  requestJson,
} from './chain.ts';

const Quantity = z.string().regex(/^(0|[1-9]\d*)$/);

const LatestBlock = z.object({ slot: z.number().int(), height: z.number().int(), time: z.number().int() });

const AddressBody = z.object({
  amount: z.array(z.object({ unit: z.string(), quantity: Quantity })),
});

export interface BlockfrostOptions extends HttpOptions {
  network: CardanoNetwork;
  /** A Blockfrost-compatible API root, e.g. the local Yaci devnet's `http://localhost:8080/api/v1`. */
  baseUrl: string;
  projectId?: string;
}

/**
 * Reads a Blockfrost-compatible API. Used for the local Yaci devnet, whose indexer speaks this protocol.
 * Only single addresses are supported; account-wide reads go through Koios.
 */
export function createBlockfrostReader(options: BlockfrostOptions): ChainReader {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.projectId) headers.project_id = options.projectId;

  async function get(path: string, signal: AbortSignal | undefined): Promise<unknown> {
    return requestJson(`${baseUrl}${path}`, { method: 'GET', headers }, options, signal);
  }

  async function tip(signal?: AbortSignal): Promise<ChainTip> {
    const block = decode(LatestBlock, await get('/blocks/latest', signal));
    return { slot: block.slot, blockHeight: block.height, blockTime: new Date(block.time * 1000).toISOString() };
  }

  async function holdings(target: HoldingsTarget, signal?: AbortSignal): Promise<Holdings> {
    if (target.kind !== 'address') {
      throw new ChainReadError('This provider reads single addresses only.', false);
    }
    const [chainTip, body] = await Promise.all([
      tip(signal),
      get(`/addresses/${encodeURIComponent(target.value)}`, signal).catch((error: unknown) => {
        // Blockfrost answers 404 for an address that has never been used: it holds nothing.
        if (error instanceof ChainReadError && error.status === 404) return { amount: [] };
        throw error;
      }),
    ]);
    const amounts = decode(AddressBody, body).amount;
    return {
      network: options.network,
      target,
      lovelace: amounts.find((amount) => amount.unit === LOVELACE)?.quantity ?? '0',
      rewardsLovelace: null,
      delegatedPool: null,
      assets: amounts
        .filter((amount) => amount.unit !== LOVELACE)
        .map((amount) => {
          const holding = holdingFrom(amount.unit, amount.quantity, { name: null, fingerprint: null, decimals: null });
          return { ...holding, name: assetNameText(holding.assetNameHex) };
        }),
      tip: chainTip,
      source: { provider: 'blockfrost', fetchedAt: new Date().toISOString() },
    };
  }

  return { network: options.network, tip, holdings };
}

function decode<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ChainReadError('The chain provider returned an unexpected response.', false);
  return parsed.data;
}
