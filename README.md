# AdaPilot

[Pitch deck (PDF)](docs/pitch.pdf) · [Written pitch](docs/pitch.md)

AdaPilot helps you research Cardano DeFi and automate trades within a daily ADA limit. An AI assistant compares
quotes and drafts rules for you to review. If you enable a rule, a separate bot can trade from your **agent vault**
without access to your wallet keys. Cardano validators check how much ADA can leave the vault each day and where
funds can go. Research uses mainnet data. Trading runs on **Preprod** with test funds on Minswap V2 and
SundaeSwap V4. See [Deployed on preprod](#deployed-on-preprod) for the transaction records.

**Live app:** https://cardano-hackathon.r13n.workers.dev. Everything runs there, on one Cloudflare Worker: research, trades
from your wallet, your own agent vault, and the keeper that runs its automations. Connect a wallet that is on Preprod;
test ADA is free from the [Cardano faucet](https://docs.cardano.org/cardano-testnets/tools/faucet).

Built for the Cardano DevX Hackathon 2026. The protocol side was scaffolded with
[cardano-init](https://github.com/input-output-hk/cardano-init) and composes IOG's
[ContractsLibrary](https://github.com/input-output-hk/contracts-library).

## What works today

| Area | Behaviour |
| --- | --- |
| Overview | Cardano TVL with 1-day and 7-day change, a one-year TVL chart, the largest protocols and TVL by category. |
| Research | Every Cardano DeFi protocol DefiLlama tracks (custodial exchanges excluded), with TVL on Cardano only, sorting, search, category filter and a detail page. |
| Trade (preprod) | Swap ADA and tUSD on Minswap V2 or SundaeSwap V4 from your own wallet, or place a limit order on Minswap. The page compares both exchanges live, shows every term before your wallet signs, and lists your open orders with a one-click cancel. ADA/USD candles come from Kraken. |
| Earn | Liqwid's lending and borrowing rates, with markets that are closing or almost fully lent out marked, and every Cardano yield pool DefiLlama tracks: APY split into base and reward, 30-day mean, TVL, stablecoin and impermanent-loss flags. |
| Portfolio | ADA, staking rewards and native tokens for a connected CIP-30 wallet (Lace, Eternl, …) or any pasted address. A stake address reads the whole wallet account. |
| Assistant | Answers questions about protocols, yields, lending rates and wallet balances, prices a trade, and turns a sentence like "arb ADA/tUSD when the gap is over 1%, 15 ADA a trade" into a rule you can add to your vault. It only drafts: you save the rule, and your wallet signs the trade. |
| Agent vault (preprod) | An on-chain vault the user owns and the agent co-signs. Our `vault_guard` lets vault funds go only to Minswap V2 / SundaeSwap V4 order scripts or the owner, makes every DEX order pay its result and refund to the vault's inbox and be cancellable only by the owner, and the agent pays every fee itself; a daily cap limits the outflow. Tested end to end on preprod with a real Minswap swap. |
| Keeper | The agent's automation service, running inside the Worker: every minute it compares the Minswap and SundaeSwap prices, and when an arbitrage rule matches, buys where the token is cheap and sells where it is dear, both orders paid from the vault in one transaction. It collects what the exchanges pay out and logs every check and trade. The same keeper also runs as a Node service for local work. |
| Vault and Automations pages | Create a vault, add ADA or tUSD and close it from a browser wallet (two signatures to create); see the balance, the daily spend against the cap and the on-chain rules. Watch both exchanges' prices and the gap, add, pause and delete arbitrage rules after signing in with the wallet, and follow the keeper's checks, trades and collections with links to each transaction. Visitors without a wallet see the team's demo vault, read live from the chain. |

Every figure shows where it came from and how old it is. Data the app bundled at build time is labelled as a snapshot,
stale data is flagged, and missing values stay blank instead of becoming zero.

Research is mainnet data; everything that moves funds runs on preprod. The app asks a wallet to sign a transaction in two
places: the Trade page (an order or its cancellation) and the Vault page (create, deposit, close). The Worker builds
them, and the wallet always shows the transaction first. Changing automations asks for one signed message instead,
which proves the vault is yours and moves nothing.

## Architecture

```mermaid
flowchart LR
  UI[React workspace<br/>apps/web] -->|same-origin /api| API[Cloudflare Worker<br/>apps/worker]
  API --> Research[(D1: research snapshots,<br/>jobs, outbox)]
  API --> Agent[Conversation Durable Object<br/>bounded agent: reads and drafts]
  API --> Trade[Trade builder<br/>unsigned orders, signature merge]
  Trade --> Chain
  Trade -->|the order the wallet signed| DEX
  Agent --> Research
  Agent --> Chain[Koios / Yaci<br/>chain reads]
  API --> Chain
  Cron[Cron, every minute] --> Ingest[Ingestion job<br/>one dataset per tick] --> Providers[(DefiLlama, Liqwid,<br/>Kraken)]
  Ingest --> Research
  UI -->|CIP-30: address, signatures| Wallet[Browser wallet]
  API --> Keeper[Keeper Durable Object<br/>vaults, rules, sign-in, agent key]
  Cron --> Keeper
  Keeper --> Chain
  Keeper -->|agent trades and sweeps| Vault[Agent vault on preprod<br/>smart wallet, vault_guard, daily cap]
  Vault -->|orders| DEX[Minswap V2, SundaeSwap V4]
  DEX -->|results and refunds| Inbox[vault_inbox]
  Inbox -->|sweep| Vault
```

| Path | What | Runtime |
| --- | --- | --- |
| `apps/web` | Vite + React workspace: TanStack Router and Query, Tailwind CSS, components from `packages/ui` | Browser |
| `apps/worker` | Hono API, D1 schema and migrations, data ingestion on cron, trade building, and Durable Objects for the assistant and the keeper | Cloudflare Workers |
| `packages/domain` | Cardano networks, asset ids, exact bigint amounts, bech32 addresses, public error codes | Anywhere |
| `packages/data` | DefiLlama, Liqwid and Kraken parsers: zod-validated, with provenance | Anywhere |
| `packages/adapters` | Minswap V2 and SundaeSwap V4: pool readers, quotes and order datums, tested byte for byte against real preprod orders | Anywhere |
| `packages/cardano` | Chain readers (Koios for preprod and mainnet, Blockfrost-compatible for the local Yaci devnet) wallet signatures (transactions and messages) and the agent's key | Anywhere |
| `packages/jobs` | Durable job claims in D1: leases fenced on the attempt, and an outbox written in the same transaction | Workers |
| `packages/agent-runtime` | The bounded agent: an exact tool registry, per-turn tool and time budgets, free models only | Workers |
| `packages/ui` | shadcn components on Base UI with the app theme | Browser |
| `on-chain/`, `off-chain/`, `devnet/`, `blueprint/`, `spec/` | The Cardano protocol from cardano-init: Aiken validators, MeshJS transactions, Yaci devnet | Cardano |
| `research/data` | Dated data snapshots served until live ingestion has run | — |

### Design choices

- **The assistant cannot move money.** Its tools read data or draft. A draft reaches the browser as a card only after
  the host checks it against fixed limits, and only the user's click can save a rule or open a trade, which their own
  wallet then signs. The host, not the model, works out what a rule would earn after fees. There is no signing,
  submission, HTTP or write tool, and a tool outside the approved list is refused before it runs. Text from outside
  sources reaches the model wrapped as untrusted data.
- **The Worker never holds a user's key.** It builds an unsigned transaction from the wallet's address and reads the pool
  itself, so a browser cannot supply a false price. When the signature comes back, it is verified against that exact
  transaction and added without touching the body, so what is sent is what was signed.
- **The agent's key is worth little on its own.** The keeper holds one key, as a Worker secret. Every vault's on-chain
  rules limit it to orders on the two exchanges that pay back into the same vault, within the owner's daily limit. It
  cannot withdraw, pay itself or cancel an order, and it pays its own network fees.
- **Only a vault's owner can steer its agent.** Adding, pausing or deleting a rule needs a session that starts with a
  message signed by the owner's wallet (CIP-30 `signData`, CIP-8). The Worker checks the signature, that the key is the
  vault owner's, and that it handed out that message itself, once, in the last five minutes.
- **Limits live in the host, not the prompt.** Each turn gets at most 12 tool calls and 90 seconds, each client a
  rate limit, and the deployment a cap on concurrent runs. Only free OpenRouter models are accepted, with no paid
  fallback.
- **Provider data is untrusted.** Every provider's response is decoded and validated before use. A Minswap pool counts
  only if it holds Minswap's authentication token, and a price feed is marked stale when its newest point is old, even if
  it was just fetched. Stored research
  is kept in the provider's raw shape and parsed again on every read, so the database never vouches for data the
  parser has not seen.
- **Background work is durable.** Cron only wakes the Worker; due work lives in D1. Claims are fenced on the attempt
  number, so a worker that lost its lease can neither finish the job nor publish its result.

## Getting started

### Run the frontend on Preprod

Install Node 26, pnpm 12.29.0, Just and Aiken v1.1.24. Then run this command from the repository root.

```bash
just preprod
```

This installs the locked packages, builds the contracts, migrates a local D1 database and starts the web app
with its Worker. Open the URL Vite prints. Research, the demo vault and Preprod quotes work with public data.

To use your own Preprod provider key, copy [apps/worker/.env.example](apps/worker/.env.example) to
`apps/worker/.dev.vars`, set `KOIOS_API_TOKEN` and restart the command. Keep this file private.
For the assistant set `OPENROUTER_API_KEY`. To run your own vault, set `AGENT_SIGNING_KEY` to a fresh
64-character hex test key and fund its address with test ADA. The Worker never needs your wallet seed.

### Manual setup

Requirements: Node 26 (see `.nvmrc`) and pnpm 12.

```bash
npm install -g pnpm@12.29.0
pnpm install
pnpm --filter @ch/worker db:migrate:local   # create the local D1 database
cp -n apps/worker/.env.example apps/worker/.dev.vars
pnpm dev                                         # one dev server: the web app and the Worker
```

The vault needs its compiled contracts: run `just build` once (it needs [Aiken](https://aiken-lang.org)) before
`pnpm dev`, and set `AGENT_SIGNING_KEY` in `.dev.vars` to 64 hex characters. `just frontend` starts the app with the
Node keeper instead of the Worker's own (see [Protocol API](#protocol-api)).

Open the URL Vite prints. Research, yields and portfolio work without any keys. For the assistant, add an
[OpenRouter](https://openrouter.ai) key to `apps/worker/.dev.vars`; without one, chat says it is unavailable and
everything else keeps working.

Locally, research is served from the bundled snapshot until the scheduled ingestion stores a live one. To refresh the
snapshots themselves, run `node scripts/collect-research.mjs` (DefiLlama) and `node scripts/collect-markets.mjs`
(Liqwid and Kraken).

### Commands

```bash
pnpm dev          # the web app and the Worker on one Vite dev server
pnpm check        # what CI runs: Biome, typecheck, tests, build, Knip and pnpm audit
pnpm test         # every app and package; Worker code is tested inside workerd with a real local D1
pnpm format       # Biome, with fixes
just test         # the protocol: Aiken validators, off-chain tests and the devnet integration test
```

Run one package's tests with `pnpm --filter @ch/worker test` (or `@ch/domain`, `@ch/jobs`, …).

After changing the Worker's `wrangler.jsonc`, regenerate its types with `pnpm --filter @ch/worker types`. After
changing a table in `apps/worker/src/db/schema.ts` or `packages/jobs/src/schema.ts`, generate a migration with
`pnpm --filter @ch/worker db:generate` and commit it with the schema change.

### Configuration

The Worker is configured in `apps/worker/wrangler.jsonc`. Preprod is the default environment; `--env mainnet` uses its
own database.

| Variable | Purpose |
| --- | --- |
| `CARDANO_NETWORK` | `preprod`, `preview`, `mainnet` or `devnet`. Decides which addresses are accepted and where balances are read. |
| `PI_MODEL_ID` | The assistant's OpenRouter model. Only free models (`…:free` or `openrouter/free`) are accepted. |
| `AGENT_GUEST_TURNS_PER_15_MIN`, `AGENT_MAX_ACTIVE_RUNS` | Per-client and deployment-wide limits on assistant turns. |
| `OPENROUTER_API_KEY` (secret) | Model access for the assistant. |
| `AGENT_SIGNING_KEY` (secret) | The vault agent's Ed25519 key, as 64 hex characters. Preprod only. Its address needs some test ADA for network fees. |
| `KOIOS_API_TOKEN` (secret, optional) | Higher rate limits for everything read from the chain. |
| `DEVNET_INDEXER_URL` (optional) | Read balances from a local Yaci devnet when `CARDANO_NETWORK=devnet`. |

The preprod database id in `wrangler.jsonc` is the deployed one; the mainnet id is a placeholder. To deploy your own
copy, create a D1 database, put its id in `wrangler.jsonc`, apply the migrations with
`wrangler d1 migrations apply <name> --remote`, then run `just build` (the contracts go into the Worker), `pnpm build`,
and `wrangler deploy` in `apps/web`. The first deploy needs `--secrets-file` with both secrets.

### Dependency policy

`pnpm-workspace.yaml` pins one exact version of each dependency in a catalog. pnpm refuses any release younger than a
day (`minimumReleaseAge`), fails if a package loses the provenance its earlier releases had (`trustPolicy`), allows
no git or tarball sub-dependencies, and runs install scripts only for the packages listed under `allowBuilds`.

## The protocol (cardano-init)

```bash
just build    # build the validators first so the blueprint exists, then the off-chain library
just test     # validator tests, off-chain tests, then the devnet integration tests (vault and keeper)
just clean
```

To reproduce the full CI run on Linux x64, install Yaci with
`npm install -g @bloxbean/yaci-devkit@0.12.0`, then run `just build` and
`CARDANO_INIT_REQUIRE_DEVNET=1 just test`. The first off-chain pass runs unit tests.
The second pass exercises the vault and keeper against a fresh local chain.
Without Yaci installed, plain `just test` skips that chain.

Our validators (`on-chain/validators/`) use IOG's ContractsLibrary.

| Validator | Kind | What it enforces |
| --- | --- | --- |
| `vault_guard` | withdraw-0 rule script, run on every vault spend | Vault value goes only to allowed credentials (DEX order scripts, the owner) or back to the vault; everyone else gets back at most what they put in, so the agent pays every fee itself; no hidden outflows (deposits, proposals, donations). Minswap V2 and SundaeSwap V4 orders must pay their result and refund to the inbox, be cancellable only by the owner, and cap the batcher fee. |
| `vault_inbox` | spend | DEX results land here; anyone may sweep them, but only into the vault (its NFT-bearing output must grow by at least what leaves the inbox). |
| `tusd` | mint | Demo stablecoin: anyone may mint up to 10,000 per transaction. Preprod only. |

The vault itself is ContractsLibrary's `smart_wallet` (owner = admin; members owner + agent, threshold 1, kept in a
ContractsLibrary Settings UTxO) with the library's `lovelace_spending_period_limit` as the daily cap. 33 Aiken tests
cover the rules and the attacks against them (the agent paying itself or a stranger, pocketing vault tokens, a DEX
order paying the agent or letting it cancel, sweeping the inbox elsewhere, …), and the devnet tests run the whole flow.

Drive it with `just -f off-chain/Justfile <recipe>`; keys go in `off-chain/.env.local` (see
[`off-chain/.env.example`](off-chain/.env.example): `MNEMONIC` for the owner, `AGENT_MNEMONIC` for the agent, and a
`BLOCKFROST_PROJECT_ID` or `DEMETER_API_KEY` for preprod):

```bash
just -f off-chain/Justfile vault-create <agent address> <daily limit ADA>   # member list + vault, saves vault.json
just -f off-chain/Justfile deposit <ada>
just -f off-chain/Justfile agent-swap <ada> <token unit> 3 minswap|sundae  # the agent swaps from the vault
just -f off-chain/Justfile sweep                                           # inbox -> vault
just -f off-chain/Justfile status                                          # balance, daily spend, inbox
just -f off-chain/Justfile keeper                                          # the automation service, API on :8790
just -f off-chain/Justfile sundae-cancel <order tx#ix>                    # the owner cancels a Sundae order
just -f off-chain/Justfile close                                           # the owner takes everything back
```

- **On-chain (`on-chain/`, Aiken).** Its build writes the CIP-57 blueprint to `blueprint/plutus.json`, which the
  off-chain code reads.
- **Off-chain (`off-chain/`, MeshJS).** Builds and submits the protocol's transactions. It is a member of the pnpm
  workspace, so `pnpm install` covers it.
- **Devnet (`devnet/`, Yaci DevKit).** `just test-integration` starts a throwaway chain, runs the integration tests
  against it and tears it down. `just -f devnet/Justfile dev` keeps one running and writes its connection details to
  `.env`.
- **Spec.** [`spec/protocol.md`](spec/protocol.md): actors, validators, transactions and invariants. The
  ContractsLibrary is pre-release and not audited.

The protocol's network is set by `CARDANO_NETWORK` in [`.env`](.env). It targets **preprod**, the hackathon's
deployment network. Public networks need a [Blockfrost](https://blockfrost.io) project id (`BLOCKFROST_PROJECT_ID`) or
a [Demeter](https://demeter.run) API key (`DEMETER_API_KEY`).

## Protocol API

The keeper is also the API for everything vault-related: every user's vault, its automations and activity, the live
market, and the transactions a user signs. A vault is addressed by its owner's wallet address, and no user's key ever
reaches the server. It runs in two places with the same trading logic (`off-chain/src/keeper/`):

- **In the Worker** (`apps/worker/src/keeper/`), under `/api/keeper`. One Durable Object keeps the records and, woken by
  cron every minute, works through the vaults that have something to do. This is what the live app uses.
- **As a Node service** on `http://localhost:8790`, started by `just frontend`, for work on one machine. It has no
  sign-in, so it listens on localhost only and answers only pages served from there. It can also run on simulated
  prices.

| Endpoint | What |
| --- | --- |
| `GET /market` | Live Minswap and Sundae prices and the gap |
| `GET /vaults/:owner` | The vault: ADA, tokens, today's spending against the limit, the inbox (`vault: null` if none) |
| `POST /vaults/:owner/challenge`, `/vaults/:owner/sign-in` | A message for the owner's wallet to sign, then a session for it (Worker only) |
| `GET`, `POST /vaults/:owner/rules`; `PATCH`, `DELETE /vaults/:owner/rules/:id` | The vault's automations. In the Worker, changes need `Authorization: Bearer <session>` |
| `GET /vaults/:owner/activity` | Every check, trade and sweep, newest first |
| `POST /tx/vault/create` | `{ owner, dailyLimitAda }`: the member list, then (call again) the vault |
| `POST /tx/vault/deposit`, `/tx/vault/close` | Unsigned transactions for the owner. The Node service also has `/tx/sundae/cancel` |
| `POST /tx/submit` | `{ tx, witnessSet }`: adds the wallet's CIP-30 witness set and submits |

Transactions come back unsigned (`{ tx, txHash }`); the browser wallet signs them with `signTx(tx, true)` and the
app posts the witness set to `/tx/submit`. A 409 means "not yet" (for example, waiting for the member list to
confirm before the vault can be built). Reading is open, like the chain itself: anyone who knows a vault's owner can
see its rules and activity.

## Deployed on preprod

The demo vault (its parameters are in [`off-chain/vault.json`](off-chain/vault.json)). Our validators are
parameterised per vault, so these are this vault's instances:

| What | Address / hash |
| --- | --- |
| Vault (ContractsLibrary smart wallet) | `addr_test1wr6zc9cvhcqqdc0p2f9y9k0ty6lv233900yaqr4vcsqum2smlq04t` (script `f42c170cbe0006e1e1524a42d9eb26bec546257bc9d00eacc401cdaa`) |
| Vault NFT | policy `f42c170cbe0006e1e1524a42d9eb26bec546257bc9d00eacc401cdaa`, name `VAULT` |
| `vault_guard` (registered stake credential) | `083fbedeedea416b4f3a552d17b49a798cbf50f10299b7316b939e8d` |
| Daily limit (`lovelace_spending_period_limit`, 500 ADA a day from midnight UTC) | `37fa2d9fbbd2db8face3c4f102cf653512509dcf09c37b845a6e9b64` |
| `vault_inbox` | `addr_test1wrc7ln9h3ahatp4ml2v7w852f9a2agtswgndqvgd3h4406cfd8mw3` (script `f1efccb78f6fd586bbfa99e71e8a497aaea1707226d0310d8deb57eb`) |
| Member list (ContractsLibrary Settings) | `addr_test1wzddpvradse3qcx8s8thuqvd0duwn3dyvkvqr46cg8cpuhsaxn8js` (policy `9ad0b07d6c331060c781d77e018d7b78e9c5a4659801d75841f01e5e`) |
| `vault_guard` stake address | `stake_test17qyrl0k7ah4yz6608f2j69a5nfuce06s7ypfnde3dwfeargmjec6p` |
| Daily limit stake address | `stake_test17qml5tvlh0fdhravu0z0zqk0v563y5yaeuyux7uytfhfkeqnv3pyj` |
| tUSD traded on both exchanges (external policy) | `2683585ff7507ed47ab20d4343a30bd656bed81d8e9c510ffed820b0` |
| AdaPilot demo tUSD (Plutus V3 minting policy) | `e020f3f2030b684ede8628a22ae4477bb0e2a54df76f4b0a9e4e3f05` |
| Minswap V2 order script (allowed) | `da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a` |
| SundaeSwap V4 order script (allowed) | `2d066c461f37f3a41d2b2e57df0bff04cdf1ac799d06cb103f685ff2` |

**Demo token.** The [first mint on Preprod](https://preprod.cardanoscan.io/transaction/fb922b501d327cb97b57a05028905208a46c7e7e0cc3d3db60c7445527311881)
ran the [AdaPilot tUSD validator](on-chain/validators/tusd.ak) in block 5,525,003.
It minted 1,000,000 base units, or 1 demo tUSD using the [six-decimal convention](off-chain/src/tusd.ts).
The keeper integration test uses this policy. Minswap and SundaeSwap trade the separate
`2683585f…` asset listed above. Check the policy ID before funding a vault.

**Vault transactions on Preprod**

1. Member list published: [`29509a2b…`](https://preprod.cardanoscan.io/transaction/29509a2bb5c12ba133ec18fdf670dc6db7b0c55dc62dac1ad51250b243f167df)
2. Vault created, rules registered: [`032ef9c3…`](https://preprod.cardanoscan.io/transaction/032ef9c3c807f5165d9846f39eb9e65a489aaf49df216ef7beb8cf66ca3ba3ad)
3. 1,000 ADA deposited: [`2f64dc69…`](https://preprod.cardanoscan.io/transaction/2f64dc6957c9baf8f58dcf48268638abd69fc7c9d691120f7a0e5aabc4833d40)
4. The agent swaps 50 ADA for tUSDM on Minswap from the vault, approved on-chain by the vault's rules: [`572c97a5…`](https://preprod.cardanoscan.io/transaction/572c97a5cfa1dbd12ad813fdad41e67ddb9fc0a2f805931b639d1feb6b97a940)
5. Minswap's batcher fills it at the quoted price and pays the inbox: [`baec60ec…`](https://preprod.cardanoscan.io/transaction/baec60ec8ab35030cdff5cf620c752968189832e7a4b624b1a5fc71c3f0e5015)
6. The inbox is swept into the vault: [`3b771e63…`](https://preprod.cardanoscan.io/transaction/3b771e63e026a6424ac643981550d5e63c06ff24b43fa71d2bb5658a57da0db8)

The agent paying itself, paying a stranger, or sending 600 ADA past the 500 ADA daily cap are all rejected by the
vault's scripts on preprod, before anything is submitted.

The keeper, live on preprod (`KEEPER_PRICES=live`), on the ADA/tUSD pair both DEXes list (tUSD costs 1.89 ADA on
Sundae's fixed-price pool and 2.01 on Minswap, a 6.3% gap):

1. It buys tUSD on SundaeSwap with 15 ADA and sells tUSD on Minswap, both orders paid from the vault in one
   transaction: [`1f250985…`](https://preprod.cardanoscan.io/transaction/1f250985bfb2ee6024411ab4c3844505d71325f9543da25bab50cff883e6a9c5)
2. Sundae's scooper fills the buy at the quote, 7.91025 tUSD to the inbox: [`742a4716…`](https://preprod.cardanoscan.io/transaction/742a47160c936559078ad95ef39fe78faeffecc6c61574491616e526c7e8d48d)
3. Minswap's batcher fills the sell at the quote, 15.740457 ADA to the inbox: [`eac81363…`](https://preprod.cardanoscan.io/transaction/eac81363a7a62c5c810405e9b7e5733dcbd9e2e77688bc5ee7ecb57efebe2235)
4. The keeper sweeps both into the vault on its next ticks.

## Roadmap

1. **Agent vault (on-chain), built and on preprod.** A vault on ContractsLibrary's Smart wallet and Settings: the
   user is the admin, and the assistant's key can spend only within on-chain limits the user sets (a daily cap,
   allow-listed DEX order scripts, DEX orders that pay back to the vault). The app's Vault page creates, funds and
   closes it. Next: partial withdrawals, editing the rules in place, and an on-chain slippage check.
2. **Trading from your wallet, built and on preprod.** Swaps on both exchanges, limit orders on Minswap, open orders and
   cancellation. Next: more pairs, then mainnet.
3. **Automations, built and on preprod.** The keeper, its API, the Automations page, and rules drafted from chat, all
   hosted in the Worker behind wallet sign-in. Next: more pairs, and rules beyond price gaps.
4. **Lending and an MCP server.** Liqwid's rates are in the app; lending from it is next, then a Cardano MCP server so
   other agents can use the same data.

## Team

- Aleksa Urosevic: protocol, validators, the agent vault, the keeper.
- Tanish Baansal: app, web workspace, Worker API, assistant, DEX adapters.
