use cardano/address.{Address, Credential, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{InlineDatum, NoDatum, Output, Transaction, placeholder}
use sundae_order_check.{
  AnyOf, Fixed, ReLock, Signature, SundaeOrder, orders_ok,
}

const order_script: Credential =
  Script(#"2d066c461f37f3a41d2b2e57df0bff04cdf1ac799d06cb103f685ff2")

const inbox: Credential =
  Script(#"9999999999999999999999999999999999999999999999999999999999")

const owner = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const agent = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const max_budget = 2_000_000

fn addr(credential: Credential) -> Address {
  Address { payment_credential: credential, stake_credential: None }
}

/// A swap from the vault: owned by the owner, paying the inbox.
fn good_order() -> SundaeOrder {
  let unit: Data = Void
  SundaeOrder {
    owner: Signature { key_hash: owner },
    destination: Fixed { address: addr(inbox), datum: Some(unit) },
    service_budget: 1_000_000,
    max_per_execution: 1,
    config_token: #"",
    constraints: Void,
    extension: Void,
  }
}

fn placing(order: SundaeOrder) -> Transaction {
  let data: Data = order
  Transaction {
    ..placeholder,
    outputs: [
      Output {
        address: Address {
          payment_credential: order_script,
          stake_credential: Some(Inline(VerificationKey(owner))),
        },
        value: assets.from_lovelace(13_000_000),
        datum: InlineDatum(data),
        reference_script: None,
      },
    ],
  }
}

fn check(tx: Transaction) -> Bool {
  orders_ok(tx, order_script, owner, inbox, max_budget)
}

test accepts_order_paying_the_inbox() {
  check(placing(good_order()))
}

test accepts_inbox_destination_without_datum() {
  check(
    placing(
      SundaeOrder {
        ..good_order(),
        destination: Fixed { address: addr(inbox), datum: None },
      },
    ),
  )
}

test rejects_result_paid_to_agent() fail {
  check(
    placing(
      SundaeOrder {
        ..good_order(),
        destination: Fixed { address: addr(VerificationKey(agent)), datum: None },
      },
    ),
  )
}

test rejects_relock_destination() fail {
  check(placing(SundaeOrder { ..good_order(), destination: ReLock }))
}

test rejects_agent_as_owner() fail {
  check(
    placing(SundaeOrder { ..good_order(), owner: Signature { key_hash: agent } }),
  )
}

test rejects_shared_ownership() fail {
  let either: Data = Signature { key_hash: agent }
  check(placing(SundaeOrder { ..good_order(), owner: AnyOf { scripts: [either] } }))
}

test rejects_high_service_budget() fail {
  check(placing(SundaeOrder { ..good_order(), service_budget: 40_000_000 }))
}

test rejects_order_without_datum() fail {
  check(
    Transaction {
      ..placeholder,
      outputs: [
        Output {
          address: addr(order_script),
          value: assets.from_lovelace(13_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      ],
    },
  )
}
