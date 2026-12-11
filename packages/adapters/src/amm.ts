/** Constant-product maths with exact integers. Fees are in basis points of the input (denominator 10,000). */
export const FEE_DENOMINATOR = 10_000n;

export interface SwapQuote {
  amountIn: bigint;
  amountOut: bigint;
  /** Output the pool would give at its current price with no fee and no price impact. */
  idealOut: bigint;
  /** How far the price moved against the trader, in basis points. */
  priceImpactBps: bigint;
}

/** Output of an exact-input swap: `out = in·(1−fee)·reserveOut / (reserveIn + in·(1−fee))`, rounded down. */
export function quoteExactIn(reserveIn: bigint, reserveOut: bigint, amountIn: bigint, feeBps: bigint): SwapQuote {
  if (reserveIn <= 0n || reserveOut <= 0n) throw new RangeError('A pool needs reserves on both sides.');
  if (amountIn <= 0n) throw new RangeError('The input amount must be positive.');
  if (feeBps < 0n || feeBps >= FEE_DENOMINATOR) throw new RangeError('The fee must be below 100%.');
  const inAfterFee = amountIn * (FEE_DENOMINATOR - feeBps);
  const amountOut = (inAfterFee * reserveOut) / (reserveIn * FEE_DENOMINATOR + inAfterFee);
  const idealOut = (amountIn * reserveOut) / reserveIn;
  const priceImpactBps = idealOut === 0n ? 0n : ((idealOut - amountOut) * FEE_DENOMINATOR) / idealOut;
  return { amountIn, amountOut, idealOut, priceImpactBps };
}

/** The smallest output to accept for a slippage tolerance, in basis points. */
export function minimumReceived(expectedOut: bigint, slippageBps: bigint): bigint {
  if (slippageBps < 0n || slippageBps > FEE_DENOMINATOR) throw new RangeError('Slippage must be between 0% and 100%.');
  return (expectedOut * (FEE_DENOMINATOR - slippageBps)) / FEE_DENOMINATOR;
}

/** Spot price of asset B in asset A, as a fraction (numerator over denominator), for comparing venues. */
export function spotPrice(reserveA: bigint, reserveB: bigint): { numerator: bigint; denominator: bigint } {
  if (reserveA <= 0n || reserveB <= 0n) throw new RangeError('A pool needs reserves on both sides.');
  return { numerator: reserveA, denominator: reserveB };
}

/** The gap between two prices expressed against the first, in basis points (positive when `b` is dearer). */
export function gapBps(
  a: { numerator: bigint; denominator: bigint },
  b: { numerator: bigint; denominator: bigint },
): bigint {
  const left = a.numerator * b.denominator;
  const right = b.numerator * a.denominator;
  return ((right - left) * FEE_DENOMINATOR) / left;
}
