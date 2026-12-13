# AdaPilot protocol specification

Status, 2026-12-13: the vault, `vault_guard`, `vault_inbox`, the keeper, and the Trade, Earn, Vault and Automations
pages are built and run on preprod, with mainnet data where section 2 says so. The chat bot drafts trades and
automations. Not built yet: lending execution, LP positions, limit orders on Sundae, withdrawing part of a vault, and
editing a vault's rules in place.

## 1. Scope

1. Integrate Minswap V2 and SundaeSwap V4, with a candlestick chart UI for swapping.
2. Lending through Liqwid.
3. Tabs: Trade, Earn, Vault, Automations.
4. Chat bot in the UI.
5. A smart-wallet vault: Cardano contracts that limit what the bot can do.
6. Demo: an arbitrage monitor between Sundae and Minswap, executed through the
   vault.

Postponed: DefiLlama-style research tab.

## 2. Networks

| What | Network | Why |
| --- | --- | --- |
| Our contracts (vault, rules) | preprod | Hackathon rules |
| Swaps and orders the app executes | preprod | Free test funds, judges can try it |
| Prices, candlesticks, pool and lending data, yields, arb monitor feed | mainnet, read-only | Real numbers. Keyless public APIs, no wallet |
| Liqwid | mainnet data for now | Liqwid has no preprod deployment (only Preview). How we demo lending execution is decided later |

Every number in the UI says which network it comes from.

DEXes on preprod (checked 2026-12-11 against chain activity via Koios):

| DEX | Preprod | Use |
| --- | --- | --- |
| Minswap V2 | Live, batches every few hours | Execution |
| SundaeSwap V4 | Live, batches within the hour | Execution |
| Dano Finance (CLMM) | Pools exist, direct swaps, no batcher | Stretch |
| SundaeSwap V3, Splash, WingRiders, Saturn, MuesliSwap | No working batcher or no deployment | Not used |

## 3. Actors

| Actor | Role |
| --- | --- |
| Owner | The user. Trades manually from their wallet, creates and controls their vault. |
| Agent | The bot's key. A vault member that can spend, but only when every rule script approves. |
| DEX batchers | Minswap and Sundae operators that execute orders sent to their order addresses. |
| Team | Runs the agent service and seeds the ADA/tUSD demo pools on Minswap and Sundae. Has no power over any vault. |

## 4. On-chain components

### 4.1 Agent vault (ContractsLibrary smart wallet)

One vault per owner, built from the library's `smart_wallet`
(code: `off-chain/src/vault.ts`):

- **Admin = the owner's key.** Only the owner creates the vault, changes its
  rules (`UpdatePermissions`) or closes it (`Close`, which returns everything).
- **Members = {owner, agent}, threshold 1**, read from a ContractsLibrary
  Settings UTxO, as the smart wallet requires. Either key can sign a spend.
- **Every spend runs both rule scripts** (withdraw-0 scripts in the vault's
  `spenders` map). The agent cannot skip one or change them.

| Rule | Script | Demo setting |
| --- | --- | --- |
| Where funds go, DEX orders | our `vault_guard` (4.2) | Allowed: Minswap V2 and Sundae V4 order scripts, the owner |
| Daily limit | library `lovelace_spending_period_limit` | e.g. 500 ADA a day, counted from midnight UTC (fixed periods, not a rolling window) |

Left out on purpose: the library's `payment_staking_allow_list` checks every
output including the signer's change, so allowing the agent's change address
would let it pay itself. `vault_guard` replaces it. `fee_cap` and
`asset_allow_list` add nothing `vault_guard` does not already enforce, and the
vault plus four rule scripts exceed the 16 KB transaction limit.

The library is a pre-release (v0.x, unaudited). Its Aiken lib and npm package
are pinned together at v0.2.0.

### 4.2 `vault_guard` (our rule script)

`on-chain/validators/vault_guard.ak`, a withdraw-0 script built on the
library's `withdrawal` helpers. On every vault spend:

- **Value** (`lib/vault_guard_logic.ak`): outputs to an allowed credential or
  back to the vault are free; all other outputs together may only carry what
  came from outside the vault (the agent's inputs, minted tokens) minus the
  fee. So the agent gets back at most what it put in and pays every fee
  itself. No deposits, proposals or donations (hidden outflows).
- **Minswap V2 orders** (`lib/minswap_order_check.ak`): the inline datum is a
  Minswap order; result and refund go to the inbox with no extra datum; the
  canceller is the owner's key signature; the batcher fee is capped.
- **SundaeSwap V4 orders** (`lib/sundae_order_check.ak`): the inline datum is
  a Sundae order; the destination is a fixed address at the inbox (never
  `Self`); the owner is the owner's key signature alone; the service budget
  is capped.

Not yet checked: minimum received against the pool price (slippage). The
agent can still trade at a bad price, but the result always comes back to
the vault.

Parameters: vault credential and NFT name, allowed credentials, owner key,
inbox credential, Minswap and Sundae order script hashes, max batcher fee.

### 4.2b `vault_inbox` (our spend script)

`on-chain/validators/vault_inbox.ak`. The vault can only use value in its one
NFT-bearing UTxO; anything else sent to its address is stuck. So DEX results
and refunds go to this inbox, and anyone may sweep it, but only into the
vault: the vault's NFT-bearing output must grow by at least everything taken
from the inbox (`lib/vault_inbox_logic.ak`).

### 4.3 tUSD (demo token)

Open mint, capped per transaction, preprod only. It gives the demo pair a
second asset.

## 5. Invariants (each gets an attack test)

1. The agent can only send funds to allowed destinations.
2. A DEX order placed from the vault always pays its output and refund to
   the vault's inbox, and only the owner can cancel it.
3. The agent cannot spend more than the daily limit, and never pays a fee
   with vault funds.
4. Inbox funds can only move into the vault.
5. The agent cannot change rules, add members, or close the vault.
6. The owner can always close the vault and get everything back.
7. With a stolen agent key, the worst case is bounded by the rules: trades
   within the limit, outputs back to the vault.
8. Funds never land at the vault's address outside its NFT UTxO (they would
   be stuck).

## 6. Off-chain

- **Adapters** with one interface (quote, build swap, build limit order,
  cancel) for Minswap V2 and Sundae V4 (official SDKs). Each adapter builds either a wallet transaction (owner signs)
  or a vault transaction (agent signs).
- **Data:** ADA/USD candlesticks from Kraken (the keyless on-chain price feeds
  for Cardano are no longer kept current), Liqwid
  markets (supply and borrow APY, utilization), and pool and lending yields.
  All from keyless public APIs.
- **Agent service:** holds the agent key, builds vault transactions, runs a
  local copy of the rules before submitting (so it fails fast, but the chain
  is what enforces them).
- **Keeper** (`off-chain/src/keeper/`): hosted inside the Worker
  (`apps/worker/src/keeper/`, one tick a minute), or run locally as a Node
  service (`just -f off-chain/Justfile keeper`, every 20 s by default). On each
  tick it sweeps the vault's inbox, reads the Minswap and
  Sundae pools, and checks each arbitrage rule (min gap, trade size,
  slippage, min profit, cooldown). When a rule fires it buys the token where
  it is cheap and sells the same amount where it is dear: two orders paid
  from the vault in one transaction, signed by the agent, so the vault's
  on-chain rules apply. It waits while the vault's daily limit is used up, and
  sweeps at most eight inbox UTxOs at a time, since anyone can pay into the
  inbox. Every check, trade and sweep is logged. Its HTTP API is described in
  the README. Hosted, changing a vault's rules needs a session started by a
  message the owner's wallet signed (CIP-8); the local service has no sign-in
  and answers only its own machine.
  Local prices are fake (`KEEPER_PRICES=fake`, local tests) or live
  (`KEEPER_PRICES=live`): Minswap V2 pools read through Koios, SundaeSwap V4
  pools through Sundae's API. Sundae's preprod ADA/tUSD pool is constant-sum
  (a fixed price), and the keeper quotes it at that price, not the reserve
  ratio. Sundae V4 orders are "basic" swap orders as the Sundae SDK's
  `swapIntent` places them (basic-order and fee constraints, the deployment's
  config token). The keeper places no new trade while the last one's orders
  are still open, and only the owner can cancel an order
  (`just -f off-chain/Justfile sundae-cancel`).
- **Wallet trades** (`apps/worker/src/trade/`): the Worker reads the pool,
  builds an unsigned Minswap or Sundae order (or a Minswap cancellation) that
  pays the user's own address, and submits it once their wallet has signed. A
  limit order is a Minswap order that waits for its minimum.
- **Chat bot:** OpenRouter model with fixed tools: market data, yields, lending
  rates, balances, a trade quote and an automation draft. It only drafts: a
  trade opens on the Trade page for the user to review and sign, and a rule is
  saved to the vault only when the user presses the button. From then on the
  agent executes it within the vault's rules, without asking again.

## 7. App

- **Header:** wallet connect, network labels.
- **Trade:** ADA/USD candlesticks, both venues' preprod prices, a swap and
  limit-order ticket (executes on preprod), open orders.
- **Earn:** yields across protocols, Liqwid markets (lend and borrow:
  data now, execution TBD), LP positions.
- **Vault:** create it, deposit, view the rules, agent activity, close the
  vault (which returns everything).
- **Automations:** create a trigger in plain words (from chat) or with a form,
  live monitor (gap between
  venues, last check, status), activity feed.
- **Chat:** a panel available on every tab.

## 8. Demo (about 3 minutes)

Use the [pitch deck](../docs/pitch.pdf) and [written pitch](../docs/pitch.md) alongside this walkthrough.

1. **0:00–0:30** Open Research without a wallet. Show where the data comes from. Switch to Trade
   and compare the two quotes for 15 test ADA. Explain the switch from mainnet data to Preprod.
2. **0:30–1:15** Ask the assistant to draft a 15 ADA trade when tUSD prices differ by at least
   1% on Minswap and SundaeSwap. Compare the current gap with the result after fees. Leave the draft
   off. Slide 5 shows a repeatable example if prices or the assistant are unavailable.
3. **1:15–2:00** Open the demo vault. Show its daily ADA limit, allowed exchanges and return address.
   In Automations, explain the keeper's minute-by-minute checks and the owner's pause control.
4. **2:00–2:35** Open the [recorded orders and fills](../README.md#deployed-on-preprod). Point out
   the single submission and separate settlements. Contrast this with the 600 ADA attempt that failed
   against a 500 ADA cap before submission.
5. **2:35–3:00** Explain the proposed $15 monthly plan for multiple rules and alerts. At 100 paying
   traders that would bring in $1,500 per month before costs. Invite the audience to test the free demo.

## 9. Build order

1. Vault + `vault_guard` + `vault_inbox` + attack tests (done), then deploy to preprod.
2. Minswap adapter (wallet and vault).
3. Sundae adapter.
4. Monitor + automation from the vault.
5. Frontend tabs, then chat bot.
6. Mainnet data: candlesticks, Liqwid, yields.
7. Limit orders, Dano Finance (stretch).

Cut first if late: Dano, then limit orders.

## 10. Open questions

1. How to demo lending execution (Liqwid Preview, mainnet, or data only).
2. Which lending protocol, if any, runs on preprod.
