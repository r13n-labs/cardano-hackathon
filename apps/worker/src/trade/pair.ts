/** The pair the app trades on preprod: the only one with live pools on both Minswap V2 and SundaeSwap V4. */
export const PAIR = {
  unit: '2683585ff7507ed47ab20d4343a30bd656bed81d8e9c510ffed820b074555344',
  policyId: '2683585ff7507ed47ab20d4343a30bd656bed81d8e9c510ffed820b0',
  assetNameHex: '74555344',
  symbol: 'tUSD',
  decimals: 6,
} as const;

/** Below this the exchange fee outweighs the trade, and Minswap's batcher may not pick it up. */
export const MIN_ADA = 5_000_000n;
export const MIN_TOKEN = 2_000_000n;
