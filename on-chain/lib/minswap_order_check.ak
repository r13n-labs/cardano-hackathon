//// Minswap V2 orders placed from the vault.
////
//// A Minswap order is a UTxO at the order script whose datum says who gets
//// the result, who gets a refund, and who may cancel (and so take the funds).
//// An order paid from the vault must send both its result and its refund to
//// the vault's inbox, be cancellable only by the vault owner, and cap the
//// batcher fee. Layout from the Minswap SDK's `OrderV2.Datum`, the same one
//// `packages/adapters/src/minswap/build.ts` encodes.

use aiken/collection/list
use cardano/address.{Address, Credential}
use cardano/transaction.{InlineDatum, Output, Transaction}

/// `OrderV2.AuthorizationMethod`: who may cancel the order.
pub type MinswapAuth {
  Signature(ByteArray)
  SpendScript(ByteArray)
  WithdrawScript(ByteArray)
  MintScript(ByteArray)
}

/// `OrderV2.ExtraDatum`: the datum attached to a payout to a receiver.
pub type ExtraDatum {
  NoExtraDatum
  ExtraDatumHash(ByteArray)
  ExtraInlineDatum(ByteArray)
}

/// `OrderV2.Datum`, nine fields. The step, LP asset and expiry are not
/// checked here: they decide what is traded and when, not where it goes.
pub type MinswapOrder {
  canceller: MinswapAuth,
  refund_receiver: Address,
  refund_receiver_datum: ExtraDatum,
  success_receiver: Address,
  success_receiver_datum: ExtraDatum,
  lp_asset: Data,
  step: Data,
  max_batcher_fee: Int,
  expiry: Data,
}

/// One order is safe for the vault.
pub fn order_ok(
  order: MinswapOrder,
  owner: ByteArray,
  inbox: Credential,
  max_batcher_fee: Int,
) -> Bool {
  and {
    order.canceller == Signature(owner),
    order.refund_receiver.payment_credential == inbox,
    order.success_receiver.payment_credential == inbox,
    order.refund_receiver_datum == NoExtraDatum,
    order.success_receiver_datum == NoExtraDatum,
    order.max_batcher_fee <= max_batcher_fee,
  }
}

/// Every output at the Minswap order script carries a safe order.
pub fn orders_ok(
  self: Transaction,
  order_script: Credential,
  owner: ByteArray,
  inbox: Credential,
  max_batcher_fee: Int,
) -> Bool {
  list.all(
    self.outputs,
    fn(output: Output) {
      if output.address.payment_credential == order_script {
        expect InlineDatum(data) = output.datum
        expect order: MinswapOrder = data
        order_ok(order, owner, inbox, max_batcher_fee)
      } else {
        True
      }
    },
  )
}
