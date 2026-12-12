import { deserializeAddress, guard, mConStr0, spend, TxBuilder, type UTxO } from "@meshsdk/core";

import { createProvider, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "../node.js";

// Cancel a SundaeSwap V4 order as its owner (MNEMONIC) and take the funds back.
// Only the owner can: vault_guard makes every order the vault places owned by
// the vault owner's key alone, so the agent can never cancel one and keep the
// funds. Same shape as the Sundae SDK's TxBuilderV4.cancel: spend the order
// with the `Cancel` redeemer (constructor 0), read the order script from its
// published reference UTxO, and require the owner's signature.
//
//   tsx src/keeper/sundae-cancel.ts <orderTxHash#index>

/** Sundae V4's published order.spend reference script on preprod. */
const SUNDAE_V4_PREPROD_ORDER_REFERENCE = {
  txHash: "b5ad7198aaca2bee2813a4568af5f21db4dfa704fa0f783359a7e4b9857efcbe",
  outputIndex: 0,
};

async function utxoAt(
  provider: ReturnType<typeof createProvider>,
  ref: { txHash: string; outputIndex: number },
): Promise<UTxO> {
  const utxo = (await provider.fetchUTxOs(ref.txHash)).find((u) => u.input.outputIndex === ref.outputIndex);
  if (utxo === undefined) throw new Error(`${ref.txHash}#${ref.outputIndex} not found (already spent?)`);
  return utxo;
}

async function main(): Promise<void> {
  const [refArg] = process.argv.slice(2);
  const [txHash, index] = (refArg ?? "").split("#");
  if (!txHash || index === undefined) throw new Error("usage: sundae-cancel.ts <orderTxHash#index>");
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const env = loaded.env;

  const provider = createProvider(env.provider);
  const { wallet } = await createWalletFromEnv(env, env.mnemonic, provider);
  const network = await resolveNetwork(env, provider);
  const ownerAddress = await wallet.getChangeAddress();
  const ownerKeyHash = deserializeAddress(ownerAddress).pubKeyHash;

  const order = await utxoAt(provider, { txHash, outputIndex: Number(index) });
  const { dataHash: _ignored, ...orderOutput } = order.output;
  const reference = await utxoAt(provider, SUNDAE_V4_PREPROD_ORDER_REFERENCE);

  const built = await new TxBuilder({ network, provider }).build(
    [
      spend.plutus({
        utxo: { ...order, output: orderOutput },
        script: { reference },
        redeemer: { data: mConStr0([]) },
      }),
      guard.pubKey({ keyHash: ownerKeyHash }),
    ],
    { payer: wallet },
  );
  await built.sign();
  await built.submit();
  console.log(`Order cancelled, funds back to the owner: https://preprod.cardanoscan.io/transaction/${built.txHash}`);
  await waitForTx(provider, built.txHash);
  console.log("Confirmed.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
