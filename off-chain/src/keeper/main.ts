import { deserializeAddress } from "@meshsdk/core";

import {
  createProvider,
  createWalletFromEnv,
  loadEnv,
  loadVault,
  resolveNetwork,
  VAULT_FILE,
  waitForTx,
} from "../node.js";
import { tusdAssetUnit } from "../tusd.js";
import { AgentVault } from "../vault.js";
import { Keeper, KeeperStore } from "./keeper.js";
import type { PoolSnapshot } from "./plan.js";
import { MinswapLiveSource } from "./minswap-live.js";
import { createKeeperServer } from "./server.js";
import { FakePriceSource, type PriceSource } from "./sources.js";

// Runs the keeper: ticks on an interval and serves its API.
//
//   MNEMONIC          the vault owner's wallet (only its key hash is used here)
//   AGENT_MNEMONIC    the agent's wallet: signs the vault spends, pays fees
//   KEEPER_PRICES     fake (default) | live: Minswap read live from preprod, Sundae
//                     simulated at the same starting price (its reader comes next)
//   KEEPER_TOKEN      live mode: the token traded against ADA (policy id + hex name)
//   KEEPER_INTERVAL_MS  tick interval, default 20000
//   KEEPER_PORT       API port, default 8790
//   KEEPER_STATE      rules + activity file, default keeper-state.json

const ADA = 1_000_000n;

/** Two fake ADA/tUSD pools at 0.5 tUSD per ADA, 20,000 ADA deep. */
function fakePools(): { minswap: FakePriceSource; sundae: FakePriceSource } {
  const base = { reserveAda: 20_000n * ADA, reserveToken: 10_000n * ADA, feeBps: 30n };
  const minswap: PoolSnapshot = {
    ...base,
    venue: "minswap",
    lpAsset: { policyId: "d6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b", assetNameHex: "00".repeat(32) },
  };
  return { minswap: new FakePriceSource(minswap), sundae: new FakePriceSource({ ...base, venue: "sundae" }) };
}

async function main(): Promise<void> {
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const env = loaded.env;
  if (!env.agentMnemonic) throw new Error("Set AGENT_MNEMONIC: the keeper signs as the agent.");
  const deployment = loadVault();
  if (deployment === null) throw new Error(`No ${VAULT_FILE}; create a vault first (just vault-create).`);

  const provider = createProvider(env.provider);
  const { wallet: agent } = await createWalletFromEnv(env, env.agentMnemonic, provider);
  const network = await resolveNetwork(env, provider);
  const vault = new AgentVault({ provider, wallet: agent, network }, deployment);

  const live = (process.env.KEEPER_PRICES ?? "fake") === "live";
  const tokenUnit = live ? (process.env.KEEPER_TOKEN ?? "").trim() : tusdAssetUnit();
  if (live && !tokenUnit) throw new Error("Live prices need KEEPER_TOKEN (policy id + hex name).");
  const fakes = fakePools();
  let sources: { minswap: PriceSource; sundae: PriceSource } = fakes;
  if (live) {
    const minswap = new MinswapLiveSource(tokenUnit);
    const start = await minswap.read();
    fakes.sundae.set({ reserveAda: start.reserveAda, reserveToken: start.reserveToken });
    sources = { minswap, sundae: fakes.sundae };
  }
  const store = new KeeperStore(process.env.KEEPER_STATE ?? "keeper-state.json");
  const keeper = new Keeper({
    vault,
    sources,
    store,
    orders: { ownerKeyHash: deployment.ownerKeyHash, tokenUnit, networkId: env.networkId },
    submit: async (built) => {
      await built.sign();
      await built.submit();
      await waitForTx(provider, built.txHash);
      return built.txHash;
    },
  });

  const port = Number(process.env.KEEPER_PORT ?? 8790);
  createKeeperServer({ keeper, store, fakes, tokenUnit }).listen(port);
  const agentAddress = await agent.getChangeAddress();
  console.log(`Keeper API on http://localhost:${port} (agent ${deserializeAddress(agentAddress).pubKeyHash})`);

  const interval = Number(process.env.KEEPER_INTERVAL_MS ?? 20_000);
  const loop = async () => {
    await keeper.tick();
    setTimeout(loop, interval);
  };
  await loop();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
