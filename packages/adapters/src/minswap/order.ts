import { asBigInt, asBytes, asConstr, DatumError, isConstr, type PlutusJson } from '../plutus-json.ts';

/** `OrderV2.StepType` from the Minswap SDK; the constructor index of the step field. */
export const STEP_NAMES: Record<number, string> = {
  0: 'swap_exact_in',
  1: 'stop',
  2: 'oco',
  3: 'swap_exact_out',
  4: 'deposit',
  5: 'withdraw',
  6: 'zap_out',
  7: 'partial_swap',
  8: 'withdraw_imbalance',
  9: 'swap_routing',
  10: 'donation',
};

export interface OrderAddress {
  paymentCredential: { kind: 'key' | 'script'; hash: string };
  stakeCredential: { kind: 'key' | 'script'; hash: string } | null;
}

export interface DecodedSwap {
  /** `a_to_b` spends asset A, which is ADA in an ADA pair. */
  direction: 'a_to_b' | 'b_to_a';
  amountIn: bigint;
  minimumReceived: bigint;
  /** `pending` waits for its price, as a limit order does; `kill` refunds when the minimum cannot be met. */
  onUnmet: 'kill' | 'pending';
}

export interface DecodedOrder {
  /** Who may cancel: the constructor index (0 signature, 1 spend script, 2 withdraw script, 3 mint script) and hash. */
  canceller: { method: number; hash: string };
  refundReceiver: OrderAddress;
  successReceiver: OrderAddress;
  lpAsset: { policyId: string; assetNameHex: string };
  step: { type: number; name: string };
  /** The terms of a plain exact-input swap; null for every other kind of order. */
  swap: DecodedSwap | null;
  maxBatcherFee: bigint;
  hasExpiry: boolean;
}

/**
 * Order datum, 9 fields: canceller, refund receiver, refund receiver datum, success receiver, success receiver datum,
 * LP asset, step, max batcher fee, expiry. The two receivers are what a vault rule must pin to the vault's inbox.
 */
export function decodeOrderDatum(datum: PlutusJson): DecodedOrder {
  const fields = asConstr(datum, 0, 9, 'Minswap order datum');
  const [cancellerData] = fields;
  if (!isConstr(cancellerData) || cancellerData.fields.length !== 1) {
    throw new DatumError('Order canceller: unexpected shape.');
  }
  const lp = asConstr(fields[5], 0, 2, 'LP asset');
  const step = fields[6];
  if (!isConstr(step)) throw new DatumError('Order step: unexpected shape.');
  const expiry = fields[8];
  if (!isConstr(expiry)) throw new DatumError('Order expiry: unexpected shape.');
  return {
    canceller: { method: cancellerData.constructor, hash: asBytes(cancellerData.fields[0], 'canceller hash') },
    refundReceiver: decodeAddress(fields[1], 'refund receiver'),
    successReceiver: decodeAddress(fields[3], 'success receiver'),
    lpAsset: { policyId: asBytes(lp[0], 'LP policy'), assetNameHex: asBytes(lp[1], 'LP name') },
    step: { type: step.constructor, name: STEP_NAMES[step.constructor] ?? `unknown_${step.constructor}` },
    swap: decodeSwap(step),
    maxBatcherFee: asBigInt(fields[7], 'max batcher fee'),
    // `Some(expiry)` is constructor 0 and `None` is constructor 1 in this datum.
    hasExpiry: expiry.constructor === 0,
  };
}

/** `SwapExactIn`: direction, amount option, minimum received, killable. Orders that spend "all" have no fixed amount. */
function decodeSwap(step: { constructor: number; fields: PlutusJson[] }): DecodedSwap | null {
  if (step.constructor !== 0) return null;
  const [direction, amount, minimum, killable] = asConstr(step, 0, 4, 'swap step');
  if (!isConstr(direction) || !isConstr(amount) || !isConstr(killable)) return null;
  if (amount.constructor !== 0) return null;
  return {
    direction: direction.constructor === 1 ? 'a_to_b' : 'b_to_a',
    amountIn: asBigInt(amount.fields[0], 'swap amount'),
    minimumReceived: asBigInt(minimum, 'minimum received'),
    onUnmet: killable.constructor === 1 ? 'kill' : 'pending',
  };
}

/** Plutus `Address`: payment credential (key 0 / script 1) and an optional staking credential. */
function decodeAddress(data: PlutusJson | undefined, what: string): OrderAddress {
  const [payment, staking] = asConstr(data, 0, 2, what);
  return {
    paymentCredential: decodeCredential(payment, `${what} payment`),
    stakeCredential: decodeStaking(staking, what),
  };
}

function decodeCredential(data: PlutusJson | undefined, what: string) {
  if (!isConstr(data) || data.fields.length !== 1 || data.constructor > 1) {
    throw new DatumError(`${what}: unexpected shape.`);
  }
  return { kind: data.constructor === 0 ? ('key' as const) : ('script' as const), hash: asBytes(data.fields[0], what) };
}

/** `Some(Inline(credential))` is constructor 0 wrapping constructor 0; `None` is constructor 1 with no fields. */
function decodeStaking(data: PlutusJson | undefined, what: string) {
  if (!isConstr(data)) throw new DatumError(`${what} staking: unexpected shape.`);
  if (data.constructor === 1 && data.fields.length === 0) return null;
  const [inline] = asConstr(data, 0, 1, `${what} staking`);
  const [credential] = asConstr(inline, 0, 1, `${what} staking inline`);
  return decodeCredential(credential, `${what} staking`);
}
