//// Delegated `vault_guard` withdrawal script for the agent vault (a
//// ContractsLibrary smart wallet). Stateless (`Data = 0`). Runs on every
//// vault spend and checks two things:
////
//// - where value goes (`vault_guard_logic`): only to allowed credentials,
////   and the agent gets back at most what it put in;
//// - DEX orders (`minswap_order_check`, `sundae_order_check`): results and
////   refunds go to the vault's inbox, only the owner may cancel, the batcher
////   fee is capped.

use aiken/crypto.{VerificationKeyHash}
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal
use minswap_order_check
use sundae_order_check
use vault_guard_logic.{guard_ok}

validator vault_guard(
  wallet: Credential,
  wallet_token_name: AssetName,
  allowed: List<Credential>,
  owner: VerificationKeyHash,
  inbox: Credential,
  minswap_order_script: Credential,
  sundae_order_script: Credential,
  max_batcher_fee: Int,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      withdrawal.Spender,
      withdrawal.stateless_data_valid,
    )
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    withdrawal.reference_withdraw(
      self,
      wallet,
      wallet_token_name,
      own_hash,
      withdrawal.Spender,
      fn(t) {
        and {
          guard_ok(t, wallet, allowed),
          minswap_order_check.orders_ok(
            t,
            minswap_order_script,
            owner,
            inbox,
            max_batcher_fee,
          ),
          sundae_order_check.orders_ok(
            t,
            sundae_order_script,
            owner,
            inbox,
            max_batcher_fee,
          ),
        }
      },
    )
  }

  else(_) {
    fail
  }
}
