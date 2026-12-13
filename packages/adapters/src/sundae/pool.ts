import { z } from 'zod';

import { FEE_DENOMINATOR } from '../amm.ts';
import type { VenuePool } from '../venue.ts';

export const SUNDAE_PREPROD_API = 'https://api.preprod.sundae.fi/graphql';

const POOL_BY_PAIR = `query poolByPair($assetA: ID!, $assetB: ID!) {
  pools { byPair(assetA: $assetA, assetB: $assetB) {
    id version finalFee prices
    modules { kind identifier }
    current { quantityA { quantity } quantityB { quantity } }
  } }
}`;

const Quantity = z.object({ quantity: z.string().regex(/^\d+$/) });

const Pool = z.object({
  id: z.string(),
  version: z.string(),
  finalFee: z.tuple([z.number().nonnegative(), z.number().positive()]),
  /** Token per ADA as [numerator, denominator]: the trading price of a constant-sum pool. */
  prices: z.tuple([z.string().regex(/^[1-9]\d*$/), z.string().regex(/^[1-9]\d*$/)]).nullable(),
  modules: z.array(z.object({ kind: z.string(), identifier: z.string() })),
  current: z.object({ quantityA: Quantity, quantityB: Quantity }),
});

const Response = z.object({ data: z.object({ pools: z.object({ byPair: z.array(z.unknown()) }) }) });

/** The GraphQL request for the pools pairing ADA with `unit` (policy id + hex name). */
export function sundaePoolRequest(unit: string): { query: string; variables: { assetA: string; assetB: string } } {
  return {
    query: POOL_BY_PAIR,
    variables: { assetA: 'ada.lovelace', assetB: `${unit.slice(0, 56)}.${unit.slice(56)}` },
  };
}

/** The deepest V4 pool in Sundae's answer, or null when none pairs the two assets. */
export function parseSundaePools(input: unknown): VenuePool | null {
  const pools = Response.parse(input).data.pools.byPair.flatMap((candidate) => {
    const pool = Pool.safeParse(candidate);
    return pool.success && pool.data.version === 'V4' ? [toVenuePool(pool.data)] : [];
  });
  return pools.sort((a, b) => (b.reserveAda > a.reserveAda ? 1 : -1))[0] ?? null;
}

function toVenuePool(pool: z.infer<typeof Pool>): VenuePool {
  const [numerator, denominator] = pool.finalFee;
  const constantSum = pool.modules.some((m) => m.kind === 'invariant' && m.identifier === 'constant_sum');
  return {
    venue: 'sundae',
    reserveAda: BigInt(pool.current.quantityA.quantity),
    reserveToken: BigInt(pool.current.quantityB.quantity),
    feeBps: BigInt(Math.round((numerator / denominator) * Number(FEE_DENOMINATOR))),
    ...(constantSum && pool.prices
      ? { fixedTokenPerAda: { numerator: BigInt(pool.prices[0]), denominator: BigInt(pool.prices[1]) } }
      : {}),
  };
}
