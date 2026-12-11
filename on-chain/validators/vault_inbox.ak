//// The agent vault's inbox: DEX order results land here, and can only be
//// swept into the vault. See `vault_inbox_logic`.

use aiken/crypto.{ScriptHash}
use cardano/address.{Script}
use cardano/assets.{AssetName}
use cardano/transaction.{OutputReference, Transaction, find_input}
use vault_inbox_logic.{sweep_ok}

validator vault_inbox(wallet_hash: ScriptHash, wallet_token_name: AssetName) {
  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(own_input) = find_input(self.inputs, own_ref)
    expect Script(_) = own_input.output.address.payment_credential
    sweep_ok(
      self,
      own_input.output.address.payment_credential,
      wallet_hash,
      wallet_token_name,
    )
  }

  else(_) {
    fail
  }
}
