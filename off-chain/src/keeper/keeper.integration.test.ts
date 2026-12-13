import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { output, scriptAddress, serializeAddressObj, TxBuilder, YaciProvider } from "@meshsdk/core";
import { orderAddress } from "@ch/adapters/minswap/build";
import { describe, expect, it } from "vitest";

import { resolveNetwork, waitForTx } from "../node.js";
import { ADA, adminUrl, canRun, indexerUrl, lovelace, newWallet, submit } from "../testing.js";
import { mintTusd, tusdAssetUnit } from "../tusd.js";
import {
  AgentVault,
  createVault,
  launchVaultSettings,
  MINSWAP_V2_PREPROD_ORDER_SCRIPT,
  SUNDAE_V4_PREPROD_ORDER_SCRIPT,
} from "../vault.js";
import { KeeperHub, VaultRegistry } from "./hub.js";
import { createKeeperServer, ruleFromRequest } from "./server.js";
import { FakePriceSource } from "./sources.js";
import { TxApi } from "./txapi.js";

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
    // The hub runs one keeper per registered vault, signing as the agent.
    const hub = new KeeperHub({
      registry: new VaultRegistry(mkdtempSync(join(tmpdir(), "vaults-"))),
      provider,
      network,
      agent: agent.wallet,
      agentKeyHash: agent.keyHash,
      sources,
      tokenUnit: tusd,
      networkId: 0,
      submit: (built) => submit(provider, built),
    });
    hub.add(created.deployment);
    const { keeper, store, vault } = hub.get(owner.keyHash)!;
    store.upsertRule(ruleFromRequest({ text: "arb ADA/tUSD over 1%", minGapPct: 1, tradeAda: 100, cooldownSec: 600 }, "r1"));

    // 1. Same price: a check, no trade.
    await keeper.tick();
    expect(store.activity(1)[0]).toMatchObject({ kind: "check", message: "Prices are too close to trade" });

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
    expect(store.activity(1)[0]).toMatchObject({ kind: "check", message: "Waiting a moment after the last trade" });

    // 4. A DEX pays a result into the inbox; the next tick sweeps it.
    const pay = await new TxBuilder({ network, provider }).build(
      [output({ address: vault.scripts.inboxAddress, value: lovelace(6) })],
      { payer: owner.wallet },
    );
    await submit(provider, pay);
    await keeper.tick();
    expect(store.activity(10).some((a) => a.kind === "sweep")).toBe(true);
    expect(await vault.fetchInbox()).toHaveLength(0);

    // 5. The API, addressed by the owner's wallet address.
    const server = createKeeperServer({ hub, txApi: new TxApi(hub), fakes: sources, tokenUnit: tusd }).listen(0);
    try {
      const base = `http://localhost:${(server.address() as AddressInfo).port}`;
      const json = async (path: string, init?: RequestInit) => (await fetch(`${base}${path}`, init)).json();
      const post = (path: string, body: unknown) =>
        fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

      const status = (await json(`/vaults/${owner.address}`)) as { vault: { ada: number; token: number } };
      expect(status.vault.ada).toBeGreaterThan(300);
      expect(status.vault.token).toBeLessThan(2_000);
      expect(await json(`/vaults/${agent.address}`)).toEqual({ vault: null });

      expect((await post(`/vaults/${owner.address}/rules`, { text: "watch the gap over 2%", minGapPct: 2 })).status).toBe(201);
      expect(((await json(`/vaults/${owner.address}/rules`)) as unknown[]).length).toBe(2);
      // The log holds four entries by now (check, trade, check, sweep): `limit` returns the newest three.
      expect(((await json(`/vaults/${owner.address}/activity?limit=3`)) as unknown[]).length).toBe(3);

      // A deposit built from the owner's address alone, signed by the owner's
      // wallet as a browser wallet would, then submitted.
      const before = status.vault.ada;
      const unsigned = (await (await post("/tx/vault/deposit", { owner: owner.address, ada: 7 })).json()) as {
        tx: string;
      };
      const signed = await owner.wallet.signTx(unsigned.tx, true);
      const txHash = await provider.submitTx(signed);
      await waitForTx(provider, txHash);
      const after = (await json(`/vaults/${owner.address}`)) as { vault: { ada: number } };
      expect(after.vault.ada).toBeCloseTo(before + 7, 5);

      // 6. A new user creates and closes a vault the way the web app does: the
      // API builds each transaction from their address, the wallet returns only
      // its witness set (CIP-30 signTx), and /tx/submit adds it and sends it.
      const user = await newWallet(provider, true);
      const signAndSubmit = async (tx: string) => {
        const witnessSet = await user.wallet.signTx(tx, true, false);
        const res = (await (await post("/tx/submit", { tx, witnessSet })).json()) as { txHash: string };
        await waitForTx(provider, res.txHash);
        return res.txHash;
      };
      const members = (await (await post("/tx/vault/create", { owner: user.address, dailyLimitAda: 50 })).json()) as {
        step: string;
        tx: string;
      };
      expect(members.step).toBe("members");
      await signAndSubmit(members.tx);
      let step: { step?: string; tx?: string } = {};
      for (let i = 0; i < 30 && step.step !== "vault"; i++) {
        const res = await post("/tx/vault/create", { owner: user.address, dailyLimitAda: 50 });
        if (res.status === 200) step = (await res.json()) as typeof step;
        else await new Promise((r) => setTimeout(r, 2000));
      }
      expect(step.step).toBe("vault");
      await signAndSubmit(step.tx!);
      let mine: { vault: { dailyLimitAda: number } | null } = { vault: null };
      for (let i = 0; i < 30 && mine.vault === null; i++) {
        mine = (await json(`/vaults/${user.address}`)) as typeof mine;
        if (mine.vault === null) await new Promise((r) => setTimeout(r, 2000));
      }
      expect(mine.vault?.dailyLimitAda).toBe(50);

      const closing = (await (await post("/tx/vault/close", { owner: user.address })).json()) as { tx: string };
      await signAndSubmit(closing.tx);
      for (let i = 0; i < 30 && mine.vault !== null; i++) {
        mine = (await json(`/vaults/${user.address}`)) as typeof mine;
        if (mine.vault !== null) await new Promise((r) => setTimeout(r, 2000));
      }
      expect(mine.vault).toBeNull();
    } finally {
      server.close();
    }
  }, 900_000);
});
