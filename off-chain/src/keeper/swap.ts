import { encodeSwapExactIn, orderAddress, orderValue } from "@ch/adapters/minswap/build";
import { minimumReceived, quoteExactIn } from "@ch/adapters/amm";

import { createProvider, createWalletFromEnv, loadEnv, loadVault, resolveNetwork, waitForTx } from "../node.js";
import { AgentVault } from "../vault.js";
import { fetchMinswapPool } from "./minswap-live.js";

// One agent swap from the vault on Minswap V2 (preprod): ADA in, token out,
// result and refund to the vault's inbox. Signed by the agent (AGENT_MNEMONIC),
// so the vault's rules check it on-chain.
//
//   tsx src/keeper/swap.ts <ada> <tokenUnit> [slippagePct]

const ADA = 1_000_000n;

async function main(): Promise<void> {
  const [adaArg, tokenUnit, slippageArg] = process.argv.slice(2);
  if (!adaArg || !tokenUnit) throw new Error("usage: swap.ts <ada> <tokenUnit> [slippagePct]");
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const env = loaded.env;
  if (!env.agentMnemonic) throw new Error("Set AGENT_MNEMONIC: the agent signs the swap.");
  const deployment = loadVault();
  if (deployment === null) throw new Error("No vault.json; create a vault first.");

  const provider = createProvider(env.provider);
  const { wallet } = await createWalletFromEnv(env, env.agentMnemonic, provider);
  const network = await resolveNetwork(env, provider);
  const vault = new AgentVault({ provider, wallet, network }, deployment);

  const pool = await fetchMinswapPool(tokenUnit);
  const amountIn = BigInt(Math.round(Number(adaArg) * Number(ADA)));
  const quote = quoteExactIn(pool.reserveA, pool.reserveB, amountIn, pool.feeABps);
  const slippageBps = BigInt(Math.round(Number(slippageArg ?? 3) * 100));
  const minOut = minimumReceived(quote.amountOut, slippageBps);
  console.log(`Pool ${pool.utxo}: ${Number(pool.reserveA) / 1e6} ADA / ${pool.reserveB} token`);
  console.log(`Quote: ${adaArg} ADA -> ${quote.amountOut} token (min ${minOut})`);

  const inbox = { paymentCredential: { kind: "script" as const, hash: vault.scripts.inboxHash }, stakeCredential: null };
  const datum = encodeSwapExactIn({
    owner: deployment.ownerKeyHash,
    successReceiver: inbox,
    refundReceiver: inbox,
    lpAsset: pool.lpAsset,
    direction: "a_to_b",
    amountIn,
    minimumReceived: minOut,
    onUnmet: "kill",
  });
  const built = await vault.agentSpend([
    {
      address: orderAddress(null, "preprod"),
      amount: orderValue({ unit: "lovelace", quantity: amountIn }).map((a) => ({
        unit: a.unit,
        quantity: a.quantity.toString(),
      })),
      datum: { type: "JSON", content: datum },
    },
  ]);
  await built.sign();
  await built.submit();
  console.log(`Order placed from the vault: https://preprod.cardanoscan.io/transaction/${built.txHash}`);
  await waitForTx(provider, built.txHash);
  console.log("Confirmed. Minswap's batcher fills it, and the result lands in the inbox.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
