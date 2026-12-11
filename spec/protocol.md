# Protocol specification (working name TBD)

Status: draft for team review, 2026-12-11. Nothing here is built yet.

## 1. Scope

1. Integrate SundaeSwap V3 and/or Minswap V2, with a candlestick chart UI for swapping.
2. Lending through Liqwid.
3. Tabs: Trade, Earn, Vault, Automations.
4. Chat bot in the UI.
5. A smart-wallet vault: Cardano contracts that limit what the bot can do.
6. Demo: an arbitrage monitor between Sundae and Minswap, executed through the
   vault (our own two demo pools if the DEXes don't work on preprod).

Postponed: DefiLlama-style research tab.

## 2. Networks

| What | Network | Why |
| --- | --- | --- |
| Our contracts (vault, rules, demo pools) | preprod | Hackathon rules |
| Swaps and orders the app executes | preprod | Free test funds, judges can try it |
| Prices, candlesticks, pool and lending data, yields, arb monitor feed | mainnet, read-only | Real numbers. Keyless public APIs, no wallet |
| Liqwid | mainnet data for now | Liqwid has no preprod deployment (only Preview). How we demo lending execution is decided later |

Every number in the UI says which network it comes from.

## 3. Actors

| Actor | Role |
| --- | --- |
| Owner | The user. Trades manually from their wallet, creates and controls their vault. |
| Agent | The bot's key. A vault member that can spend, but only when every rule script approves. |
| DEX batchers | Minswap and Sundae operators that execute orders sent to their order addresses. |
| Team | Runs the agent service and the demo pools. Has no power over any vault. |

## 4. On-chain components

### 4.1 Agent vault (ContractsLibrary smart wallet)

One vault per owner, built from the library's `smart_wallet`:

- **Admin = the owner's key.** Only the owner creates the vault, changes its
  rules (`UpdatePermissions`) or closes it (`Close`, which returns everything).
- **Members = {owner, agent}, threshold 1**, read from a ContractsLibrary
  Settings UTxO, as the smart wallet requires. Either key can sign a spend.
- **Every spend runs all rule scripts** (withdraw-0 scripts in the vault's
  `spenders` map). The agent cannot skip one or change them.

Rule scripts, all from the library unless marked:

| Rule | Library script | Demo setting |
| --- | --- | --- |
| Where funds may go | `payment_staking_allow_list` | Minswap V2 order script, Sundae V3 order script, our demo pools, the owner's address |
| DEX orders pay back to the vault | `recipient_datum_check` | Payouts to a DEX order address must carry a datum whose receiver field equals the vault address (`constr` check with `equals` on that field, `anything` on the rest) |
| Daily limit | `lovelace_spending_period_limit` | e.g. 500 ADA per 24 h |
| Fee cap | `fee_cap` | e.g. 1 ADA per transaction |
| Which tokens | `asset_allow_list` | ADA, tUSD, and the demo pair's tokens |

To verify on day 1:
- The exact Minswap and Sundae order datum layouts, so the receiver-field check
  is right. If the library check can't express it, we write our own rule
  script (`dex_order_check`) for that one check.
- The library is a pre-release (v0.x, unaudited), and its versions must be
  pinned together: the scaffold's Aiken lib is at v0.1.0 and the npm package at
  0.2.0.

### 4.2 Demo pools (only if needed)

Fallback if Minswap or Sundae orders don't fill on preprod (batchers not
running). Two minimal constant-product pools of our own, "Venue A" and
"Venue B", same pair, no batcher: a swap is one transaction against the pool.

- Pool datum: the two assets plus the fee. Reserves are the pool UTxO's value.
- Pool NFT (one-shot mint) marks the real pool.
- Swap: the constant product with fee does not decrease, the continuing output
  goes back to the same address with the NFT, and the datum is unchanged.
- Liquidity: only the team key adds or removes it (no LP tokens, demo only).

### 4.3 tUSD (demo token)

Open mint, capped per transaction, preprod only. It gives the demo pair a
second asset.

## 5. Invariants (each gets an attack test)

1. The agent can only send funds to allowed destinations.
2. A DEX order placed from the vault always pays its output back to the vault.
3. The agent cannot spend more than the daily limit, or pay more than the fee cap.
4. The agent cannot move tokens outside the allow list.
5. The agent cannot change rules, add members, or close the vault.
6. The owner can always close the vault and get everything back.
7. With a stolen agent key, the worst case is bounded by the rules: trades
   within the limit, outputs back to the vault.
8. Demo pools: the constant product never decreases, and only the real pool
   (with the NFT) counts.

## 6. Off-chain

- **Adapters** with one interface (quote, build swap, build limit order,
  cancel) for Minswap V2 (official SDK), Sundae V3 (official SDK) and the
  demo pools. Each adapter builds either a wallet transaction (owner signs)
  or a vault transaction (agent signs).
- **Data:** mainnet prices and candlesticks from Minswap and Sundae, Liqwid
  markets (supply and borrow APY, utilization), and pool and lending yields.
  All from keyless public APIs.
- **Agent service:** holds the agent key, builds vault transactions, runs a
  local copy of the rules before submitting (so it fails fast, but the chain
  is what enforces them).
- **Monitor:** watches price gaps between venues, evaluates automations, and
  executes from the vault when a trigger fires. Logs every check and action
  for the UI.
- **Chat bot:** OpenRouter model with fixed tools: market data, yields, quote,
  swap, limit order, cancel, create automation. In Wallet mode it shows a
  review card and the user signs. In Vault mode the agent executes within the
  rules.

## 7. App

- **Header:** wallet connect, a Wallet/Vault switch, network labels.
- **Trade:** mainnet candlesticks, the venue's price, a swap and limit-order
  ticket (executes on preprod), open orders.
- **Earn:** yields across protocols, Liqwid markets (lend and borrow:
  data now, execution TBD), LP positions.
- **Vault:** create it, deposit and withdraw, view and edit rules, agent
  activity, close the vault.
- **Automations:** create a trigger in plain words, live monitor (gap between
  venues, last check, status), activity feed.
- **Chat:** a panel available on every tab.

## 8. Demo (about 3 minutes)

1. Earn: real yields and Liqwid rates.
2. Trade: manual swap and limit order from the wallet.
3. Vault: create it with rules (venues only, 500 ADA/day, outputs back to the vault).
4. Automations: "arb ADA/tUSD between Minswap and Sundae if the gap is over 1%".
   The monitor goes live.
5. We move one preprod pool's price. The agent executes from the vault, no signature.
6. We make the agent try to overspend or pay itself. The chain rejects it.

## 9. Build order

1. Day-1 checks: do Minswap and Sundae orders fill on preprod; order datum layouts.
2. Vault + rules + attack tests, deployed to preprod.
3. Minswap adapter (wallet and vault).
4. Monitor + automation from the vault (demo pools if needed).
5. Frontend tabs, then chat bot.
6. Mainnet data: candlesticks, Liqwid, yields.
7. Sundae adapter, limit orders.

Cut first if late: limit orders, then the Sundae adapter.

## 10. Open questions

1. Product name.
2. How to demo lending execution (Liqwid Preview, mainnet, or data only).
3. Whether Minswap and Sundae work on preprod (day-1 check), which decides
   whether the demo pools are needed.
