import { addressData, bytes, constr, int, testnetScriptAddress } from '../encode.ts';
import type { AssetAmount } from '../minswap/build.ts';
import type { OrderAddress } from '../minswap/order.ts';
import type { PlutusJson } from '../plutus-json.ts';

/**
 * SundaeSwap V4 on preprod. A swap is a "basic" order: a config token naming the deployment's order config, the
 * basic-order module holding the offer and the minimum to receive, and the fee module. Values are read from filled
 * preprod orders and match the Sundae SDK's `swapIntent`.
 */
export const SUNDAE_V4_PREPROD = {
  orderScriptHash: '2d066c461f37f3a41d2b2e57df0bff04cdf1ac799d06cb103f685ff2',
  configToken: '00e9364343e08e20c13994e753b462def14bff956fd6b53245273ec5f8f0a887',
  basicOrderModule: 'e6d77b2d7cca04e2c9b8af99ed0a798cbd69e702fa1c2d8fde989dae',
  feeConstraintModule: 'ab835b719a82f620d5517b7fe846b4db1c8caadd024befe63efce5b6',
  /** The most one fill may charge. */
  maxPerExecutionLovelace: 1_280_000n,
} as const;

/** What an order may spend on being filled, and the deposit that comes back with the result. */
export const SUNDAE_SERVICE_BUDGET_LOVELACE = 2_000_000n;
export const SUNDAE_ORDER_DEPOSIT_LOVELACE = 2_000_000n;

export interface SundaeSwapParams {
  /** Key hash that may cancel the order. */
  owner: string;
  /** A wallet address that receives the result. */
  destination: OrderAddress;
  offer: AssetAmount;
  minimumReceived: AssetAmount;
  serviceBudgetLovelace?: bigint;
}

export function encodeSundaeSwap(params: SundaeSwapParams): PlutusJson {
  const amount = ({ unit, quantity }: AssetAmount): PlutusJson => ({
    list: [{ list: [assetData(unit), int(quantity)] }],
  });
  return constr(0, [
    constr(0, [bytes(params.owner)]),
    // A fixed destination with no datum: what a wallet needs. (A script destination must carry one.)
    constr(0, [addressData(params.destination), constr(1, [])]),
    int(params.serviceBudgetLovelace ?? SUNDAE_SERVICE_BUDGET_LOVELACE),
    int(SUNDAE_V4_PREPROD.maxPerExecutionLovelace),
    bytes(SUNDAE_V4_PREPROD.configToken),
    {
      list: [
        {
          list: [
            bytes(SUNDAE_V4_PREPROD.basicOrderModule),
            constr(2, [amount(params.offer), amount(params.minimumReceived)]),
          ],
        },
        { list: [bytes(SUNDAE_V4_PREPROD.feeConstraintModule), constr(0, [])] },
      ],
    },
    constr(0, []),
  ]);
}

export function sundaeOrderAddress(stakeKeyHash: string | null): string {
  return testnetScriptAddress(SUNDAE_V4_PREPROD.orderScriptHash, stakeKeyHash);
}

/** What the order output must hold: the offer, the service budget and the deposit. */
export function sundaeOrderValue(offer: AssetAmount): AssetAmount[] {
  const overhead = SUNDAE_SERVICE_BUDGET_LOVELACE + SUNDAE_ORDER_DEPOSIT_LOVELACE;
  if (offer.unit === 'lovelace') return [{ unit: 'lovelace', quantity: offer.quantity + overhead }];
  return [{ unit: 'lovelace', quantity: overhead }, offer];
}

/** An asset class: ADA is two empty byte strings. */
function assetData(unit: string): PlutusJson {
  return unit === 'lovelace'
    ? constr(0, [bytes(''), bytes('')])
    : constr(0, [bytes(unit.slice(0, 56)), bytes(unit.slice(56))]);
}
