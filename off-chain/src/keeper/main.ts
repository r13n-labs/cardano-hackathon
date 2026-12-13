import { deserializeAddress } from "@meshsdk/core";

import {
  createProvider,
  createWalletFromEnv,
  loadEnv,
  loadVault,
  resolveNetwork,
  waitForTx,
} from "../node.js";
import { tusdAssetUnit } from "../tusd.js";
import { KeeperHub, VaultRegistry } from "./hub.js";
import type { PoolSnapshot } from "./plan.js";
import { MinswapLiveSource } from "./minswap-live.js";
import { preprodOrdersSettled } from "./settled.js";
import { SundaeLiveSource } from "./sundae-live.js";
import { createKeeperServer } from "./server.js";
import { TxApi } from "./txapi.js";
import { FakePriceSource, type PriceSource } from "./sources.js";

// Runs the keeper: ticks on an interval and serves its API.
//
//   MNEMONIC          the vault owner's wallet (only its key hash is used here)
//   AGENT_MNEMONIC    the agent's wallet: signs the vault spends, pays fees
//   KEEPER_PRICES     fake (default) | live: both pools read live on preprod
//   KEEPER_TOKEN      live mode: the token traded against ADA (policy id + hex name)
//   KEEPER_INTERVAL_MS  tick interval, default 20000
//   KEEPER_PORT       API port, default 8790
//   KEEPER_HOST       address to listen on, default 127.0.0.1: the API has no sign-in, so keep it off the network
//   KEEPER_VAULTS     folder of every user's vault + its rules and activity, default vaults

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

  const provider = createProvider(env.provider);
  const { wallet: agent } = await createWalletFromEnv(env, env.agentMnemonic, provider);
  const network = await resolveNetwork(env, provider);
  const agentAddress = await agent.getChangeAddress();
  const agentKeyHash = deserializeAddress(agentAddress).pubKeyHash;

  // Every user's vault lives in the registry; the CLI's vault.json joins it once.
  const registry = new VaultRegistry(process.env.KEEPER_VAULTS ?? "vaults");
  const legacy = loadVault();
  if (legacy && !registry.get(legacy.ownerKeyHash)) registry.save(legacy);

  const live = (process.env.KEEPER_PRICES ?? "fake") === "live";
  const tokenUnit = live ? (process.env.KEEPER_TOKEN ?? "").trim() : tusdAssetUnit();
  if (live && !tokenUnit) throw new Error("Live prices need KEEPER_TOKEN (policy id + hex name).");
  const fakes = live ? undefined : fakePools();
  const sources: { minswap: PriceSource; sundae: PriceSource } = fakes ?? {
    minswap: new MinswapLiveSource(tokenUnit),
    sundae: new SundaeLiveSource(tokenUnit),
  };
  const hub = new KeeperHub({
    registry,
    provider,
    network,
    agent,
    agentKeyHash,
    sources,
    tokenUnit,
    networkId: env.networkId,
    ...(live ? { ordersSettled: (txHash: string) => preprodOrdersSettled(txHash) } : {}),
    submit: async (built) => {
      await built.sign();
      await built.submit();
      // The agent pays every fee, so each keeper transaction leaves change at the agent's address. Wait until the
      // provider lists that change, not only the transaction: its address index can lag the confirmation, and the
      // next build would otherwise spend inputs this transaction already spent.
      await waitForTx(provider, built.txHash, agentAddress);
      return built.txHash;
    },
  });

  const port = Number(process.env.KEEPER_PORT ?? 8790);
  createKeeperServer({ hub, txApi: new TxApi(hub), ...(fakes ? { fakes } : {}), tokenUnit }).listen(
    port,
    process.env.KEEPER_HOST ?? "127.0.0.1",
  );
  console.log(`Keeper API on http://localhost:${port} (agent ${agentKeyHash}, ${registry.all().length} vault(s))`);

  const interval = Number(process.env.KEEPER_INTERVAL_MS ?? 20_000);
  const loop = async () => {
    await hub.tickAll();
    setTimeout(loop, interval);
  };
  await loop();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
