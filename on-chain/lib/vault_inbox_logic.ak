//// Vault inbox: where DEX orders send their results.
////
//// The vault (a ContractsLibrary smart wallet) can only use value held in its
//// single NFT-bearing UTxO: anything else sent to the vault's address is
//// stuck. So DEX orders placed from the vault pay their output and refunds to
//// this inbox instead, and anyone may sweep the inbox into the vault, but only
//// into the vault: the vault's NFT-bearing output must grow by at least
//// everything taken from the inbox.

use aiken/collection/list
use aiken/crypto.{ScriptHash}
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, Assets}
use cardano/transaction.{Input, Transaction}
use vault_guard_logic.{covered}

/// Value of the NFT-bearing vault UTxOs among `outputs` of the given addresses.
fn vault_value(
  values: List<(Credential, Assets)>,
  wallet_hash: ScriptHash,
  wallet_token_name: AssetName,
) -> Assets {
  list.foldl(
    values,
    assets.zero,
    fn(pair, acc) {
      let (credential, value) = pair
      if credential == Script(wallet_hash) && assets.quantity_of(
        value,
        wallet_hash,
        wallet_token_name,
      ) == 1 {
        assets.merge(acc, value)
      } else {
        acc
      }
    },
  )
}

/// Spending inbox UTxOs is allowed when the vault is spent and continued in
/// the same transaction, and its value grows by at least the inbox inputs.
pub fn sweep_ok(
  self: Transaction,
  own: Credential,
  wallet_hash: ScriptHash,
  wallet_token_name: AssetName,
) -> Bool {
  let inputs =
    list.map(
      self.inputs,
      fn(i: Input) { (i.output.address.payment_credential, i.output.value) },
    )
  let outputs =
    list.map(
      self.outputs,
      fn(o) { (o.address.payment_credential, o.value) },
    )
  let vault_in = vault_value(inputs, wallet_hash, wallet_token_name)
  let vault_out = vault_value(outputs, wallet_hash, wallet_token_name)
  let from_inbox =
    list.foldl(
      inputs,
      assets.zero,
      fn(pair, acc) {
        let (credential, value) = pair
        if credential == own {
          assets.merge(acc, value)
        } else {
          acc
        }
      },
    )
  let growth = assets.merge(vault_out, assets.negate(vault_in))
  and {
    assets.quantity_of(vault_in, wallet_hash, wallet_token_name) == 1,
    assets.quantity_of(vault_out, wallet_hash, wallet_token_name) == 1,
    covered(from_inbox, growth),
  }
}
