import { describe, expect, it } from "vitest";

import { type ArbRule, decide, type PoolSnapshot, priceGapBps, quote } from "./plan.js";

const ADA = 1_000_000n;

/** A pool holding `ada` ADA and `ada * price` units of token per ADA. */
function pool(venue: "minswap" | "sundae", ada: bigint, tokenPerAda: number): PoolSnapshot {
  return {
    venue,
    reserveAda: ada * ADA,
    reserveToken: BigInt(Math.round(Number(ada * ADA) * tokenPerAda)),
    feeBps: 30n,
  };
}

const rule: ArbRule = {
  id: "r1",
  text: "arb ADA/tUSD between Minswap and Sundae if the gap is over 1%",
  enabled: true,
  minGapBps: 100,
  tradeLovelace: 200_000_000,
  slippageBps: 50,
  minProfitLovelace: 0,
  cooldownMs: 60_000,
};

describe("decide", () => {
  const minswap = pool("minswap", 100_000n, 0.5); // 0.5 tUSD per ADA: token costs 2 ADA
  const sundaeDear = pool("sundae", 100_000n, 0.485); // token costs ~2.06 ADA (3% dearer)

  it("measures the gap from the first pool to the second", () => {
    expect(priceGapBps(minswap, sundaeDear)).toBeGreaterThan(300);
    expect(priceGapBps(sundaeDear, minswap)).toBeLessThan(-290);
  });

  it("buys where the token is cheap and sells the same amount where it is dear", () => {
    const d = decide(minswap, sundaeDear, rule, 0);
    expect(d.kind).toBe("trade");
    if (d.kind !== "trade") return;
    expect(d.plan.buy.venue).toBe("minswap");
    expect(d.plan.sell.venue).toBe("sundae");
    expect(d.plan.sell.tokenIn).toBe(d.plan.buy.tokenOut);
    expect(d.plan.buy.minTokenOut).toBeLessThan(d.plan.buy.tokenOut);
    expect(d.plan.expectedProfitLovelace).toBeGreaterThan(0n);
  });

  it("trades the other way when the gap flips", () => {
    const d = decide(sundaeDear, minswap, rule, 0);
    expect(d.kind === "trade" && d.plan.buy.venue).toBe("minswap");
  });

  it("skips a small gap", () => {
    const close = pool("sundae", 100_000n, 0.4975); // ~0.5%
    expect(decide(minswap, close, rule, 0)).toMatchObject({ kind: "skip", reason: "Prices are too close to trade" });
  });

  it("skips during the cooldown and trades after it", () => {
    const fired = { ...rule, lastFiredAt: 1_000 };
    expect(decide(minswap, sundaeDear, fired, 30_000).kind).toBe("skip");
    expect(decide(minswap, sundaeDear, fired, 61_001).kind).toBe("trade");
  });

  it("skips a paused rule", () => {
    expect(decide(minswap, sundaeDear, { ...rule, enabled: false }, 0).kind).toBe("skip");
  });

  it("skips when price impact eats the profit", () => {
    const thin = pool("minswap", 1_000n, 0.5); // a small pool moves a lot on 200 ADA
    const d = decide(thin, pool("sundae", 1_000n, 0.495), rule, 0);
    expect(d).toMatchObject({ kind: "skip", reason: "Too little to gain once the trade moves the price" });
  });
});

describe("fixed-price (constant-sum) pools", () => {
  // Sundae V4's preprod ADA/tUSD pool: 0.53 tUSD per ADA, 0.5% fee.
  const sundae: PoolSnapshot = {
    venue: "sundae",
    reserveAda: 10_591_740_844n,
    reserveToken: 4_327_101_656n,
    feeBps: 50n,
    fixedTokenPerAda: { numerator: 53n, denominator: 100n },
  };
  // Minswap's preprod ADA/tUSD pool: about 1.99 ADA per tUSD, 1% fee.
  const minswap: PoolSnapshot = {
    venue: "minswap",
    reserveAda: 9_367_482_466n,
    reserveToken: 4_697_236_189n,
    feeBps: 100n,
  };

  it("quotes at the fixed price, not the reserve ratio (matches a real preprod fill)", () => {
    // 20 ADA bought 10.547 tUSD on preprod (order 3c8290e1…, fill aeae5ddb…).
    expect(quote(sundae, "buy", 20_000_000n)).toBe(10_547_000n);
  });

  it("sees Sundae as the cheap side and buys there", () => {
    const d = decide(minswap, sundae, { ...rule, tradeLovelace: 15_000_000, minGapBps: 300 }, 0);
    expect(d.kind).toBe("trade");
    if (d.kind !== "trade") return;
    expect(d.plan.buy.venue).toBe("sundae");
    expect(d.plan.sell.venue).toBe("minswap");
    expect(d.plan.gapBps).toBeLessThan(-400);
  });
});

