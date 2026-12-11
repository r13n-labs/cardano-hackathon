//// tUSD, the demo stablecoin for preprod: anyone may mint up to 10,000 tUSD
//// (6 decimals) in one transaction, and burning is always allowed. It gives
//// the demo's DEX pools a second asset. Not part of the vault's security, and
//// never meant for mainnet.

use aiken/collection/dict
use cardano/assets.{PolicyId}
use cardano/transaction.{Transaction, placeholder}

/// Asset name: "tUSD".
pub const token_name = "tUSD"

/// 10,000 tUSD with 6 decimals.
pub const max_per_tx = 10_000_000_000

validator tusd {
  mint(_redeemer: Data, policy_id: PolicyId, self: Transaction) {
    expect [Pair(name, quantity)] =
      self.mint |> assets.tokens(policy_id) |> dict.to_pairs()
    name == token_name && quantity <= max_per_tx
  }

  else(_) {
    fail
  }
}

// --- tests -------------------------------------------------------------------

const policy = #"7777777777777777777777777777777777777777777777777777777777"

fn minting(name: ByteArray, quantity: Int) -> Transaction {
  Transaction { ..placeholder, mint: assets.from_asset(policy, name, quantity) }
}

test mints_up_to_the_cap() {
  tusd.mint(Void, policy, minting(token_name, max_per_tx))
}

test burns() {
  tusd.mint(Void, policy, minting(token_name, -5_000_000))
}

test rejects_over_the_cap() fail {
  tusd.mint(Void, policy, minting(token_name, max_per_tx + 1))
}

test rejects_other_names() fail {
  tusd.mint(Void, policy, minting("USDC", 1))
}
