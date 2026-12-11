use cardano/address.{Address, Credential, Inline, Script, VerificationKey}
use cardano/assets
use cardano/transaction.{InlineDatum, NoDatum, Output, Transaction, placeholder}
use minswap_order_check.{
  ExtraDatumHash, MinswapOrder, NoExtraDatum, Signature, SpendScript, orders_ok,
}

const order_script: Credential =
  Script(#"da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a")

const inbox: Credential =
  Script(#"9999999999999999999999999999999999999999999999999999999999")

const owner = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

const agent = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const max_fee = 2_000_000

fn addr(credential: Credential) -> Address {
  Address { payment_credential: credential, stake_credential: None }
}

/// A market swap from the vault, as the adapter encodes it.
fn good_order() -> MinswapOrder {
  MinswapOrder {
    canceller: Signature(owner),
    refund_receiver: addr(inbox),
    refund_receiver_datum: NoExtraDatum,
    success_receiver: addr(inbox),
    success_receiver_datum: NoExtraDatum,
    lp_asset: Void,
    step: Void,
    max_batcher_fee: 2_000_000,
    expiry: Void,
  }
}

fn placing(order: MinswapOrder) -> Transaction {
  let data: Data = order
  Transaction {
    ..placeholder,
    outputs: [
      Output {
        address: Address {
          payment_credential: order_script,
          stake_credential: Some(Inline(VerificationKey(owner))),
        },
        value: assets.from_lovelace(24_000_000),
        datum: InlineDatum(data),
        reference_script: None,
      },
    ],
  }
}

fn check(tx: Transaction) -> Bool {
  orders_ok(tx, order_script, owner, inbox, max_fee)
}

test accepts_order_paying_the_inbox() {
  check(placing(good_order()))
}

test ignores_outputs_elsewhere() {
  check(
    Transaction {
      ..placeholder,
      outputs: [
        Output {
          address: addr(VerificationKey(agent)),
          value: assets.from_lovelace(5_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      ],
    },
  )
}

test rejects_result_paid_to_agent() fail {
  check(
    placing(
      MinswapOrder { ..good_order(), success_receiver: addr(VerificationKey(agent)) },
    ),
  )
}

test rejects_refund_paid_to_agent() fail {
  check(
    placing(
      MinswapOrder { ..good_order(), refund_receiver: addr(VerificationKey(agent)) },
    ),
  )
}

test rejects_agent_as_canceller() fail {
  check(placing(MinswapOrder { ..good_order(), canceller: Signature(agent) }))
}

test rejects_script_canceller() fail {
  check(placing(MinswapOrder { ..good_order(), canceller: SpendScript(agent) }))
}

test rejects_receiver_datum() fail {
  check(
    placing(
      MinswapOrder { ..good_order(), success_receiver_datum: ExtraDatumHash(agent) },
    ),
  )
}

test rejects_high_batcher_fee() fail {
  check(placing(MinswapOrder { ..good_order(), max_batcher_fee: 50_000_000 }))
}

test rejects_order_without_datum() fail {
  check(
    Transaction {
      ..placeholder,
      outputs: [
        Output {
          address: addr(order_script),
          value: assets.from_lovelace(24_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      ],
    },
  )
}
