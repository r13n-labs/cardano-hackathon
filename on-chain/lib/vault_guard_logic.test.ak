use cardano/address.{Address, Credential, Script, VerificationKey}
use cardano/assets.{Assets}
use cardano/certificate.{RegisterCredential}
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use vault_guard_logic.{guard_ok}

const ada = 1_000_000

const wallet: Credential =
  Script(#"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")

const dex: Credential =
  Script(#"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")

const owner: Credential =
  VerificationKey(#"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc")

const agent: Credential =
  VerificationKey(#"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd")

const stranger: Credential =
  VerificationKey(#"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee")

const tusd_policy = #"1111111111111111111111111111111111111111111111111111111111"

const allowed = [dex, owner]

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

fn lovelace(n: Int) -> Assets {
  assets.from_lovelace(n)
}

fn tusd(n: Int) -> Assets {
  assets.from_asset(tusd_policy, "tUSD", n)
}

/// The vault (100 ADA) and the agent (10 ADA) spend together; fee 0.3 ADA.
fn spend(outputs: List<Output>) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [inp(0, wallet, lovelace(100 * ada)), inp(1, agent, lovelace(10 * ada))],
    outputs,
    fee: 300_000,
  }
}

// --- allowed ---------------------------------------------------------------

test pays_dex_order_and_returns_agent_change() {
  guard_ok(
    spend(
      [
        out(dex, lovelace(20 * ada)),
        out(wallet, lovelace(80 * ada)),
        out(agent, lovelace(9_700_000)),
      ],
    ),
    wallet,
    allowed,
  )
}

test pays_owner() {
  guard_ok(
    spend(
      [
        out(owner, lovelace(50 * ada)),
        out(wallet, lovelace(50 * ada)),
        out(agent, lovelace(9_700_000)),
      ],
    ),
    wallet,
    allowed,
  )
}

test agent_keeps_a_token_it_minted() {
  let tx =
    Transaction {
      ..spend(
        [
          out(wallet, lovelace(100 * ada)),
          out(agent, assets.merge(lovelace(9_700_000), tusd(5))),
        ],
      ),
      mint: tusd(5),
    }
  guard_ok(tx, wallet, allowed)
}

// --- rejected --------------------------------------------------------------

test rejects_paying_a_stranger() fail {
  guard_ok(
    spend(
      [
        out(stranger, lovelace(20 * ada)),
        out(wallet, lovelace(80 * ada)),
        out(agent, lovelace(9_700_000)),
      ],
    ),
    wallet,
    allowed,
  )
}

test rejects_agent_pocketing_vault_ada() fail {
  guard_ok(
    spend([out(wallet, lovelace(80 * ada)), out(agent, lovelace(29_700_000))]),
    wallet,
    allowed,
  )
}

test rejects_agent_pocketing_vault_tokens() fail {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        inp(0, wallet, assets.merge(lovelace(100 * ada), tusd(50))),
        inp(1, agent, lovelace(10 * ada)),
      ],
      outputs: [
        out(wallet, lovelace(100 * ada)),
        out(agent, assets.merge(lovelace(9_700_000), tusd(50))),
      ],
      fee: 300_000,
    }
  guard_ok(tx, wallet, allowed)
}

test rejects_vault_paying_the_fee() fail {
  let tx =
    Transaction {
      ..placeholder,
      inputs: [inp(0, wallet, lovelace(100 * ada))],
      outputs: [out(wallet, lovelace(99_700_000))],
      fee: 300_000,
    }
  guard_ok(tx, wallet, allowed)
}

test rejects_hidden_deposit_outflow() fail {
  let tx =
    Transaction {
      ..spend(
        [
          out(dex, lovelace(20 * ada)),
          out(wallet, lovelace(78 * ada)),
          out(agent, lovelace(9_700_000)),
        ],
      ),
      certificates: [RegisterCredential { credential: stranger, deposit: Never }],
    }
  guard_ok(tx, wallet, allowed)
}
