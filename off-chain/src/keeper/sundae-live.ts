import type { PoolSnapshot } from "./plan.js";
import type { PriceSource } from "./sources.js";

// Live SundaeSwap V4 pools on preprod, read through Sundae's public GraphQL
// API (the one its SDK uses). V4 orders name no pool: the scooper routes
// them, so the keeper only needs the pair's reserves and fee for prices.

const SUNDAE_PREPROD_API = "https://api.preprod.sundae.fi/graphql";

const POOL_BY_PAIR = `query poolByPair($assetA: ID!, $assetB: ID!) {
  pools { byPair(assetA: $assetA, assetB: $assetB) {
    id version finalFee prices
    modules { kind identifier }
    current { quantityA { quantity } quantityB { quantity } }
  } }
}`;

type SundaePool = {
  id: string;
  version: string;
  finalFee: [number, number];
  /** Token per ADA as [numerator, denominator]; the trading price of a constant-sum pool. */
  prices: [string, string] | null;
  modules: { kind: string; identifier: string }[];
  current: { quantityA: { quantity: string }; quantityB: { quantity: string } };
};

/** Sundae writes an asset as "policy.name"; we keep units as policy + name. */
function sundaeAssetId(tokenUnit: string): string {
  return `${tokenUnit.slice(0, 56)}.${tokenUnit.slice(56)}`;
}

/** The deepest SundaeSwap V4 preprod pool pairing ADA with `tokenUnit`. */
export async function fetchSundaePool(tokenUnit: string): Promise<PoolSnapshot & { id: string }> {
  const response = await fetch(SUNDAE_PREPROD_API, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query: POOL_BY_PAIR,
      variables: { assetA: "ada.lovelace", assetB: sundaeAssetId(tokenUnit) },
    }),
  });
  if (!response.ok) throw new Error(`Sundae API answered ${response.status}`);
  const body = (await response.json()) as { data?: { pools?: { byPair?: SundaePool[] } } };
  const pools = (body.data?.pools?.byPair ?? []).filter((p) => p.version === "V4");
  const deepest = pools.sort(
    (a, b) => Number(BigInt(b.current.quantityA.quantity) - BigInt(a.current.quantityA.quantity)),
  )[0];
  if (deepest === undefined) throw new Error(`No SundaeSwap V4 preprod pool pairs ADA with ${tokenUnit}`);
  const [numerator, denominator] = deepest.finalFee;
  const constantSum = deepest.modules.some((m) => m.kind === "invariant" && m.identifier === "constant_sum");
  const fixed =
    constantSum && deepest.prices
      ? { fixedTokenPerAda: { numerator: BigInt(deepest.prices[0]), denominator: BigInt(deepest.prices[1]) } }
      : {};
  return {
    ...fixed,
    id: deepest.id,
    venue: "sundae",
    reserveAda: BigInt(deepest.current.quantityA.quantity),
    reserveToken: BigInt(deepest.current.quantityB.quantity),
    feeBps: BigInt(Math.round((numerator / denominator) * 10_000)),
  };
}

/** The keeper's price source for a live Sundae V4 pool. */
export class SundaeLiveSource implements PriceSource {
  readonly venue = "sundae" as const;

  constructor(private readonly tokenUnit: string) {}

  async read(): Promise<PoolSnapshot> {
    const { id: _id, ...snapshot } = await fetchSundaePool(this.tokenUnit);
    return snapshot;
  }
}
