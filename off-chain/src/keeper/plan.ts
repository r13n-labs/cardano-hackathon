import { gapBps, minimumReceived, quoteExactIn, spotPrice } from "@ch/adapters/amm";

// What the keeper decides on each tick, as pure functions of two pool
// snapshots and a rule. No chain access here, so it is tested on its own.

export type Venue = "minswap" | "sundae";

/** One pool of the watched pair (ADA / token) at one moment. */
export type PoolSnapshot = {
  venue: Venue;
  reserveAda: bigint;
  reserveToken: bigint;
  /** Swap fee on the input, in basis points. */
  feeBps: bigint;
  /** Minswap only: the LP asset an order names to address this pool. */
  lpAsset?: { policyId: string; assetNameHex: string };
};

/** An arbitrage automation: act when the two venues' prices differ enough. */
export type ArbRule = {
  id: string;
  /** What the user asked for, in their words. */
  text: string;
  enabled: boolean;
  /** Smallest price gap that triggers a trade, in basis points (100 = 1%). */
  minGapBps: number;
  /** ADA spent on the buy leg, in lovelace. */
  tradeLovelace: number;
  /** Slippage allowed on each leg, in basis points. */
  slippageBps: number;
  /** Smallest expected profit (before batcher fees) worth trading, in lovelace. */
  minProfitLovelace: number;
  /** Quiet time after a trade, in ms. */
  cooldownMs: number;
  lastFiredAt?: number;
};

export type ArbPlan = {
  gapBps: number;
  /** Buy the token with ADA where it is cheap. */
  buy: { venue: Venue; adaIn: bigint; tokenOut: bigint; minTokenOut: bigint };
  /** Sell the same amount of token for ADA where it is dear. */
  sell: { venue: Venue; tokenIn: bigint; adaOut: bigint; minAdaOut: bigint };
  /** ADA back minus ADA spent, before batcher fees. */
  expectedProfitLovelace: bigint;
};

export type Decision = { kind: "trade"; plan: ArbPlan } | { kind: "skip"; reason: string; gapBps?: number };

/** Price of the token in ADA at `b` against `a`, in basis points (positive when `b` is dearer). */
export function priceGapBps(a: PoolSnapshot, b: PoolSnapshot): number {
  return Number(gapBps(spotPrice(a.reserveAda, a.reserveToken), spotPrice(b.reserveAda, b.reserveToken)));
}

/** Decide whether `rule` trades between pools `a` and `b` at time `now`. */
export function decide(a: PoolSnapshot, b: PoolSnapshot, rule: ArbRule, now: number): Decision {
  if (!rule.enabled) return { kind: "skip", reason: "rule is paused" };
  const gap = priceGapBps(a, b);
  if (rule.lastFiredAt !== undefined && now - rule.lastFiredAt < rule.cooldownMs) {
    return { kind: "skip", reason: "cooling down after the last trade", gapBps: gap };
  }
  if (Math.abs(gap) < rule.minGapBps) {
    return { kind: "skip", reason: "gap below the rule's minimum", gapBps: gap };
  }
  const [cheap, dear] = gap > 0 ? [a, b] : [b, a];
  const adaIn = BigInt(rule.tradeLovelace);
  const bought = quoteExactIn(cheap.reserveAda, cheap.reserveToken, adaIn, cheap.feeBps);
  const sold = quoteExactIn(dear.reserveToken, dear.reserveAda, bought.amountOut, dear.feeBps);
  const profit = sold.amountOut - adaIn;
  if (profit < BigInt(rule.minProfitLovelace)) {
    return { kind: "skip", reason: "expected profit too small after price impact", gapBps: gap };
  }
  const slippage = BigInt(rule.slippageBps);
  return {
    kind: "trade",
    plan: {
      gapBps: gap,
      buy: {
        venue: cheap.venue,
        adaIn,
        tokenOut: bought.amountOut,
        minTokenOut: minimumReceived(bought.amountOut, slippage),
      },
      sell: {
        venue: dear.venue,
        tokenIn: bought.amountOut,
        adaOut: sold.amountOut,
        minAdaOut: minimumReceived(sold.amountOut, slippage),
      },
      expectedProfitLovelace: profit,
    },
  };
}
