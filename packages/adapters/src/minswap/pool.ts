import { z } from 'zod';

import { asBigInt, asBytes, asConstr, DatumError, type PlutusJson, PlutusJsonSchema } from '../plutus-json.ts';

/** Minswap V2 on preprod. Hashes come from the official SDK's constants; the pool script is the payment credential. */
export const MINSWAP_V2_PREPROD = {
  poolScriptHash: 'd6ba9b7509eac866288ff5072d2a18205ac56f744bc82dcd808cb8fe',
  orderScriptHash: 'da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a',
  orderAddress: 'addr_test1wrdf2f2x8pq3wwk3yv936ksmt59rz94mm66yzge8zj9pk7s0kjph3',
  lpPolicyId: 'd6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b',
} as const;

/** "MSP": the pool authentication token that marks the real pool UTxO. */
const POOL_MARKER_NAME = '4d5350';

export interface AssetClass {
  policyId: string;
  assetNameHex: string;
}

export interface MinswapPool {
  venue: 'minswap-v2';
  /** The pool UTxO, which a swap order references only by asset pair, never by this reference. */
  utxo: string;
  assetA: AssetClass;
  assetB: AssetClass;
  reserveA: bigint;
  reserveB: bigint;
  totalLiquidity: bigint;
  /** Trading fee charged on the input side, in basis points of 10,000 (the datum stores it directly). */
  feeABps: bigint;
  feeBBps: bigint;
  /** The LP asset an order names to address this pool: the Minswap-policy token that is not the pool marker. */
  lpAsset: AssetClass;
}

const KoiosUtxo = z.object({
  tx_hash: z.string(),
  tx_index: z.number().int(),
  inline_datum: z.object({ value: PlutusJsonSchema }).nullable(),
  asset_list: z.array(z.object({ policy_id: z.string(), asset_name: z.string() })),
});

/** Reads a pool UTxO as Koios returns it. Throws a DatumError when the datum is not a Minswap V2 pool. */
export function parsePoolUtxo(input: unknown): MinswapPool {
  const utxo = KoiosUtxo.parse(input);
  if (!utxo.inline_datum) throw new DatumError('Pool UTxO has no inline datum.');
  // Anyone can send a UTxO with a made-up datum to the pool address; only real pools hold the marker token.
  const authentic = utxo.asset_list.some(
    (asset) => asset.policy_id === MINSWAP_V2_PREPROD.lpPolicyId && asset.asset_name === POOL_MARKER_NAME,
  );
  if (!authentic) throw new DatumError('Pool UTxO lacks the Minswap marker token.');
  const pool = parsePoolDatum(utxo.inline_datum.value, `${utxo.tx_hash}#${utxo.tx_index}`);
  const lp = utxo.asset_list.find(
    (asset) => asset.policy_id === MINSWAP_V2_PREPROD.lpPolicyId && asset.asset_name !== POOL_MARKER_NAME,
  );
  if (!lp) throw new DatumError('Pool UTxO carries no LP asset.');
  return { ...pool, lpAsset: { policyId: lp.policy_id, assetNameHex: lp.asset_name } };
}

/**
 * Pool datum, 10 fields: batching stake credential, asset A, asset B, total liquidity, reserve A, reserve B,
 * base fee A, base fee B, optional fee sharing, dynamic-fee flag.
 */
export function parsePoolDatum(datum: PlutusJson, utxo: string): Omit<MinswapPool, 'lpAsset'> {
  const fields = asConstr(datum, 0, 10, 'Minswap pool datum');
  return {
    venue: 'minswap-v2',
    utxo,
    assetA: parseAsset(fields[1], 'asset A'),
    assetB: parseAsset(fields[2], 'asset B'),
    totalLiquidity: asBigInt(fields[3], 'total liquidity'),
    reserveA: asBigInt(fields[4], 'reserve A'),
    reserveB: asBigInt(fields[5], 'reserve B'),
    feeABps: asBigInt(fields[6], 'fee A'),
    feeBBps: asBigInt(fields[7], 'fee B'),
  };
}

export function isAda(asset: AssetClass): boolean {
  return asset.policyId === '' && asset.assetNameHex === '';
}

function parseAsset(data: PlutusJson | undefined, what: string): AssetClass {
  const [policy, name] = asConstr(data, 0, 2, what);
  return { policyId: asBytes(policy, `${what} policy`), assetNameHex: asBytes(name, `${what} name`) };
}
