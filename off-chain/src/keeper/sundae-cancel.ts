import { deserializeAddress } from "@meshsdk/core";

import { createProvider, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "../node.js";
import { buildSundaeCancel } from "./txapi.js";

// Cancel a SundaeSwap V4 order as its owner (MNEMONIC) and take the funds back.
// Only the owner can: vault_guard makes every order the vault places owned by
// the vault owner's key alone, so the agent can never cancel one and keep the
// funds. Same shape as the Sundae SDK's TxBuilderV4.cancel: spend the order
// with the `Cancel` redeemer (constructor 0), read the order script from its
// published reference UTxO, and require the owner's signature.
//
//   tsx src/keeper/sundae-cancel.ts <orderTxHash#index>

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

  const built = await buildSundaeCancel({
    provider,
    network,
    payer: wallet,
    ownerKeyHash,
    order: { txHash, outputIndex: Number(index) },
  });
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
