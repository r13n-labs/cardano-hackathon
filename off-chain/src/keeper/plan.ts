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
  /**
   * Set for a constant-sum pool (e.g. Sundae V4 `constant_sum`): it trades at
   * this fixed price, token per ADA as a fraction, whatever its reserves, until
   * one side runs out. Without it the pool is constant product.
   */
  fixedTokenPerAda?: { numerator: bigint; denominator: bigint };
};

const FEE_DENOMINATOR = 10_000n;

/** ADA per token at the pool's current price, as a fraction. */
export function spotAdaPerToken(pool: PoolSnapshot): { numerator: bigint; denominator: bigint } {
  if (pool.fixedTokenPerAda) {
    return { numerator: pool.fixedTokenPerAda.denominator, denominator: pool.fixedTokenPerAda.numerator };
  }
  return spotPrice(pool.reserveAda, pool.reserveToken);
}

/** Output of selling `amountIn` of ADA (`"buy"`: get token) or of token (`"sell"`: get ADA). */
export function quote(pool: PoolSnapshot, side: "buy" | "sell", amountIn: bigint): bigint {
  if (!pool.fixedTokenPerAda) {
    return side === "buy"
      ? quoteExactIn(pool.reserveAda, pool.reserveToken, amountIn, pool.feeBps).amountOut
      : quoteExactIn(pool.reserveToken, pool.reserveAda, amountIn, pool.feeBps).amountOut;
  }
  const { numerator, denominator } = pool.fixedTokenPerAda;
  const afterFee = (amountIn * (FEE_DENOMINATOR - pool.feeBps)) / FEE_DENOMINATOR;
  const out = side === "buy" ? (afterFee * numerator) / denominator : (afterFee * denominator) / numerator;
  const available = side === "buy" ? pool.reserveToken : pool.reserveAda;
  return out > available ? available : out;
}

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
  return Number(gapBps(spotAdaPerToken(a), spotAdaPerToken(b)));
}

/** Decide whether `rule` trades between pools `a` and `b` at time `now`. */
export function decide(a: PoolSnapshot, b: PoolSnapshot, rule: ArbRule, now: number): Decision {
  if (!rule.enabled) return { kind: "skip", reason: "The rule is off" };
  const gap = priceGapBps(a, b);
  if (rule.lastFiredAt !== undefined && now - rule.lastFiredAt < rule.cooldownMs) {
    return { kind: "skip", reason: "Waiting a moment after the last trade", gapBps: gap };
  }
  if (Math.abs(gap) < rule.minGapBps) {
    return { kind: "skip", reason: "Prices are too close to trade", gapBps: gap };
  }
  const [cheap, dear] = gap > 0 ? [a, b] : [b, a];
  const adaIn = BigInt(rule.tradeLovelace);
  const tokenOut = quote(cheap, "buy", adaIn);
  const adaOut = quote(dear, "sell", tokenOut);
  const profit = adaOut - adaIn;
  if (profit < BigInt(rule.minProfitLovelace)) {
    return { kind: "skip", reason: "Too little to gain once the trade moves the price", gapBps: gap };
  }
  const slippage = BigInt(rule.slippageBps);
  return {
    kind: "trade",
    plan: {
      gapBps: gap,
      buy: {
        venue: cheap.venue,
        adaIn,
        tokenOut,
        minTokenOut: minimumReceived(tokenOut, slippage),
      },
      sell: {
        venue: dear.venue,
        tokenIn: tokenOut,
        adaOut,
        minAdaOut: minimumReceived(adaOut, slippage),
      },
      expectedProfitLovelace: profit,
    },
  };
}
