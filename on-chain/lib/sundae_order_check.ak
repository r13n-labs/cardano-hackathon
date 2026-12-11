//// SundaeSwap V4 orders placed from the vault.
////
//// A Sundae V4 order names an `owner` (a multisig script that may cancel it
//// and so take the funds), a `destination` for the result, and a
//// `service_budget` paid to the batcher. An order paid from the vault must
//// pay its result to the vault's inbox (a `Fixed` destination, never `Self`),
//// be owned by the vault owner's key alone, and cap the service budget.
//// Layout from the Sundae SDK's V4 contract types (`OrderDatum`,
//// `Destination`, `MultisigScript`).

use aiken/collection/list
use cardano/address.{Address, Credential}
use cardano/transaction.{InlineDatum, Output, Transaction}

/// `MultisigScript`: who may cancel the order.
pub type SundaeMultisig {
  Signature { key_hash: ByteArray }
  AllOf { scripts: List<Data> }
  AnyOf { scripts: List<Data> }
  AtLeast { required: Int, scripts: List<Data> }
  Before { time: Int }
  After { time: Int }
  Script { script_hash: ByteArray }
}

/// `Destination`: a fixed address (with an optional datum for the payout),
/// or `Self`, which re-locks the result at the order address.
pub type SundaeDestination {
  Fixed { address: Address, datum: Option<Data> }
  ReLock
}

/// `OrderDatum`, seven fields. The constraints and extension decide what is
/// traded, not where it goes, so they are not checked here.
pub type SundaeOrder {
  owner: SundaeMultisig,
  destination: SundaeDestination,
  service_budget: Int,
  max_per_execution: Int,
  config_token: ByteArray,
  constraints: Data,
  extension: Data,
}

/// One order is safe for the vault.
pub fn order_ok(
  order: SundaeOrder,
  owner: ByteArray,
  inbox: Credential,
  max_service_budget: Int,
) -> Bool {
  let pays_inbox =
    when order.destination is {
      Fixed { address, .. } -> address.payment_credential == inbox
      ReLock -> False
    }
  and {
    order.owner == Signature { key_hash: owner },
    pays_inbox,
    order.service_budget <= max_service_budget,
  }
}

/// Every output at the Sundae V4 order script carries a safe order.
pub fn orders_ok(
  self: Transaction,
  order_script: Credential,
  owner: ByteArray,
  inbox: Credential,
  max_service_budget: Int,
) -> Bool {
  list.all(
    self.outputs,
    fn(output: Output) {
      if output.address.payment_credential == order_script {
        expect InlineDatum(data) = output.datum
        expect order: SundaeOrder = data
        order_ok(order, owner, inbox, max_service_budget)
      } else {
        True
      }
    },
  )
}
