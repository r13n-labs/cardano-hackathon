import { MINSWAP_V2_PREPROD } from '@ch/adapters/minswap/pool';
import { SUNDAE_V4_PREPROD } from '@ch/adapters/sundae/build';
import { z } from 'zod';

import { koiosRows, type TradeChainDeps } from './chain.ts';
import { PAIR } from './pair.ts';

const ORDER_SCRIPTS: ReadonlySet<string> = new Set([
  MINSWAP_V2_PREPROD.orderScriptHash,
  SUNDAE_V4_PREPROD.orderScriptHash,
]);
/** An order transaction has the order and the wallet's change, in either place. */
const ORDER_OUTPUTS = [0, 1, 2];
const RECENT = 20;

const Quantity = z.string().regex(/^\d+$/);
const Assets = z.array(z.object({ policy_id: z.string(), asset_name: z.string(), quantity: Quantity })).nullish();
const OrderOutput = z.object({
  tx_index: z.number().int(),
  payment_cred: z.string().nullable(),
  block_height: z.number().int(),
  is_spent: z.boolean(),
  asset_list: Assets,
});
const TxRef = z.object({ tx_hash: z.string(), block_height: z.number().int() });
const Settlement = z.object({
  tx_hash: z.string().regex(/^[0-9a-f]{64}$/),
  inputs: z.array(
    z.object({
      tx_hash: z.string(),
      tx_index: z.number().int(),
      payment_addr: z.object({ cred: z.string().nullable() }),
    }),
  ),
  outputs: z.array(z.object({ payment_addr: z.object({ bech32: z.string() }), value: Quantity, asset_list: Assets })),
});

export type OrderProgress =
  /** Sent, and not in a block yet. */
  | { stage: 'sent' }
  /** In a block, waiting for the exchange. */
  | { stage: 'placed' }
  /** Settled one way or another, with what reached the wallet. */
  | { stage: 'filled' | 'refunded' | 'cancelled'; txHash: string; lovelace: bigint; token: bigint };

/**
 * How far an order has come, read from the chain alone. The exchange settles an order by spending it, so the
 * transaction that spends it says what came of it: the thing bought, the thing offered back, or a cancellation.
 */
export async function readOrderProgress(
  deps: TradeChainDeps,
  order: { txHash: string; address: string; paymentKeyHash: string },
): Promise<OrderProgress> {
  const outputs = await koiosRows(deps, '/utxo_info', {
    _utxo_refs: ORDER_OUTPUTS.map((index) => `${order.txHash}#${index}`),
    _extended: true,
  });
  const placed = z
    .array(OrderOutput)
    .parse(outputs)
    .find((output) => output.payment_cred !== null && ORDER_SCRIPTS.has(output.payment_cred));
  if (!placed) return { stage: 'sent' };
  if (!placed.is_spent) return { stage: 'placed' };

  const since = await koiosRows(deps, `/address_txs?limit=${RECENT}&order=block_height.asc`, {
    _addresses: [order.address],
    _after_block_height: placed.block_height,
  });
  const hashes = z
    .array(TxRef)
    .parse(since)
    .flatMap((tx) => (tx.tx_hash === order.txHash ? [] : [tx.tx_hash]));
  if (hashes.length === 0) return { stage: 'placed' };
  const transactions = await koiosRows(deps, '/tx_info', { _tx_hashes: hashes, _inputs: true, _assets: true });
  const settled = z
    .array(Settlement)
    .parse(transactions)
    .find((tx) => tx.inputs.some((input) => input.tx_hash === order.txHash && input.tx_index === placed.tx_index));
  // Spent, but the payout has not reached this index yet: the next look will find it.
  if (!settled) return { stage: 'placed' };

  const paid = settled.outputs.filter((output) => output.payment_addr.bech32 === order.address);
  const lovelace = paid.reduce((total, output) => total + BigInt(output.value), 0n);
  const token = paid.reduce((total, output) => total + tokenIn(output.asset_list), 0n);
  const cancelled = settled.inputs.some((input) => input.payment_addr.cred === order.paymentKeyHash);
  // An order that offered the token was selling it: getting the token back means it was not filled.
  const selling = tokenIn(placed.asset_list) > 0n;
  const refunded = selling ? token > 0n : token === 0n;
  return {
    stage: cancelled ? 'cancelled' : refunded ? 'refunded' : 'filled',
    txHash: settled.tx_hash,
    lovelace,
    token,
  };
}

function tokenIn(assets: z.infer<typeof Assets>): bigint {
  const held = assets?.find((asset) => asset.policy_id === PAIR.policyId && asset.asset_name === PAIR.assetNameHex);
  return BigInt(held?.quantity ?? 0);
}
