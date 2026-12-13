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

const VENUE: Record<Venue, string> = { minswap: "Minswap", sundae: "SundaeSwap" };

/** The readable name of a token unit (policy id + hex name), e.g. "tUSD". */
function tokenLabel(unit: string): string {
  const name = Buffer.from(unit.slice(56), "hex").toString("utf8");
  return /^[\x20-\x7e]+$/.test(name) ? name : "the token";
}

function outRef(utxo: { input: { txHash: string; outputIndex: number } }): string {
  return `${utxo.input.txHash}#${utxo.input.outputIndex}`;
}

/** An error's message with its causes (the ledger's or provider's own reason), short enough for the log. */
function errorMessage(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current !== undefined && current !== null && depth < 4; depth++) {
    const text =
      current instanceof Error ? current.message : typeof current === "string" ? current : JSON.stringify(current);
    if (text && !parts.includes(text)) parts.push(text);
    current = current instanceof Error ? (current as Error & { cause?: unknown }).cause : undefined;
  }
  return parts.join(" | cause: ").slice(0, 1500);
}

export class Keeper {
  market: Market | null = null;
  private running = false;

  /** Vault UTxOs (txHash#index) this keeper's own transactions spent, newest last. */
  private spentVault: string[] = [];

  constructor(private readonly opts: KeeperOptions) {}

  private markSpent(ref: string): void {
    this.spentVault = [...this.spentVault, ref].slice(-20);
  }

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
      // Every keeper transaction spends the vault's one UTxO. The provider answers from several indexers that can
      // trail each other by seconds, so it may still show a vault UTxO this keeper already spent: anything built
      // from that view would be refused. Wait for a fresh view instead.
      const vaultRef = outRef(await this.opts.vault.fetch());
      if (this.spentVault.includes(vaultRef)) {
        await this.readMarket();
        return;
      }
      const swept = await this.sweep();
      await this.readMarket();
      if (swept) {
        this.markSpent(vaultRef);
        return; // one transaction per tick
      }
      for (const rule of this.opts.store.rules) {
        if (await this.check(rule)) {
          this.markSpent(vaultRef);
          break;
        }
      }
    } catch (error) {
      const message = errorMessage(error);
      // Refused for spending inputs that are already spent: the view was stale, nothing was spent. Not a failure.
      if (/BadInputsUTxO|All inputs are spent/.test(message)) {
        this.opts.store.log({
          at: this.now(),
          kind: "check",
          message: "Chain data was a few seconds behind, so the network turned this transaction down. Nothing was spent; trying again shortly",
        });
      } else {
        this.opts.store.log({ at: this.now(), kind: "error", message });
      }
    } finally {
      this.running = false;
    }
  }

  /** Sweeps the inbox into the vault; returns whether it submitted a sweep. */
  private async sweep(): Promise<boolean> {
    const built = await this.opts.vault.sweepInbox();
    if (built === null) return false;
    const txHash = await this.opts.submit(built);
    this.opts.store.log({ at: this.now(), kind: "sweep", message: "Collected what the exchanges paid out and put it in your vault", txHash });
    return true;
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
        message: decision.reason,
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
        message: "Waiting for the exchanges to finish the last trade",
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
        message: `Not enough ${tokenLabel(this.opts.orders.tokenUnit)} in the vault to sell: it has ${(Number(held) / 1e6).toFixed(2)}, the trade needs ${(Number(plan.sell.tokenIn) / 1e6).toFixed(2)}`,
      });
      return false;
    }
    const payouts = arbPayouts(plan, market.pools, {
      ...this.opts.orders,
      inboxHash: this.opts.vault.scripts.inboxHash,
    });
    const outflow = payouts.flatMap((p) => p.amount).reduce((sum, a) => sum + (a.unit === "lovelace" ? Number(a.quantity) : 0), 0);
    const left = this.opts.vault.leftThisPeriod(vaultUtxo, this.now());
    if (outflow > left) {
      this.opts.store.log({
        at: this.now(),
        kind: "check",
        ruleId: rule.id,
        gapBps: plan.gapBps,
        message: `Daily limit: ${(left / 1e6).toFixed(2)} ADA left today, the trade needs ${(outflow / 1e6).toFixed(2)} with the exchanges' fees and deposits`,
      });
      return false;
    }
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
        `Bought ${tokenLabel(this.opts.orders.tokenUnit)} on ${VENUE[plan.buy.venue]} with ${ada(plan.buy.adaIn)} ADA and ` +
        `sold it on ${VENUE[plan.sell.venue]}. Prices differed by ${(Math.abs(plan.gapBps) / 100).toFixed(2)}%; ` +
        `expected +${ada(plan.expectedProfitLovelace)} ADA before the exchanges' fees`,
    });
    return true;
  }
}
