import { orderAddress } from '@ch/adapters/minswap/build';
import { decodeOrderDatum } from '@ch/adapters/minswap/order';
import { isAda, MINSWAP_V2_PREPROD, parsePoolUtxo } from '@ch/adapters/minswap/pool';
import { PlutusJsonSchema } from '@ch/adapters/plutus-json';
import { parseSundaePools, SUNDAE_PREPROD_API, sundaePoolRequest } from '@ch/adapters/sundae/pool';
import type { Side, Venue, VenuePool } from '@ch/adapters/venue';
import { AppError } from '@ch/domain/errors';
import { z } from 'zod';

import { remember } from '../remember.ts';
import { PAIR } from './pair.ts';

const KOIOS = 'https://preprod.koios.rest/api/v1';
const TIMEOUT_MS = 12_000;

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface TradeChainDeps {
  fetchFn: FetchFn;
  koiosToken: string | undefined;
}

/** The live ADA/tUSD pool on each venue. A venue that does not answer is null, so one outage does not hide the other. */
export async function readPools(deps: TradeChainDeps): Promise<Record<Venue, VenuePool | null>> {
  const [minswap, sundae] = await Promise.all([
    minswapPool(deps).catch((error: unknown) => unavailable('minswap', error)),
    sundaePool(deps).catch((error: unknown) => unavailable('sundae', error)),
  ]);
  return { minswap, sundae };
}

/** For showing prices only: an order is always priced from a fresh read. */
export const shownPools = remember(10_000, readPools, (pools) => pools.minswap !== null && pools.sundae !== null);

export async function readPool(deps: TradeChainDeps, venue: Venue): Promise<VenuePool> {
  const pool = venue === 'minswap' ? await minswapPool(deps) : await sundaePool(deps);
  if (!pool) throw new AppError('unavailable', `There is no ADA/${PAIR.symbol} pool on that exchange right now.`);
  return pool;
}

async function minswapPool(deps: TradeChainDeps): Promise<VenuePool | null> {
  const rows = await koiosRows(deps, `/asset_utxos?payment_cred=eq.${MINSWAP_V2_PREPROD.poolScriptHash}`, {
    _asset_list: [[PAIR.policyId, PAIR.assetNameHex]],
    _extended: true,
  });
  const pools = rows.flatMap((row) => {
    try {
      const pool = parsePoolUtxo(row);
      const paired = pool.assetB.policyId === PAIR.policyId && pool.assetB.assetNameHex === PAIR.assetNameHex;
      return isAda(pool.assetA) && paired ? [pool] : [];
    } catch {
      return []; // Not a Minswap pool, whatever it claims to be.
    }
  });
  const deepest = pools.sort((a, b) => (b.reserveA > a.reserveA ? 1 : -1))[0];
  if (!deepest) return null;
  return {
    venue: 'minswap',
    reserveAda: deepest.reserveA,
    reserveToken: deepest.reserveB,
    feeBps: deepest.feeABps,
    lpAsset: deepest.lpAsset,
  };
}

async function sundaePool(deps: TradeChainDeps): Promise<VenuePool | null> {
  const body = await requestJson(deps, SUNDAE_PREPROD_API, sundaePoolRequest(PAIR.unit), {});
  return parseSundaePools(body);
}

export interface OpenOrder {
  /** `txHash#index`, which names the order to cancel. */
  id: string;
  venue: 'minswap';
  side: Side;
  kind: 'market' | 'limit';
  amountIn: bigint;
  minimumReceived: bigint;
  placedAt: string;
}

const OrderRow = z.object({
  tx_hash: z.string().regex(/^[0-9a-f]{64}$/),
  tx_index: z.number().int().min(0),
  block_time: z.number().int(),
  inline_datum: z.object({ value: z.unknown() }).nullable(),
});

/**
 * The wallet's open Minswap orders in this pair. They sit at the order script under the wallet's own stake key, and
 * the canceller in the datum decides whose they are, because anyone can pay to that address.
 */
export async function readOpenOrders(
  deps: TradeChainDeps,
  owner: { paymentKeyHash: string; stakeKeyHash: string | null },
): Promise<OpenOrder[]> {
  const rows = await koiosRows(deps, '/address_utxos', {
    _addresses: [orderAddress(owner.stakeKeyHash, 'preprod')],
    _extended: true,
  });
  const pool = await minswapPool(deps);
  return rows
    .flatMap((raw): OpenOrder[] => {
      const row = OrderRow.safeParse(raw);
      if (!row.success || !row.data.inline_datum) return [];
      try {
        const order = decodeOrderDatum(PlutusJsonSchema.parse(row.data.inline_datum.value));
        const mine = order.canceller.method === 0 && order.canceller.hash === owner.paymentKeyHash;
        if (!mine || !order.swap || order.lpAsset.assetNameHex !== pool?.lpAsset?.assetNameHex) return [];
        return [
          {
            id: `${row.data.tx_hash}#${row.data.tx_index}`,
            venue: 'minswap',
            side: order.swap.direction === 'a_to_b' ? 'buy' : 'sell',
            kind: order.swap.onUnmet === 'pending' ? 'limit' : 'market',
            amountIn: order.swap.amountIn,
            minimumReceived: order.swap.minimumReceived,
            placedAt: new Date(row.data.block_time * 1000).toISOString(),
          },
        ];
      } catch {
        return []; // Another kind of order, or another contract's datum.
      }
    })
    .sort((a, b) => b.placedAt.localeCompare(a.placedAt));
}

/** Rows from a preprod Koios endpoint, still undecoded. */
export async function koiosRows(deps: TradeChainDeps, path: string, body: unknown): Promise<unknown[]> {
  const rows = await requestJson(
    deps,
    `${KOIOS}${path}`,
    body,
    deps.koiosToken ? { authorization: `Bearer ${deps.koiosToken}` } : {},
  );
  return z.array(z.unknown()).parse(rows);
}

async function requestJson(
  deps: TradeChainDeps,
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<unknown> {
  let response: Response;
  try {
    response = await deps.fetchFn(url, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (cause) {
    throw new AppError('provider_unavailable', 'The market data provider did not answer. Try again shortly.', {
      cause,
    });
  }
  if (!response.ok) {
    throw new AppError('provider_unavailable', 'The market data provider is busy. Try again shortly.', {
      cause: new Error(`${new URL(url).host} answered ${response.status}`),
    });
  }
  return response.json();
}

function unavailable(venue: Venue, error: unknown): null {
  console.warn(
    JSON.stringify({
      event: 'trade_pool_unavailable',
      venue,
      error: error instanceof Error ? error.message : 'unknown',
    }),
  );
  return null;
}
