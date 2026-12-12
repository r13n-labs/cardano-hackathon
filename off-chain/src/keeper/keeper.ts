import { existsSync, readFileSync, writeFileSync } from "node:fs";

import type { BuiltTx } from "@meshsdk/core";

import type { AgentVault } from "../vault.js";
import { arbPayouts, type OrderContext } from "./orders.js";
import { type ArbRule, decide, type PoolSnapshot, spotAdaPerToken, type Venue } from "./plan.js";
import type { PriceSource } from "./sources.js";

// The keeper: on every tick it sweeps the vault's inbox, reads both pools,
// checks every rule, and when one fires pays both legs of the arbitrage from
// the vault as the agent. The vault's on-chain rules still apply to each
// spend. Everything it does lands in the activity log the UI reads.

export type Activity = {
  at: number;
  kind: "check" | "trade" | "sweep" | "error";
  message: string;
  ruleId?: string;
  gapBps?: number;
  txHash?: string;
};

export type KeeperState = { rules: ArbRule[]; activity: Activity[] };

const MAX_ACTIVITY = 500;

/** Rules and activity, kept in memory and optionally in a JSON file. */
export class KeeperStore {
  private state: KeeperState = { rules: [], activity: [] };

  constructor(private readonly path?: string) {
    if (path && existsSync(path)) this.state = JSON.parse(readFileSync(path, "utf-8")) as KeeperState;
  }

  get rules(): ArbRule[] {
    return this.state.rules;
  }

  activity(limit = 100): Activity[] {
    return this.state.activity.slice(-limit).reverse();
  }

  upsertRule(rule: ArbRule): void {
    this.state.rules = [...this.state.rules.filter((r) => r.id !== rule.id), rule];
    this.save();
  }

  removeRule(id: string): boolean {
    const before = this.state.rules.length;
    this.state.rules = this.state.rules.filter((r) => r.id !== id);
    this.save();
    return this.state.rules.length < before;
  }

  log(entry: Activity): void {
    this.state.activity = [...this.state.activity, entry].slice(-MAX_ACTIVITY);
    this.save();
  }

  private save(): void {
    if (this.path) writeFileSync(this.path, `${JSON.stringify(this.state, null, 2)}\n`);
  }
}

/** The latest prices the keeper read, for the UI. */
export type Market = {
  at: number;
  pools: Record<Venue, PoolSnapshot>;
  /** ADA per token at each venue. */
  prices: Record<Venue, number>;
  /** Sundae's price against Minswap's, in basis points. */
  gapBps: number;
};

export type KeeperOptions = {
  /** The vault, opened with the agent's wallet. */
  vault: AgentVault;
  sources: { minswap: PriceSource; sundae: PriceSource };
  store: KeeperStore;
  orders: Omit<OrderContext, "inboxHash">;
  /** Sign, submit and wait for a transaction; returns its hash. */
  submit: (built: BuiltTx) => Promise<string>;
  /**
   * Whether a trade's DEX orders are all filled or cancelled. When given, no
   * new trade goes out while the last one's orders are still open.
   */
  ordersSettled?: (txHash: string) => Promise<boolean>;
  now?: () => number;
};

export class Keeper {
  market: Market | null = null;
  private running = false;

  constructor(private readonly opts: KeeperOptions) {}

  /** The vault the keeper trades from (for status reads). */
  get vaultHandle(): AgentVault {
    return this.opts.vault;
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  /** One pass: sweep, read prices, check each rule, trade at most once. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.sweep();
      await this.readMarket();
      for (const rule of this.opts.store.rules) {
        if (await this.check(rule)) break;
      }
    } catch (error) {
      this.opts.store.log({ at: this.now(), kind: "error", message: String((error as Error).message ?? error) });
    } finally {
      this.running = false;
    }
  }

  private async sweep(): Promise<void> {
    const built = await this.opts.vault.sweepInbox();
    if (built === null) return;
    const txHash = await this.opts.submit(built);
    this.opts.store.log({ at: this.now(), kind: "sweep", message: "Moved DEX results from the inbox into the vault", txHash });
  }

  private async readMarket(): Promise<void> {
    const [minswap, sundae] = await Promise.all([
      this.opts.sources.minswap.read(),
      this.opts.sources.sundae.read(),
    ]);
    const price = (p: PoolSnapshot) => {
      const spot = spotAdaPerToken(p);
      return Number(spot.numerator) / Number(spot.denominator);
    };
    this.market = {
      at: this.now(),
      pools: { minswap, sundae },
      prices: { minswap: price(minswap), sundae: price(sundae) },
      gapBps: Math.round(((price(sundae) - price(minswap)) / price(minswap)) * 10_000),
    };
  }

  /** Check one rule; returns true when it traded. */
  private async check(rule: ArbRule): Promise<boolean> {
    const market = this.market!;
    const decision = decide(market.pools.minswap, market.pools.sundae, rule, this.now());
    if (decision.kind === "skip") {
      this.opts.store.log({
        at: this.now(),
        kind: "check",
        ruleId: rule.id,
        gapBps: decision.gapBps,
        message: `No trade: ${decision.reason}`,
      });
      return false;
    }
    const { plan } = decision;
    // One open trade at a time: wait for the last one's orders to settle.
    const lastTrade = this.opts.store.activity(MAX_ACTIVITY).find((a) => a.kind === "trade" && a.txHash);
    if (lastTrade?.txHash && this.opts.ordersSettled && !(await this.opts.ordersSettled(lastTrade.txHash))) {
      this.opts.store.log({
        at: this.now(),
        kind: "check",
        ruleId: rule.id,
        gapBps: plan.gapBps,
        message: "No trade: the last trade's orders are still open",
      });
      return false;
    }
    // The sell leg sells tokens the vault already holds.
    const vaultUtxo = await this.opts.vault.fetch();
    const held = BigInt(
      vaultUtxo.output.amount.find((a) => a.unit === this.opts.orders.tokenUnit)?.quantity ?? "0",
    );
    if (held < plan.sell.tokenIn) {
      this.opts.store.log({
        at: this.now(),
        kind: "check",
        ruleId: rule.id,
        gapBps: plan.gapBps,
        message: `No trade: the vault holds ${held} of the token and the sell leg needs ${plan.sell.tokenIn}`,
      });
      return false;
    }
    const payouts = arbPayouts(plan, market.pools, {
      ...this.opts.orders,
      inboxHash: this.opts.vault.scripts.inboxHash,
    });
    const txHash = await this.opts.submit(await this.opts.vault.agentSpend(payouts));
    this.opts.store.upsertRule({ ...rule, lastFiredAt: this.now() });
    const ada = (l: bigint) => (Number(l) / 1e6).toFixed(2);
    this.opts.store.log({
      at: this.now(),
      kind: "trade",
      ruleId: rule.id,
      gapBps: plan.gapBps,
      txHash,
      message:
        `Gap ${(plan.gapBps / 100).toFixed(2)}%: buy on ${plan.buy.venue} with ${ada(plan.buy.adaIn)} ADA, ` +
        `sell on ${plan.sell.venue}, expected +${ada(plan.expectedProfitLovelace)} ADA before batcher fees`,
    });
    return true;
  }
}
