import {
  applyParamsToScript,
  type BuiltTx,
  mConStr0,
  mint,
  type NetworkInput,
  type PlutusScript,
  resolveScriptHash,
  stringToHex,
  TxBuilder,
  type TxWallet,
} from "@meshsdk/core";

import { type ChainProvider, validatorCode } from "./chain.js";

// tUSD, the demo stablecoin (../on-chain/validators/tusd.ak): anyone may mint
// up to 10,000 tUSD per transaction. Preprod and devnet only.

export const TUSD_NAME_HEX = stringToHex("tUSD");

/** tUSD has 6 decimals: 1 tUSD = 1,000,000 units. */
export const TUSD_UNIT = 1_000_000n;

/**
 * The tUSD minting policy. `applyParamsToScript` with no parameters gives the
 * double-CBOR form Mesh mints with, so the policy id computed here is the one
 * the tokens actually get (the blueprint's single-CBOR form hashes differently).
 */
export function tusdScript(): PlutusScript {
  return { code: applyParamsToScript(validatorCode("tusd.mint"), [], "Mesh"), version: "V3" };
}

/** The full asset unit (policy id + hex name) of tUSD. */
export function tusdAssetUnit(): string {
  const script = tusdScript();
  return resolveScriptHash(script.code, script.version) + TUSD_NAME_HEX;
}

/** Mint `amount` whole tUSD to the wallet (at most 10,000). */
export async function mintTusd(input: {
  provider: ChainProvider;
  wallet: TxWallet;
  network: NetworkInput;
  amount: bigint;
}): Promise<BuiltTx> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const parts = [
    mint.plutus({
      script: tusdScript(),
      redeemer: { data: mConStr0([]) },
      assets: { [TUSD_NAME_HEX]: input.amount * TUSD_UNIT },
    }),
  ];
  return builder.build(parts, { payer: input.wallet });
}
