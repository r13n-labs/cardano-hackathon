import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { BuiltTx, NetworkInput, TxWallet } from "@meshsdk/core";

import type { ChainProvider } from "../chain.js";
import { AgentVault, type VaultDeployment } from "../vault.js";
import { Keeper, type Market } from "./keeper.js";
import type { PriceSource } from "./sources.js";
import { KeeperStore } from "./store.js";

// Every user's vault and its keeper. A vault is saved per owner key hash in
// `<dir>/<ownerKeyHash>.json`, its rules and activity in
// `<dir>/<ownerKeyHash>.keeper.json`. All keepers share the price readers and
// the agent's key: every vault names the same agent as co-signer.

export class VaultRegistry {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  all(): VaultDeployment[] {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith(".json") && !f.endsWith(".keeper.json"))
      .map((f) => JSON.parse(readFileSync(join(this.dir, f), "utf-8")) as VaultDeployment);
  }

  get(ownerKeyHash: string): VaultDeployment | null {
    const path = join(this.dir, `${ownerKeyHash}.json`);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as VaultDeployment) : null;
  }

  save(deployment: VaultDeployment): void {
    writeFileSync(join(this.dir, `${deployment.ownerKeyHash}.json`), `${JSON.stringify(deployment, null, 2)}\n`);
  }

  /** Keep a closed vault's record, renamed so it no longer loads. */
  archive(ownerKeyHash: string): void {
    const path = join(this.dir, `${ownerKeyHash}.json`);
    if (existsSync(path)) renameSync(path, join(this.dir, `${ownerKeyHash}.closed-${Date.now()}.json.bak`));
  }

  storePath(ownerKeyHash: string): string {
    return join(this.dir, `${ownerKeyHash}.keeper.json`);
  }
}

export type HubOptions = {
  registry: VaultRegistry;
  provider: ChainProvider;
  network: NetworkInput;
  /** The agent's wallet: co-signs every vault's trades and pays their fees. */
  agent: TxWallet;
  agentKeyHash: string;
  sources: { minswap: PriceSource; sundae: PriceSource };
  tokenUnit: string;
  networkId: 0 | 1;
  submit: (built: BuiltTx) => Promise<string>;
  ordersSettled?: (txHash: string) => Promise<boolean>;
};

type Entry = { deployment: VaultDeployment; vault: AgentVault; store: KeeperStore; keeper: Keeper };

export class KeeperHub {
  private readonly entries = new Map<string, Entry>();

  constructor(readonly opts: HubOptions) {
    for (const deployment of opts.registry.all()) this.attach(deployment);
  }

  /** Register a new vault (after its creation landed) and start its keeper. */
  add(deployment: VaultDeployment): void {
    this.opts.registry.save(deployment);
    this.attach(deployment);
  }

  /** Stop a closed vault's keeper and archive its file. */
  remove(ownerKeyHash: string): void {
    this.entries.delete(ownerKeyHash);
    this.opts.registry.archive(ownerKeyHash);
  }

  get(ownerKeyHash: string): Entry | undefined {
    return this.entries.get(ownerKeyHash);
  }

  /** The latest prices any keeper read. */
  get market(): Market | null {
    let latest: Market | null = null;
    for (const { keeper } of this.entries.values()) {
      if (keeper.market && (!latest || keeper.market.at > latest.at)) latest = keeper.market;
    }
    return latest;
  }

  /** One pass over every vault: sweep its inbox, check its rules. */
  async tickAll(): Promise<void> {
    for (const { keeper } of this.entries.values()) await keeper.tick();
  }

  private attach(deployment: VaultDeployment): void {
    if (deployment.agentKeyHash !== this.opts.agentKeyHash) return; // another agent's vault
    const vault = new AgentVault(
      { provider: this.opts.provider, wallet: this.opts.agent, network: this.opts.network },
      deployment,
    );
    const store = new KeeperStore(this.opts.registry.storePath(deployment.ownerKeyHash));
    const keeper = new Keeper({
      vault,
      sources: this.opts.sources,
      store,
      orders: { ownerKeyHash: deployment.ownerKeyHash, tokenUnit: this.opts.tokenUnit, networkId: this.opts.networkId },
      submit: this.opts.submit,
      ...(this.opts.ordersSettled ? { ordersSettled: this.opts.ordersSettled } : {}),
    });
    this.entries.set(deployment.ownerKeyHash, { deployment, vault, store, keeper });
  }
}
