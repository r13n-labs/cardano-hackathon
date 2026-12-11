import { assetNameText } from '@harness/domain/asset';
import type { CardanoNetwork } from '@harness/domain/network';
import { z } from 'zod';

import {
  ChainReadError,
  type ChainReader,
  type ChainTip,
  type Holding,
  type Holdings,
  type HoldingsTarget,
  type HttpOptions,
  holdingFrom,
  requestJson,
} from './chain.ts';

const KOIOS_BASE_URLS: Partial<Record<CardanoNetwork, string>> = {
  mainnet: 'https://api.koios.rest/api/v1',
  preprod: 'https://preprod.koios.rest/api/v1',
  preview: 'https://preview.koios.rest/api/v1',
};

const Lovelace = z.string().regex(/^(0|[1-9]\d*)$/);
const Hex = z.string().regex(/^[0-9a-f]*$/);

const TipRow = z.object({ abs_slot: z.number().int(), block_height: z.number().int(), block_time: z.number().int() });

const AddressInfoRow = z.object({ address: z.string(), balance: Lovelace });

const AccountInfoRow = z.object({
  stake_address: z.string(),
  total_balance: Lovelace,
  rewards_available: Lovelace,
  delegated_pool: z.string().nullable(),
});

const AssetRow = z.object({
  policy_id: Hex.length(56),
  asset_name: Hex.nullable(),
  fingerprint: z.string().nullable(),
  decimals: z.number().int().min(0).max(255).nullable(),
  quantity: Lovelace,
});

export interface KoiosOptions extends HttpOptions {
  network: CardanoNetwork;
  /** Optional Koios API token; the public tier works without one at lower rate limits. */
  token?: string;
  baseUrl?: string;
}

export function createKoiosReader(options: KoiosOptions): ChainReader {
  const baseUrl = options.baseUrl ?? KOIOS_BASE_URLS[options.network];
  if (!baseUrl) throw new ChainReadError(`Koios does not serve the ${options.network} network.`, false);
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' };
  if (options.token) headers.authorization = `Bearer ${options.token}`;

  async function call(path: string, body: unknown, signal: AbortSignal | undefined): Promise<unknown> {
    const init: RequestInit =
      body === undefined ? { method: 'GET', headers } : { method: 'POST', headers, body: JSON.stringify(body) };
    return requestJson(`${baseUrl}${path}`, init, options, signal);
  }

  async function tip(signal?: AbortSignal): Promise<ChainTip> {
    const [row] = decode(z.array(TipRow).min(1), await call('/tip', undefined, signal));
    if (!row) throw new ChainReadError('Koios returned no tip.', true);
    return { slot: row.abs_slot, blockHeight: row.block_height, blockTime: isoFromSeconds(row.block_time) };
  }

  async function holdings(target: HoldingsTarget, signal?: AbortSignal): Promise<Holdings> {
    const [chainTip, balance, assets] = await Promise.all([
      tip(signal),
      target.kind === 'stake' ? accountBalance(target.value, signal) : addressBalance(target.value, signal),
      target.kind === 'stake'
        ? call('/account_assets', { _stake_addresses: [target.value] }, signal)
        : call('/address_assets', { _addresses: [target.value] }, signal),
    ]);
    return {
      network: options.network,
      target,
      ...balance,
      assets: decode(z.array(AssetRow), assets).map(toHolding),
      tip: chainTip,
      source: { provider: 'koios', fetchedAt: new Date().toISOString() },
    };
  }

  async function addressBalance(address: string, signal: AbortSignal | undefined) {
    const rows = decode(z.array(AddressInfoRow), await call('/address_info', { _addresses: [address] }, signal));
    // An address that has never received funds is unknown to the chain: it holds nothing.
    return { lovelace: rows[0]?.balance ?? '0', rewardsLovelace: null, delegatedPool: null };
  }

  async function accountBalance(stakeAddress: string, signal: AbortSignal | undefined) {
    const rows = decode(
      z.array(AccountInfoRow),
      await call('/account_info', { _stake_addresses: [stakeAddress] }, signal),
    );
    const row = rows[0];
    return {
      lovelace: row?.total_balance ?? '0',
      rewardsLovelace: row?.rewards_available ?? '0',
      delegatedPool: row?.delegated_pool ?? null,
    };
  }

  return { network: options.network, tip, holdings };
}

function toHolding(row: z.infer<typeof AssetRow>): Holding {
  const assetNameHex = row.asset_name ?? '';
  return holdingFrom(`${row.policy_id}${assetNameHex}`, row.quantity, {
    name: assetNameText(assetNameHex),
    fingerprint: row.fingerprint,
    decimals: row.decimals,
  });
}

function decode<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ChainReadError('Koios returned an unexpected response.', false);
  return parsed.data;
}

function isoFromSeconds(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}
