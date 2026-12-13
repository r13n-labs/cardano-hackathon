import { FEE_DENOMINATOR, quoteExactIn } from './amm.ts';
import type { AssetClass } from './minswap/pool.ts';

export type Venue = 'minswap' | 'sundae';

/** `buy` spends ADA for the token; `sell` spends the token for ADA. */
export type Side = 'buy' | 'sell';

/** An ADA/token pool on either venue, as a trade needs it. */
export interface VenuePool {
  venue: Venue;
  reserveAda: bigint;
  reserveToken: bigint;
  /** Swap fee on the input, in basis points. */
  feeBps: bigint;
  /** Minswap only: the LP asset an order names to address this pool. */
  lpAsset?: AssetClass;
  /** A constant-sum pool trades at this price whatever its reserves, until one side runs out. */
  fixedTokenPerAda?: { numerator: bigint; denominator: bigint };
}

export interface VenueQuote {
  amountOut: bigint;
  /** How far the trade moves the price against the trader, fee included, in basis points. */
  priceImpactBps: bigint;
}

export function quoteVenue(pool: VenuePool, side: Side, amountIn: bigint): VenueQuote {
  const [reserveIn, reserveOut] =
    side === 'buy' ? [pool.reserveAda, pool.reserveToken] : [pool.reserveToken, pool.reserveAda];
  const fixed = pool.fixedTokenPerAda;
  if (!fixed) return quoteExactIn(reserveIn, reserveOut, amountIn, pool.feeBps);
  if (amountIn <= 0n) throw new RangeError('The input amount must be positive.');
  const afterFee = (amountIn * (FEE_DENOMINATOR - pool.feeBps)) / FEE_DENOMINATOR;
  const amountOut =
    side === 'buy'
      ? (afterFee * fixed.numerator) / fixed.denominator
      : (afterFee * fixed.denominator) / fixed.numerator;
  if (amountOut > reserveOut) throw new RangeError('The pool does not hold enough to fill this trade.');
  return { amountOut, priceImpactBps: pool.feeBps };
}

/** ADA per whole token, for display. Both assets have 6 decimals. */
export function adaPerToken(pool: VenuePool): number {
  return pool.fixedTokenPerAda
    ? Number(pool.fixedTokenPerAda.denominator) / Number(pool.fixedTokenPerAda.numerator)
    : Number(pool.reserveAda) / Number(pool.reserveToken);
}
