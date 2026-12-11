import { encodeSwapExactIn, orderAddress, orderValue, type Receiver } from "@ch/adapters/minswap/build";
import { scriptAddress, serializeAddressObj } from "@meshsdk/core";

import { SUNDAE_V4_PREPROD_ORDER_SCRIPT, type Payout } from "../vault.js";
import type { ArbPlan, PoolSnapshot } from "./plan.js";

// Turns an arbitrage plan into the two DEX orders the vault pays for. Every
// order sends its result and any refund to the vault's inbox and can only be
// cancelled by the vault owner: the shape vault_guard requires on-chain.

/** Sundae V4: the scooper's budget and the deposit an order carries besides its input. */
const SUNDAE_SERVICE_BUDGET = 1_000_000n;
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

/**
 * A SundaeSwap V4 order paying the inbox. The owner, destination and budget are
 * what vault_guard checks.
 *
 * TODO(preprod): `config_token` and `constraints` (which carry the swap itself:
 * the pool, offer and minimum) must come from Sundae's V4 order settings before
 * a real preprod order will be scooped. Fill them from the Sundae SDK's V4
 * builder when testing on preprod.
 */
function sundaeLeg(leg: Leg, ctx: OrderContext): Payout {
  const inbox = plutus(0, [plutus(1, [{ bytes: ctx.inboxHash }]), plutus(1, [])]);
  const datum = plutus(0, [
    plutus(0, [{ bytes: ctx.ownerKeyHash }]),
    plutus(0, [inbox, plutus(0, [plutus(0, [])])]),
    { int: Number(SUNDAE_SERVICE_BUDGET) },
    { int: 1 },
    { bytes: "" },
    { list: [] },
    plutus(0, []),
  ]);
  const overhead = SUNDAE_SERVICE_BUDGET + SUNDAE_ORDER_DEPOSIT;
  const value =
    leg.side === "buy"
      ? [{ unit: "lovelace", quantity: leg.amountIn + overhead }]
      : [
          { unit: "lovelace", quantity: overhead },
          { unit: ctx.tokenUnit, quantity: leg.amountIn },
        ];
  return {
    address: serializeAddressObj(scriptAddress(SUNDAE_V4_PREPROD_ORDER_SCRIPT), ctx.networkId),
    amount: amounts(value),
    datum: { type: "JSON", content: datum },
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
