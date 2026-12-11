//// Agent vault guard: where the vault's funds may go.
////
//// The library's recipient allow-lists check every output of a transaction,
//// including the signer's own change. In our vault the signer is the agent,
//// so allowing its change address would let it pay vault funds to itself.
//// This rule tells the two apart by value instead of by address:
////
//// - outputs to an allowed credential (DEX order scripts, the owner) or back
////   to the vault are unrestricted;
//// - every other output together may only carry what came from outside the
////   vault (the agent's own inputs and anything minted), minus the fee, so
////   the agent can only take back what it put in and never pays the fee with
////   vault funds;
//// - no value may leave outside the outputs (deposits, proposals, donations).

use aiken/collection/list
use cardano/address.{Credential}
use cardano/assets.{Assets}
use cardano/transaction.{Input, Output, Transaction}
use contracts_library/smart_wallet/withdrawal_scripts/hidden_outflow_logic.{
  no_hidden_outflows,
}

/// Value entering the transaction from anywhere but the vault: non-vault
/// inputs plus freshly minted tokens (burns are ignored).
pub fn outside_value(self: Transaction, wallet: Credential) -> Assets {
  let from_inputs =
    list.foldl(
      self.inputs,
      assets.zero,
      fn(input: Input, acc) {
        if input.output.address.payment_credential == wallet {
          acc
        } else {
          assets.merge(acc, input.output.value)
        }
      },
    )
  let minted =
    assets.reduce(
      self.mint,
      assets.zero,
      fn(policy, name, quantity, acc) {
        if quantity > 0 {
          assets.add(acc, policy, name, quantity)
        } else {
          acc
        }
      },
    )
  assets.merge(from_inputs, minted)
}

/// Value paid to outputs that are neither the vault nor an allowed credential.
pub fn unlisted_value(
  self: Transaction,
  wallet: Credential,
  allowed: List<Credential>,
) -> Assets {
  list.foldl(
    self.outputs,
    assets.zero,
    fn(output: Output, acc) {
      let credential = output.address.payment_credential
      if credential == wallet || list.has(allowed, credential) {
        acc
      } else {
        assets.merge(acc, output.value)
      }
    },
  )
}

/// Whether every asset in `paid` is covered by `available`.
pub fn covered(paid: Assets, available: Assets) -> Bool {
  assets.reduce(
    paid,
    True,
    fn(policy, name, quantity, ok) {
      ok && assets.quantity_of(available, policy, name) >= quantity
    },
  )
}

/// The guard: unlisted outputs are covered by outside value net of the fee,
/// and nothing leaves through the transaction balance.
pub fn guard_ok(
  self: Transaction,
  wallet: Credential,
  allowed: List<Credential>,
) -> Bool {
  let available =
    assets.merge(
      outside_value(self, wallet),
      assets.from_lovelace(-self.fee),
    )
  and {
    no_hidden_outflows(self),
    assets.lovelace_of(available) >= 0,
    covered(unlisted_value(self, wallet, allowed), available),
  }
}
