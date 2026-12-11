import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { encodeSwapExactIn, orderAddress, orderValue } from "@ch/adapters/minswap/build";
import {
  type BuiltTx,
  deserializeAddress,
  MeshWallet,
  mConStr0,
  output,
  scriptAddress,
  serializeAddressObj,
  spend,
  TxBuilder,
  YaciProvider,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork, waitForTx } from "./node.js";
import {
  AgentVault,
  createVault,
  launchVaultSettings,
  MINSWAP_V2_PREPROD_ORDER_SCRIPT,
  SUNDAE_V4_PREPROD_ORDER_SCRIPT,
} from "./vault.js";

// End-to-end test of the agent vault on a local Yaci devnet: the owner creates
// a vault with the agent as co-signer, the agent pays an allowed address, and
// every way of breaking the rules is rejected. Skips without a devnet or a
// built blueprint, like contract.integration.test.ts.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const ADA = 1_000_000;
const lovelace = (ada: number) => [{ unit: "lovelace", quantity: String(ada * ADA) }];
/** How a vault rule (a withdraw-0 script) rejecting a spend surfaces. */
const RULE_REJECTED = /withdrawal: script evaluation failed/;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Fund from the devnet faucet, retrying: the gift-card test runs alongside
 * this one, and the faucet refuses a top-up while another is in flight.
 */
async function topup(provider: YaciProvider, address: string, ada: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await provider.addressTopup(address, ada);
      return;
    } catch (error) {
      if (attempt >= 10) throw error;
      await wait(2000);
    }
  }
}

async function newWallet(provider: YaciProvider, fund: boolean) {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  if (fund) {
    await topup(provider, address, "10");
    await topup(provider, address, "1000");
    for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(address)).length < 2; i++) {
      await wait(1000);
    }
  }
  const keyHash = deserializeAddress(address).pubKeyHash;
  return { wallet, address, keyHash, words };
}

async function submit(provider: YaciProvider, built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  return built.txHash;
}

(canRun ? describe : describe.skip)("Agent vault on a Yaci devnet", () => {
  it("lets the agent pay allowed addresses only, within the daily limit", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const owner = await newWallet(provider, true);
    const agent = await newWallet(provider, true);
    const dex = await newWallet(provider, false); // stands in for a DEX order script
    const stranger = await newWallet(provider, false);

    const network = await resolveNetwork(
      {
        network: "preprod",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: owner.words,
      },
      provider,
    );
    const ownerInput = { provider, wallet: owner.wallet, network };

    // The owner publishes the member list, then creates the vault.
    const settings = await launchVaultSettings({ ...ownerInput, agentKeyHash: agent.keyHash });
    await submit(provider, settings.built);
    const created = await createVault({
      ...ownerInput,
      settingsSeed: settings.settingsSeed,
      agentKeyHash: agent.keyHash,
      rules: {
        allowed: [
          { kind: "key", hash: dex.keyHash },
          { kind: "key", hash: owner.keyHash },
          { kind: "script", hash: MINSWAP_V2_PREPROD_ORDER_SCRIPT },
          { kind: "script", hash: SUNDAE_V4_PREPROD_ORDER_SCRIPT },
        ],
        dailyLimitLovelace: 50 * ADA,
      },
    });
    await submit(provider, created.built);

    const asOwner = new AgentVault(ownerInput, created.deployment);
    const asAgent = new AgentVault({ provider, wallet: agent.wallet, network }, created.deployment);

    await submit(provider, await asOwner.deposit(lovelace(100)));

    // Allowed: the agent pays the DEX stand-in 20 ADA.
    await submit(provider, await asAgent.agentSpend([{ address: dex.address, amount: lovelace(20) }]));
    const dexUtxos = await provider.fetchAddressUTxOs(dex.address);
    expect(dexUtxos.some((u) => u.output.amount.some((a) => a.quantity === String(20 * ADA)))).toBe(true);

    // Rejected: a stranger, the agent itself, and going over the daily limit.
    await expect(
      asAgent.agentSpend([{ address: stranger.address, amount: lovelace(5) }]),
    ).rejects.toThrow(RULE_REJECTED);
    await expect(
      asAgent.agentSpend([{ address: agent.address, amount: lovelace(5) }]),
    ).rejects.toThrow(RULE_REJECTED);
    await expect(
      asAgent.agentSpend([{ address: dex.address, amount: lovelace(40) }]),
    ).rejects.toThrow(RULE_REJECTED);

    // A Minswap swap order paid from the vault, encoded by the adapter, with the
    // result and any refund going to the vault's inbox. 10 ADA in, plus the
    // batcher fee and deposit (14 ADA in all, 34 of the 50 ADA daily limit).
    const inbox = { paymentCredential: { kind: "script" as const, hash: asAgent.scripts.inboxHash }, stakeCredential: null };
    const order = (successReceiver: typeof inbox) =>
      encodeSwapExactIn({
        owner: owner.keyHash,
        successReceiver,
        refundReceiver: inbox,
        lpAsset: { policyId: "ab".repeat(28), assetNameHex: "cd".repeat(32) },
        direction: "a_to_b",
        amountIn: 10_000_000n,
        minimumReceived: 1n,
        onUnmet: "kill",
      });
    const orderPayout = (datum: object) => ({
      address: orderAddress(null, "preprod"),
      amount: orderValue({ unit: "lovelace", quantity: 10_000_000n }).map((a) => ({
        unit: a.unit,
        quantity: a.quantity.toString(),
      })),
      datum: { type: "JSON" as const, content: datum },
    });
    await submit(provider, await asAgent.agentSpend([orderPayout(order(inbox))]));

    // Rejected: an order whose result goes to the agent.
    const toAgent = { paymentCredential: { kind: "key" as const, hash: agent.keyHash }, stakeCredential: null };
    await expect(asAgent.agentSpend([orderPayout(order(toAgent))])).rejects.toThrow(RULE_REJECTED);

    // A SundaeSwap V4 order (Sundae SDK layout): owned by the owner, paying the
    // inbox. 5 ADA, 39 of the 50 ADA daily limit.
    const c = (constructor: number, fields: object[]) => ({ constructor, fields });
    const plutusAddress = (kind: 0 | 1, hash: string) => c(0, [c(kind, [{ bytes: hash }]), c(1, [])]);
    const sundaeOrder = (destination: object) =>
      c(0, [
        c(0, [{ bytes: owner.keyHash }]),
        c(0, [destination, c(0, [c(0, [])])]),
        { int: 1_000_000 },
        { int: 1 },
        { bytes: "" },
        { list: [] },
        c(0, []),
      ]);
    const sundaePayout = (destination: object) => ({
      address: serializeAddressObj(scriptAddress(SUNDAE_V4_PREPROD_ORDER_SCRIPT), 0),
      amount: lovelace(5),
      datum: { type: "JSON" as const, content: sundaeOrder(destination) },
    });
    await submit(
      provider,
      await asAgent.agentSpend([sundaePayout(plutusAddress(1, asAgent.scripts.inboxHash))]),
    );
    await expect(
      asAgent.agentSpend([sundaePayout(plutusAddress(0, agent.keyHash))]),
    ).rejects.toThrow(RULE_REJECTED);

    // Minswap pays a result into the inbox (simulated: a plain 7 ADA payment).
    const pay = await new TxBuilder({ network, provider }).build(
      [output({ address: asAgent.scripts.inboxAddress, value: lovelace(7) })],
      { payer: owner.wallet },
    );
    await submit(provider, pay);
    expect(await asAgent.fetchInbox()).toHaveLength(1);

    // Rejected: the agent takes the inbox for itself.
    const [stuck] = await asAgent.fetchInbox();
    await expect(
      new TxBuilder({ network, provider }).build(
        [spend.plutus({ utxo: stuck!, script: asAgent.scripts.inbox, redeemer: { data: mConStr0([]) } })],
        { payer: agent.wallet },
      ),
    ).rejects.toThrow(/script evaluation failed/);

    // The agent sweeps the inbox into the vault.
    const beforeSweep = await asAgent.fetch();
    const sweep = await asAgent.sweepInbox();
    expect(sweep).not.toBeNull();
    await submit(provider, sweep!);
    const lovelaceOf = (u: Awaited<ReturnType<typeof asAgent.fetch>>) =>
      Number(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0);
    expect(lovelaceOf(await asAgent.fetch()) - lovelaceOf(beforeSweep)).toBe(7 * ADA);
    expect(await asAgent.fetchInbox()).toHaveLength(0);

    // The owner closes the vault and gets the rest back.
    const before = await provider.fetchAddressUTxOs(owner.address);
    await submit(provider, await asOwner.close());
    const after = await provider.fetchAddressUTxOs(owner.address);
    const total = (us: typeof before) =>
      us.reduce(
        (s, u) => s + Number(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0),
        0,
      );
    expect(total(after) - total(before)).toBeGreaterThan(65 * ADA);
    await expect(asOwner.fetch()).rejects.toThrow();
  }, 900_000);
});
