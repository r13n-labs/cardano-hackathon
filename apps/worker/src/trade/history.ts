import { BATCHER_FEE_LOVELACE, ORDER_DEPOSIT_LOVELACE } from '@ch/adapters/minswap/build';
import { MINSWAP_V2_PREPROD } from '@ch/adapters/minswap/pool';
import {
  SUNDAE_ORDER_DEPOSIT_LOVELACE,
  SUNDAE_SERVICE_BUDGET_LOVELACE,
  SUNDAE_V4_PREPROD,
} from '@ch/adapters/sundae/build';
import type { Side, Venue } from '@ch/adapters/venue';
import { z } from 'zod';

import { koiosRows, type TradeChainDeps } from './chain.ts';
import { PAIR } from './pair.ts';

/** The exchange each order script belongs to, and the ADA an order there holds on top of what it offers. */
const EXCHANGES: Record<string, { venue: Venue; overhead: bigint }> = {
  [MINSWAP_V2_PREPROD.orderScriptHash]: {
    venue: 'minswap',
    overhead: BATCHER_FEE_LOVELACE + ORDER_DEPOSIT_LOVELACE,
  },
  [SUNDAE_V4_PREPROD.orderScriptHash]: {
    venue: 'sundae',
    overhead: SUNDAE_SERVICE_BUDGET_LOVELACE + SUNDAE_ORDER_DEPOSIT_LOVELACE,
  },
};

/** How many of the wallet's latest transactions to look through. Each trade takes two of them. */
const LOOK_BACK = 60;

const Hash = z.string().regex(/^[0-9a-f]{64}$/);
const Quantity = z.string().regex(/^\d+$/);
const Tx = z.object({
  tx_hash: Hash,
  tx_timestamp: z.number().int(),
  inputs: z.array(
    z.object({ tx_hash: Hash, tx_index: z.number().int(), payment_addr: z.object({ cred: z.string().nullable() }) }),
  ),
  outputs: z.array(
    z.object({
      tx_index: z.number().int(),
      payment_addr: z.object({ bech32: z.string().nullable(), cred: z.string().nullable() }),
      value: Quantity,
      asset_list: z.array(z.object({ policy_id: z.string(), asset_name: z.string(), quantity: Quantity })).nullish(),
    }),
  ),
});
type Tx = z.infer<typeof Tx>;
type Output = Tx['outputs'][number];

export interface PastTrade {
  /** `txHash#index` of the order. */
  id: string;
  venue: Venue;
  side: Side;
  status: 'open' | 'filled' | 'refunded' | 'cancelled';
  placedAt: string;
  /** What the order offered: ADA to buy, the token to sell. */
  offered: bigint;
  /** What reached the wallet when it settled, the deposit included. */
  lovelace: bigint;
  token: bigint;
  settledTx: string | null;
}

/** The wallet's latest trades in this pair, newest first, worked out from the chain: nothing is recorded here. */
export async function readTradeHistory(
  deps: TradeChainDeps,
  wallet: { address: string; paymentKeyHash: string },
): Promise<PastTrade[]> {
  const refs = z
    .array(z.object({ tx_hash: Hash }))
    .parse(await koiosRows(deps, `/address_txs?limit=${LOOK_BACK}`, { _addresses: [wallet.address] }));
  if (refs.length === 0) return [];
  const rows = await koiosRows(deps, '/tx_info', {
    _tx_hashes: refs.map((ref) => ref.tx_hash),
    _inputs: true,
    _assets: true,
  });
  const txs = rows.flatMap((row) => {
    const parsed = Tx.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  return txs
    .filter((tx) => spends(tx, wallet.paymentKeyHash))
    .flatMap((tx) => tx.outputs.flatMap((output) => pastTrade(tx, output, txs, wallet) ?? []))
    .sort((a, b) => b.placedAt.localeCompare(a.placedAt));
}

function pastTrade(
  tx: Tx,
  order: Output,
  txs: readonly Tx[],
  wallet: { address: string; paymentKeyHash: string },
): PastTrade | null {
  const exchange = EXCHANGES[order.payment_addr.cred ?? ''];
  if (!exchange) return null;
  const selling = tokenIn(order);
  // Another pair's order: it offers a token this page does not trade.
  if (selling === 0n && order.asset_list?.length) return null;
  const side: Side = selling > 0n ? 'sell' : 'buy';
  const offered = side === 'sell' ? selling : BigInt(order.value) - exchange.overhead;
  const trade = {
    id: `${tx.tx_hash}#${order.tx_index}`,
    venue: exchange.venue,
    side,
    placedAt: new Date(tx.tx_timestamp * 1000).toISOString(),
    offered,
  };
  const settled = txs.find((other) =>
    other.inputs.some((input) => input.tx_hash === tx.tx_hash && input.tx_index === order.tx_index),
  );
  if (!settled) return { ...trade, status: 'open', lovelace: 0n, token: 0n, settledTx: null };

  const paid = settled.outputs.filter((output) => output.payment_addr.bech32 === wallet.address);
  const token = paid.reduce((total, output) => total + tokenIn(output), 0n);
  const lovelace = paid.reduce((total, output) => total + BigInt(output.value), 0n);
  const cancelled = spends(settled, wallet.paymentKeyHash);
  // ADA that bought something other than this pair's token.
  if (!cancelled && side === 'buy' && token === 0n && paid.some((output) => output.asset_list?.length)) return null;
  const refunded = side === 'sell' ? token > 0n : token === 0n;
  return {
    ...trade,
    status: cancelled ? 'cancelled' : refunded ? 'refunded' : 'filled',
    lovelace,
    token,
    settledTx: settled.tx_hash,
  };
}

function spends(tx: Tx, keyHash: string): boolean {
  return tx.inputs.some((input) => input.payment_addr.cred === keyHash);
}

function tokenIn(output: Output): bigint {
  const held = output.asset_list?.find(
    (asset) => asset.policy_id === PAIR.policyId && asset.asset_name === PAIR.assetNameHex,
  );
  return BigInt(held?.quantity ?? 0);
}
