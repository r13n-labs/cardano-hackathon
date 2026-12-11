import type { AddressInfo } from "node:net";

import { output, scriptAddress, serializeAddressObj, TxBuilder, YaciProvider } from "@meshsdk/core";
import { orderAddress } from "@ch/adapters/minswap/build";
import { describe, expect, it } from "vitest";

import { resolveNetwork } from "../node.js";
import { ADA, adminUrl, canRun, indexerUrl, lovelace, newWallet, submit } from "../testing.js";
import { mintTusd, tusdAssetUnit } from "../tusd.js";
import {
  AgentVault,
  createVault,
  launchVaultSettings,
  MINSWAP_V2_PREPROD_ORDER_SCRIPT,
  SUNDAE_V4_PREPROD_ORDER_SCRIPT,
} from "../vault.js";
import { Keeper, KeeperStore } from "./keeper.js";
import { createKeeperServer, ruleFromRequest } from "./server.js";
import { FakePriceSource } from "./sources.js";

// The keeper against a real vault on a local Yaci devnet, with fake prices:
// no trade while the pools agree, both arbitrage legs paid from the vault in
// one transaction once Sundae is 3% dearer, quiet during the cooldown, and the
// inbox swept on the next tick. The API serves the result.

(canRun ? describe : describe.skip)("Keeper on a Yaci devnet", () => {
  it("trades the gap from the vault, cools down, and sweeps the inbox", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const owner = await newWallet(provider, true);
    const agent = await newWallet(provider, true);
    const network = await resolveNetwork(
      { network: "preprod", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: owner.words },
      provider,
    );
    const ownerInput = { provider, wallet: owner.wallet, network };
    const tusd = tusdAssetUnit();

    // A vault holding 500 ADA and 2,000 tUSD; the agent may send to both DEXes.
    const settings = await launchVaultSettings({ ...ownerInput, agentKeyHash: agent.keyHash });
    await submit(provider, settings.built);
    const created = await createVault({
      ...ownerInput,
      settingsSeed: settings.settingsSeed,
      agentKeyHash: agent.keyHash,
      rules: {
        allowed: [
          { kind: "key", hash: owner.keyHash },
          { kind: "script", hash: MINSWAP_V2_PREPROD_ORDER_SCRIPT },
          { kind: "script", hash: SUNDAE_V4_PREPROD_ORDER_SCRIPT },
        ],
        dailyLimitLovelace: 1_000 * ADA,
      },
    });
    await submit(provider, created.built);
    const asOwner = new AgentVault(ownerInput, created.deployment);
    await submit(provider, await mintTusd({ ...ownerInput, amount: 2_000n }));
    await submit(
      provider,
      await asOwner.deposit([...lovelace(500), { unit: tusd, quantity: String(2_000 * ADA) }]),
    );

    // Two fake pools at the same price.
    const base = { reserveAda: 20_000n * 1_000_000n, reserveToken: 10_000n * 1_000_000n, feeBps: 30n };
    const sources = {
      minswap: new FakePriceSource({
        ...base,
        venue: "minswap",
        lpAsset: { policyId: "d6aae2059baee188f74917493cf7637e679cd219bdfbbf4dcbeb1d0b", assetNameHex: "00".repeat(32) },
      }),
      sundae: new FakePriceSource({ ...base, venue: "sundae" }),
    };
    const store = new KeeperStore();
    store.upsertRule(ruleFromRequest({ text: "arb ADA/tUSD over 1%", minGapPct: 1, tradeAda: 100, cooldownSec: 600 }, "r1"));
    const vault = new AgentVault({ provider, wallet: agent.wallet, network }, created.deployment);
    const keeper = new Keeper({
      vault,
      sources,
      store,
      orders: { ownerKeyHash: owner.keyHash, tokenUnit: tusd, networkId: 0 },
      submit: (built) => submit(provider, built),
    });

    // 1. Same price: a check, no trade.
    await keeper.tick();
    expect(store.activity(1)[0]).toMatchObject({ kind: "check", message: "No trade: gap below the rule's minimum" });

    // 2. Sundae 3% dearer: one transaction pays a Minswap buy and a Sundae sell.
    sources.sundae.push(300);
    await keeper.tick();
    const trade = store.activity(1)[0]!;
    expect(trade).toMatchObject({ kind: "trade", ruleId: "r1" });
    const outs = await provider.fetchUTxOs(trade.txHash!);
    const minswapOrder = outs.find((u) => u.output.address === orderAddress(null, "preprod"));
    const sundaeOrder = outs.find(
      (u) => u.output.address === serializeAddressObj(scriptAddress(SUNDAE_V4_PREPROD_ORDER_SCRIPT), 0),
    );
    expect(Number(minswapOrder?.output.amount.find((a) => a.unit === "lovelace")?.quantity)).toBe(104 * ADA);
    expect(sundaeOrder?.output.amount.some((a) => a.unit === tusd)).toBe(true);

    // 3. Straight away again: cooling down.
    await keeper.tick();
    expect(store.activity(1)[0]).toMatchObject({ kind: "check", message: "No trade: cooling down after the last trade" });

    // 4. A DEX pays a result into the inbox; the next tick sweeps it.
    const pay = await new TxBuilder({ network, provider }).build(
      [output({ address: vault.scripts.inboxAddress, value: lovelace(6) })],
      { payer: owner.wallet },
    );
    await submit(provider, pay);
    await keeper.tick();
    expect(store.activity(10).some((a) => a.kind === "sweep")).toBe(true);
    expect(await vault.fetchInbox()).toHaveLength(0);

    // 5. The API.
    const server = createKeeperServer({ keeper, store, fakes: sources, tokenUnit: tusd }).listen(0);
    try {
      const base = `http://localhost:${(server.address() as AddressInfo).port}`;
      const status = (await (await fetch(`${base}/status`)).json()) as { vault: { ada: number; token: number } };
      expect(status.vault.ada).toBeGreaterThan(300);
      expect(status.vault.token).toBeLessThan(2_000);
      const created = await fetch(`${base}/rules`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "watch the gap over 2%", minGapPct: 2 }),
      });
      expect(created.status).toBe(201);
      expect(((await (await fetch(`${base}/rules`)).json()) as unknown[]).length).toBe(2);
      expect(((await (await fetch(`${base}/activity?limit=5`)).json()) as unknown[]).length).toBe(5);
    } finally {
      server.close();
    }
  }, 900_000);
});
