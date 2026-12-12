import { encodeSwapExactIn, orderAddress, orderValue, type Receiver } from "@ch/adapters/minswap/build";
import { scriptAddress, serializeAddressObj } from "@meshsdk/core";

import { SUNDAE_V4_PREPROD_ORDER_SCRIPT, type Payout } from "../vault.js";
import type { ArbPlan, PoolSnapshot } from "./plan.js";

// Turns an arbitrage plan into the two DEX orders the vault pays for. Every
// order sends its result and any refund to the vault's inbox and can only be
// cancelled by the vault owner: the shape vault_guard requires on-chain.

/**
 * SundaeSwap V4 on preprod, read from filled preprod orders and the Sundae SDK
 * (TxBuilderV4.swapIntent): a swap is a "basic" order whose constraints are the
 * basic-order module (offer + minimum received) and the fee module; the config
 * token names the deployment's basic OrderConfig.
 */
const SUNDAE_V4_PREPROD = {
  configToken: "00e9364343e08e20c13994e753b462def14bff956fd6b53245273ec5f8f0a887",
  basicOrderModule: "e6d77b2d7cca04e2c9b8af99ed0a798cbd69e702fa1c2d8fde989dae",
  feeConstraintModule: "ab835b719a82f620d5517b7fe846b4db1c8caadd024befe63efce5b6",
  /** Per-scoop fee cap the scooper settles at. */
  maxPerExecution: 1_280_000n,
} as const;

/** Lifetime service budget (within vault_guard's 2 ADA cap) and the refundable deposit. */
const SUNDAE_SERVICE_BUDGET = 2_000_000n;
const SUNDAE_ORDER_DEPOSIT = 2_000_000n;

export type OrderContext = {
  /** Owner key hash: the only key that may cancel an order. */
  ownerKeyHash: string;
  /** The vault's inbox script hash. */
  inboxHash: string;
  /** Full unit (policy id + hex name) of the traded token. */
  tokenUnit: string;
  networkId: 0 | 1;
};

type Leg = { venue: PoolSnapshot["venue"]; side: "buy" | "sell"; amountIn: bigint; minOut: bigint };

const plutus = (constructor: number, fields: object[]) => ({ constructor, fields });

function inboxReceiver(ctx: OrderContext): Receiver {
  return { paymentCredential: { kind: "script", hash: ctx.inboxHash }, stakeCredential: null };
}

function amounts(list: { unit: string; quantity: bigint }[]) {
  return list.map((a) => ({ unit: a.unit, quantity: a.quantity.toString() }));
}

/** A Minswap V2 swap order. In an ADA pair ADA is asset A, so buying the token is A to B. */
function minswapLeg(leg: Leg, pool: PoolSnapshot, ctx: OrderContext): Payout {
  if (pool.lpAsset === undefined) throw new Error("Minswap snapshot has no LP asset to address the pool");
  const inbox = inboxReceiver(ctx);
  const datum = encodeSwapExactIn({
    owner: ctx.ownerKeyHash,
    successReceiver: inbox,
    refundReceiver: inbox,
    lpAsset: pool.lpAsset,
    direction: leg.side === "buy" ? "a_to_b" : "b_to_a",
    amountIn: leg.amountIn,
    minimumReceived: leg.minOut,
    onUnmet: "kill",
  });
  const input = { unit: leg.side === "buy" ? "lovelace" : ctx.tokenUnit, quantity: leg.amountIn };
  return {
    address: orderAddress(null, "preprod"),
    amount: amounts(orderValue(input)),
    datum: { type: "JSON", content: datum },
  };
}

/** A Plutus asset class: ADA is two empty byte strings. */
function assetClass(unit: string) {
  return unit === "lovelace"
    ? plutus(0, [{ bytes: "" }, { bytes: "" }])
    : plutus(0, [{ bytes: unit.slice(0, 56) }, { bytes: unit.slice(56) }]);
}

/**
 * A SundaeSwap V4 swap order (a "basic" order, as the Sundae SDK's
 * swapIntent places it) paying its result to the vault's inbox. The owner,
 * destination and budget are what vault_guard checks.
 */
export function sundaeSwapDatum(p: {
  ownerKeyHash: string;
  inboxHash: string;
  offer: { unit: string; quantity: bigint };
  minReceived: { unit: string; quantity: bigint };
}): object {
  const inbox = plutus(0, [plutus(1, [{ bytes: p.inboxHash }]), plutus(1, [])]);
  const pair = (a: { unit: string; quantity: bigint }) => ({
    list: [{ list: [assetClass(a.unit), { int: Number(a.quantity) }] }],
  });
  return plutus(0, [
    plutus(0, [{ bytes: p.ownerKeyHash }]),
    // Fixed destination with an inline datum: Sundae requires one when paying a script.
    plutus(0, [inbox, plutus(0, [plutus(0, [])])]),
    { int: Number(SUNDAE_SERVICE_BUDGET) },
    { int: Number(SUNDAE_V4_PREPROD.maxPerExecution) },
    { bytes: SUNDAE_V4_PREPROD.configToken },
    {
      list: [
        { list: [{ bytes: SUNDAE_V4_PREPROD.basicOrderModule }, plutus(2, [pair(p.offer), pair(p.minReceived)])] },
        { list: [{ bytes: SUNDAE_V4_PREPROD.feeConstraintModule }, plutus(0, [])] },
      ],
    },
    plutus(0, []),
  ]);
}

/** What a Sundae order output holds: the offer, the service budget and the deposit. */
export function sundaeOrderValue(offer: { unit: string; quantity: bigint }) {
  const overhead = SUNDAE_SERVICE_BUDGET + SUNDAE_ORDER_DEPOSIT;
  return offer.unit === "lovelace"
    ? [{ unit: "lovelace", quantity: offer.quantity + overhead }]
    : [{ unit: "lovelace", quantity: overhead }, offer];
}

function sundaeLeg(leg: Leg, ctx: OrderContext): Payout {
  const offer = { unit: leg.side === "buy" ? "lovelace" : ctx.tokenUnit, quantity: leg.amountIn };
  const minReceived = { unit: leg.side === "buy" ? ctx.tokenUnit : "lovelace", quantity: leg.minOut };
  return {
    address: serializeAddressObj(scriptAddress(SUNDAE_V4_PREPROD_ORDER_SCRIPT), ctx.networkId),
    amount: amounts(sundaeOrderValue(offer)),
    datum: {
      type: "JSON",
      content: sundaeSwapDatum({ ownerKeyHash: ctx.ownerKeyHash, inboxHash: ctx.inboxHash, offer, minReceived }),
    },
  };
}

function legPayout(leg: Leg, pools: Record<PoolSnapshot["venue"], PoolSnapshot>, ctx: OrderContext): Payout {
  return leg.venue === "minswap" ? minswapLeg(leg, pools.minswap, ctx) : sundaeLeg(leg, ctx);
}

/** Both orders of a plan, ready for `AgentVault.agentSpend`. */
export function arbPayouts(
  plan: ArbPlan,
  pools: Record<PoolSnapshot["venue"], PoolSnapshot>,
  ctx: OrderContext,
): Payout[] {
  return [
    legPayout(
      { venue: plan.buy.venue, side: "buy", amountIn: plan.buy.adaIn, minOut: plan.buy.minTokenOut },
      pools,
      ctx,
    ),
    legPayout(
      { venue: plan.sell.venue, side: "sell", amountIn: plan.sell.tokenIn, minOut: plan.sell.minAdaOut },
      pools,
      ctx,
    ),
  ];
}
