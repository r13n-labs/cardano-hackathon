import { bech32Decode, bech32Encode } from '@ch/domain/address';

import { DatumError, type PlutusJson } from '../plutus-json.ts';
import type { OrderAddress } from './order.ts';
import type { AssetClass } from './pool.ts';
import { MINSWAP_V2_PREPROD } from './pool.ts';

/** Fixed amounts the Minswap SDK attaches to every V2 order: the batcher's fee and a refundable deposit. */
export const BATCHER_FEE_LOVELACE = 2_000_000n;
export const ORDER_DEPOSIT_LOVELACE = 2_000_000n;

/** `OrderV2.Redeemer`: the order script's spend redeemers. */
export const ORDER_REDEEMER = { applyOrder: 0, cancelByOwner: 1, cancelExpiredByAnyone: 2 } as const;

/** The order script's reference-script UTxO on preprod, from the SDK's deployed-scripts table. */
export const ORDER_SCRIPT_REFERENCE = {
  txHash: '8c98f0530cba144d264fbd2731488af25257d7ce6a0cd1586fc7209363724f03',
  outputIndex: 0,
} as const;

type Credential = { kind: 'key' | 'script'; hash: string };

/** Where an order's outputs go. A vault passes its inbox here so every payout comes back to the vault. */
export type Receiver = OrderAddress;

export interface SwapExactInParams {
  /** Key hash that may cancel the order. */
  owner: string;
  /** Receives the swap output. */
  successReceiver: Receiver;
  /** Receives the input back if the order is cancelled or fails. */
  refundReceiver: Receiver;
  lpAsset: AssetClass;
  /** `a_to_b` spends asset A (ADA in an ADA pair) and receives asset B. */
  direction: 'a_to_b' | 'b_to_a';
  amountIn: bigint;
  /** The order only fills when it can return at least this much. A market swap sets it from slippage; a limit order from its price. */
  minimumReceived: bigint;
  /** `kill` returns the funds when the minimum can't be met now; `pending` keeps waiting, which is what a limit order needs. */
  onUnmet: 'kill' | 'pending';
  /** Batcher cost the order may spend, defaulting to the standard 2 ADA. */
  maxBatcherFee?: bigint;
  /** Optional expiry: unix ms, and the tip an outside canceller earns for cancelling after it. */
  expiry?: { atMs: bigint; cancellationTipLovelace: bigint };
}

export function encodeSwapExactIn(params: SwapExactInParams): PlutusJson {
  const step = constr(0, [
    constr(params.direction === 'a_to_b' ? 1 : 0, []),
    constr(0, [int(params.amountIn)]),
    int(params.minimumReceived),
    constr(params.onUnmet === 'kill' ? 1 : 0, []),
  ]);
  return constr(0, [
    constr(0, [bytes(params.owner)]),
    address(params.refundReceiver),
    constr(0, []),
    address(params.successReceiver),
    constr(0, []),
    constr(0, [bytes(params.lpAsset.policyId), bytes(params.lpAsset.assetNameHex)]),
    step,
    int(params.maxBatcherFee ?? BATCHER_FEE_LOVELACE),
    params.expiry
      ? constr(0, [{ list: [int(params.expiry.atMs), int(params.expiry.cancellationTipLovelace)] }])
      : constr(1, []),
  ]);
}

/** The order's address: the order script with the sender's stake key, so cancelled funds stay with the sender's wallet. */
export function orderAddress(stakeKeyHash: string | null, network: 'preprod' | 'mainnet'): string {
  if (network !== 'preprod') throw new DatumError('Only the preprod order script is configured.');
  if (stakeKeyHash === null) return MINSWAP_V2_PREPROD.orderAddress;
  if (!/^[0-9a-f]{56}$/.test(stakeKeyHash)) throw new DatumError('A stake key hash is 28 bytes of hex.');
  // Header 0x10: script payment credential, key stake credential, testnet.
  return bech32Encode('addr_test', hexToBytes(`10${MINSWAP_V2_PREPROD.orderScriptHash}${stakeKeyHash}`));
}

export interface AssetAmount {
  unit: string;
  quantity: bigint;
}

/** What the order output must hold: the input, the batcher fee, and the deposit. ADA inputs share one lovelace entry. */
export function orderValue(
  input: { unit: string; quantity: bigint },
  maxBatcherFee: bigint = BATCHER_FEE_LOVELACE,
): AssetAmount[] {
  const overhead = maxBatcherFee + ORDER_DEPOSIT_LOVELACE;
  if (input.unit === 'lovelace') return [{ unit: 'lovelace', quantity: input.quantity + overhead }];
  return [
    { unit: 'lovelace', quantity: overhead },
    { unit: input.unit, quantity: input.quantity },
  ];
}

/** Reads a plain bech32 address into a Receiver. Only Shelley addresses with key or script credentials are accepted. */
export function receiverFromAddress(bech32: string): Receiver {
  const decoded = bech32Decode(bech32);
  const header = decoded?.bytes[0];
  if (!decoded || header === undefined) throw new DatumError('Not a valid address.');
  const type = header >> 4;
  if (type > 7) throw new DatumError('Only payment addresses can receive an order payout.');
  const hex = [...decoded.bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const payment: Credential = { kind: type & 1 ? 'script' : 'key', hash: hex.slice(2, 58) };
  // Types 0-3 are base addresses (a stake credential follows); 6-7 are enterprise (none).
  const stake: Credential | null = type <= 3 ? { kind: type & 2 ? 'script' : 'key', hash: hex.slice(58, 114) } : null;
  return { paymentCredential: payment, stakeCredential: stake };
}

function address(receiver: Receiver): PlutusJson {
  const credential = (c: Credential) => constr(c.kind === 'key' ? 0 : 1, [bytes(c.hash)]);
  return constr(0, [
    credential(receiver.paymentCredential),
    receiver.stakeCredential ? constr(0, [constr(0, [credential(receiver.stakeCredential)])]) : constr(1, []),
  ]);
}

function constr(index: number, fields: PlutusJson[]): PlutusJson {
  return { constructor: index, fields };
}

function bytes(hex: string): PlutusJson {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new DatumError('Expected lowercase hex.');
  return { bytes: hex };
}

function int(value: bigint): PlutusJson {
  if (value < 0n) throw new DatumError('Order amounts are never negative.');
  return { int: value.toString() };
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}
