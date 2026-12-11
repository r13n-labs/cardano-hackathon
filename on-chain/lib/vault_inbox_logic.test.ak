use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{Assets}
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use vault_inbox_logic.{sweep_ok}

const ada = 1_000_000

const wallet_hash = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const vault_nft = "VAULT"

const wallet: Credential = Script(wallet_hash)

const inbox: Credential =
  Script(#"9999999999999999999999999999999999999999999999999999999999999999")

const keeper: Credential =
  VerificationKey(#"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd")

const tusd_policy = #"11111111111111111111111111111111111111111111111111111111"

fn out(credential: Credential, value: Assets) -> Output {
  Output {
    address: Address { payment_credential: credential, stake_credential: None },
    value,
    datum: NoDatum,
    reference_script: None,
  }
}

fn inp(ix: Int, credential: Credential, value: Assets) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
      output_index: ix,
    },
    output: out(credential, value),
  }
}

fn with_nft(value: Assets) -> Assets {
  assets.add(value, wallet_hash, vault_nft, 1)
}

fn tusd(n: Int) -> Assets {
  assets.from_asset(tusd_policy, "tUSD", n)
}

/// The vault (50 ADA), an inbox UTxO holding a swap result (2 ADA + 100 tUSD)
/// and a keeper paying the fee.
fn sweep(outputs: List<Output>) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      inp(0, wallet, with_nft(assets.from_lovelace(50 * ada))),
      inp(1, inbox, assets.merge(assets.from_lovelace(2 * ada), tusd(100))),
      inp(2, keeper, assets.from_lovelace(5 * ada)),
    ],
    outputs,
    fee: 300_000,
  }
}

test sweeps_inbox_into_vault() {
  sweep_ok(
    sweep(
      [
        out(wallet, with_nft(assets.merge(assets.from_lovelace(52 * ada), tusd(100)))),
        out(keeper, assets.from_lovelace(4_700_000)),
      ],
    ),
    inbox,
    wallet_hash,
    vault_nft,
  )
}

test rejects_sweep_to_keeper() fail {
  sweep_ok(
    sweep(
      [
        out(wallet, with_nft(assets.from_lovelace(50 * ada))),
        out(keeper, assets.merge(assets.from_lovelace(6_700_000), tusd(100))),
      ],
    ),
    inbox,
    wallet_hash,
    vault_nft,
  )
}

test rejects_partial_sweep() fail {
  sweep_ok(
    sweep(
      [
        out(wallet, with_nft(assets.merge(assets.from_lovelace(52 * ada), tusd(60)))),
        out(keeper, assets.merge(assets.from_lovelace(4_700_000), tusd(40))),
      ],
    ),
    inbox,
    wallet_hash,
    vault_nft,
  )
}

test rejects_without_the_vault() fail {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        inp(1, inbox, assets.merge(assets.from_lovelace(2 * ada), tusd(100))),
        inp(2, keeper, assets.from_lovelace(5 * ada)),
      ],
      outputs: [
        out(wallet, assets.merge(assets.from_lovelace(2 * ada), tusd(100))),
        out(keeper, assets.from_lovelace(4_700_000)),
      ],
      fee: 300_000,
    }
  sweep_ok(tx, inbox, wallet_hash, vault_nft)
}
