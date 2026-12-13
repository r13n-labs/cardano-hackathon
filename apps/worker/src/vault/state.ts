import { AppError } from '@ch/domain/errors';
import { z } from 'zod';

import { koiosRows, type TradeChainDeps } from '../trade/chain.ts';

/** Where one vault lives on chain. All of it is derived from the vault's own rules when it is created. */
export interface VaultPlace {
  address: string;
  /** Also the policy of the NFT that marks the vault's one real UTxO. */
  scriptHash: string;
  inboxAddress: string;
  /** The daily-limit script, which keeps its running total in the vault's datum. */
  limitScriptHash: string;
}

export interface VaultState {
  lovelace: bigint;
  /** Everything but ADA and the vault's own NFT. */
  assets: { policyId: string; nameHex: string; quantity: bigint; decimals: number | null }[];
  spentLovelace: bigint;
  /** Exchange payouts in the inbox that the agent can collect. */
  waiting: number;
}

/** An exchange pays out ADA and at most one token. Anything fuller was sent by someone else, and is left alone. */
const MAX_PAYOUT_TOKENS = 3;

const Quantity = z.string().regex(/^\d+$/);
const Utxo = z.object({
  address: z.string(),
  value: Quantity,
  inline_datum: z.object({ value: z.unknown() }).nullable(),
  asset_list: z.array(
    z.object({ policy_id: z.string(), asset_name: z.string(), quantity: Quantity, decimals: z.number().nullish() }),
  ),
});

/** Reads many vaults and their inboxes in one request. A vault that is not on chain is missing from the result. */
export async function readVaults(
  deps: TradeChainDeps,
  places: readonly VaultPlace[],
  nowMs: number,
): Promise<Map<string, VaultState>> {
  const rows = await koiosRows(deps, '/address_utxos', {
    _addresses: places.flatMap((place) => [place.address, place.inboxAddress]),
    _extended: true,
  });
  const utxos = rows.flatMap((row) => {
    const parsed = Utxo.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  const states = new Map<string, VaultState>();
  for (const place of places) {
    // Anyone can send a UTxO to the vault's address; only the one holding its NFT is the vault.
    const vault = utxos.find(
      (utxo) => utxo.address === place.address && utxo.asset_list.some((asset) => asset.policy_id === place.scriptHash),
    );
    if (!vault) continue;
    states.set(place.address, {
      lovelace: BigInt(vault.value),
      assets: vault.asset_list
        .filter((asset) => asset.policy_id !== place.scriptHash)
        .map((asset) => ({
          policyId: asset.policy_id,
          nameHex: asset.asset_name,
          quantity: BigInt(asset.quantity),
          decimals: asset.decimals ?? null,
        })),
      spentLovelace: spentThisPeriod(vault.inline_datum?.value, place.limitScriptHash, nowMs),
      waiting: utxos.filter(
        (utxo) => utxo.address === place.inboxAddress && utxo.asset_list.length <= MAX_PAYOUT_TOKENS,
      ).length,
    });
  }
  return states;
}

const Int = z.object({ int: z.union([z.number(), z.string()]) });
const LimitState = z.object({ fields: z.tuple([Int, Int]) });
const VaultDatum = z.object({
  fields: z
    .tuple([z.object({ map: z.array(z.object({ k: z.object({ bytes: z.string() }), v: z.unknown() })) })])
    .rest(z.unknown()),
});

/**
 * ADA spent in the current period, from the limit script's own state in the vault datum: a map from each rule script
 * to its state, which for the limit is the period's end and the amount spent in it.
 */
export function spentThisPeriod(datum: unknown, limitScriptHash: string, nowMs: number): bigint {
  const parsed = VaultDatum.safeParse(datum);
  const entry = parsed.data?.fields[0].map.find(({ k }) => k.bytes === limitScriptHash);
  const state = LimitState.safeParse(entry?.v);
  if (!state.success) throw new AppError('unavailable', 'The vault could not be read right now.');
  const [periodEnd, spent] = state.data.fields;
  return Number(periodEnd.int) > nowMs ? BigInt(spent.int) : 0n;
}
