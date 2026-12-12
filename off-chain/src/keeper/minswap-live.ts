import { isAda, MINSWAP_V2_PREPROD, type MinswapPool, parsePoolUtxo } from "@ch/adapters/minswap/pool";

import type { PoolSnapshot } from "./plan.js";
import type { PriceSource } from "./sources.js";

// Live Minswap V2 pools on preprod, read through Koios (keyless). Finds the
// ADA pool of a token and turns it into the keeper's PoolSnapshot.

const KOIOS_PREPROD = "https://preprod.koios.rest/api/v1";

/** The deepest Minswap V2 preprod pool pairing ADA with `tokenUnit` (policy id + hex name). */
export async function fetchMinswapPool(tokenUnit: string): Promise<MinswapPool> {
  const response = await fetch(`${KOIOS_PREPROD}/credential_utxos`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ _payment_credentials: [MINSWAP_V2_PREPROD.poolScriptHash], _extended: true }),
  });
  if (!response.ok) throw new Error(`Koios answered ${response.status} for the Minswap pools`);
  const candidates: MinswapPool[] = [];
  for (const utxo of (await response.json()) as unknown[]) {
    try {
      const pool = parsePoolUtxo(utxo);
      if (isAda(pool.assetA) && pool.assetB.policyId + pool.assetB.assetNameHex === tokenUnit) candidates.push(pool);
    } catch {
      // not a pool UTxO (or another version's datum)
    }
  }
  const deepest = candidates.sort((a, b) => Number(b.reserveA - a.reserveA))[0];
  if (deepest === undefined) throw new Error(`No Minswap V2 preprod pool pairs ADA with ${tokenUnit}`);
  return deepest;
}

function minswapSnapshot(pool: MinswapPool): PoolSnapshot {
  return {
    venue: "minswap",
    reserveAda: pool.reserveA,
    reserveToken: pool.reserveB,
    feeBps: pool.feeABps,
    lpAsset: pool.lpAsset,
  };
}

/** The keeper's price source for a live Minswap pool. */
export class MinswapLiveSource implements PriceSource {
  readonly venue = "minswap" as const;

  constructor(private readonly tokenUnit: string) {}

  async read(): Promise<PoolSnapshot> {
    return minswapSnapshot(await fetchMinswapPool(this.tokenUnit));
  }
}
