import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, deserializeAddress, MeshWallet, type YaciProvider } from "@meshsdk/core";

import { hasBundledBlueprint } from "./chain.js";
import { waitForTx } from "./node.js";

// Shared helpers for the devnet integration tests (a local Yaci devnet with a
// faucet). Not part of the library build.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

export const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
export const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
export const canRun = indexerUrl !== "" && hasBundledBlueprint();

export const ADA = 1_000_000;
export const lovelace = (ada: number) => [{ unit: "lovelace", quantity: String(ada * ADA) }];
/** How a vault rule (a withdraw-0 script) rejecting a spend surfaces. */
export const RULE_REJECTED = /withdrawal: script evaluation failed/;
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Fund from the devnet faucet, retrying: the faucet refuses a top-up while
 * another is in flight.
 */
export async function topup(provider: YaciProvider, address: string, ada: string): Promise<void> {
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

export async function newWallet(provider: YaciProvider, fund: boolean) {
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

export async function submit(provider: YaciProvider, built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  return built.txHash;
}
