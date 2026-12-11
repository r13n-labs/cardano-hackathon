# Cardano Hackathon: an AI assistant and agent vault for Cardano DeFi

This app is a workspace for researching and, later, acting on Cardano DeFi. It brings protocol research, yields, wallet
balances and an assistant into one place, and is built so the assistant can watch markets around the clock without
ever holding your keys.

Built for the Cardano DevX Hackathon 2026. The protocol side was scaffolded with
[cardano-init](https://github.com/input-output-hk/cardano-init) and composes IOG's
[ContractsLibrary](https://github.com/input-output-hk/contracts-library).

## What works today

| Area | Behaviour |
| --- | --- |
| Overview | Cardano TVL with 1-day and 7-day change, a one-year TVL chart, the largest protocols and TVL by category. |
| Research | Every Cardano DeFi protocol DefiLlama tracks (custodial exchanges excluded), with TVL on Cardano only, sorting, search, category filter and a detail page. |
| Yields | Cardano yield pools with APY split into base and reward, 30-day mean, TVL, stablecoin and impermanent-loss flags. |
| Portfolio | ADA, staking rewards and native tokens for a connected CIP-30 wallet (Lace, Eternl, …) or any pasted address. A stake address reads the whole wallet account. |
| Assistant | A chat assistant that answers with read-only tools: protocols, one protocol's details, yields and wallet balances. Answers stream live and say how fresh their data is. |

Every figure shows where it came from and how old it is. Data the app bundled at build time is labelled as a snapshot,
stale data is flagged, and missing values stay blank instead of becoming zero.

The workspace is read-only for now: it never asks a wallet to sign anything. Execution (swaps, lending), the on-chain
agent vault and automations are the next phases; see [Roadmap](#roadmap).

## Architecture

```mermaid
flowchart LR
  UI[React workspace<br/>apps/web] -->|same-origin /api| API[Cloudflare Worker<br/>apps/worker]
  API --> Research[(D1: research snapshots,<br/>jobs, outbox)]
  API --> Agent[Conversation Durable Object<br/>bounded agent, read-only tools]
  Agent --> Research
  Agent --> Chain[Koios / Yaci<br/>chain reads]
  API --> Chain
  Cron[Cron, every minute] --> Ingest[Ingestion job<br/>one dataset per tick] --> DefiLlama[(DefiLlama)]
  Ingest --> Research
  UI -->|CIP-30, read address only| Wallet[Browser wallet]
```

| Path | What | Runtime |
| --- | --- | --- |
| `apps/web` | Vite + React workspace: TanStack Router and Query, Tailwind CSS, components from `packages/ui` | Browser |
| `apps/worker` | Hono API, D1 schema and migrations, research ingestion on cron, the assistant's Durable Objects | Cloudflare Workers |
| `packages/domain` | Cardano networks, asset ids, exact bigint amounts, bech32 addresses, public error codes | Anywhere |
| `packages/data` | DefiLlama parsers: zod-validated, Cardano-only, with provenance | Anywhere |
| `packages/cardano` | Chain readers: Koios for preprod and mainnet, Blockfrost-compatible for the local Yaci devnet | Anywhere |
| `packages/jobs` | Durable job claims in D1: leases fenced on the attempt, and an outbox written in the same transaction | Workers |
| `packages/agent-runtime` | The bounded agent: an exact tool registry, per-turn tool and time budgets, free models only | Workers |
| `packages/ui` | shadcn components on Base UI with the app theme | Browser |
| `on-chain/`, `off-chain/`, `devnet/`, `blueprint/`, `spec/` | The Cardano protocol from cardano-init: Aiken validators, MeshJS transactions, Yaci devnet | Cardano |
| `research/data` | A dated DefiLlama snapshot served until live ingestion has run | — |

### Design choices

- **The assistant cannot move money.** Its tools only read research data and chain balances. It has no signing,
  submission, HTTP or write capability, and a tool outside the approved list is refused before it runs. Text from
  outside sources reaches the model wrapped as untrusted data.
- **Limits live in the host, not the prompt.** Each turn gets at most 12 tool calls and 90 seconds, each client a
  rate limit, and the deployment a cap on concurrent runs. Only free OpenRouter models are accepted, with no paid
  fallback.
- **Provider data is untrusted.** DefiLlama and Koios responses are decoded and validated before use. Stored research
  is kept in the provider's raw shape and parsed again on every read, so the database never vouches for data the
  parser has not seen.
- **Background work is durable.** Cron only wakes the Worker; due work lives in D1. Claims are fenced on the attempt
  number, so a worker that lost its lease can neither finish the job nor publish its result.

## Getting started

Requirements: Node 26 (see `.nvmrc`) and pnpm 12.

```bash
npm install -g pnpm@12.29.0
pnpm install
pnpm --filter @ch/worker db:migrate:local   # create the local D1 database
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
pnpm dev                                         # one dev server: the web app and the Worker
```

Open the URL Vite prints. Research, yields and portfolio work without any keys. For the assistant, add an
[OpenRouter](https://openrouter.ai) key to `apps/worker/.dev.vars`; without one, chat says it is unavailable and
everything else keeps working.

Locally, research is served from the bundled snapshot until the scheduled ingestion stores a live one. To refresh the
snapshot itself, run `node scripts/collect-research.mjs`.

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
| `KOIOS_API_TOKEN` (secret, optional) | Higher rate limits for balance reads. |
| `DEVNET_INDEXER_URL` (optional) | Read balances from a local Yaci devnet when `CARDANO_NETWORK=devnet`. |

The database ids in `wrangler.jsonc` are local placeholders. Create real D1 databases before deploying.

### Dependency policy

`pnpm-workspace.yaml` pins one exact version of each dependency in a catalog. pnpm refuses any release younger than a
day (`minimumReleaseAge`), fails if a package loses the provenance its earlier releases had (`trustPolicy`), allows
no git or tarball sub-dependencies, and runs install scripts only for the packages listed under `allowBuilds`.

## The protocol (cardano-init)

```bash
just build    # build the validators first so the blueprint exists, then the off-chain library
just test     # validator tests, off-chain tests, then the devnet integration test
just clean
```

- **On-chain (`on-chain/`, Aiken).** Its build writes the CIP-57 blueprint to `blueprint/plutus.json`, which the
  off-chain code reads.
- **Off-chain (`off-chain/`, MeshJS).** Builds and submits the protocol's transactions. It is a member of the pnpm
  workspace, so `pnpm install` covers it.
- **Devnet (`devnet/`, Yaci DevKit).** `just test-integration` starts a throwaway chain, runs the integration tests
  against it and tears it down. `just -f devnet/Justfile dev` keeps one running and writes its connection details to
  `.env`.
- **Agent vault.** A ContractsLibrary (beta) **Smart wallet** owned by the user, with the agent as a co-signer whose
  every spend must pass our `vault_guard` (funds go only to Minswap/Sundae orders or the owner; orders pay back to the
  vault's inbox) and the library's daily limit. DEX results land in `vault_inbox` and can only be swept into the
  vault. Spec: [`spec/protocol.md`](spec/protocol.md). The library is pre-release and not audited.

The protocol's network is set by `CARDANO_NETWORK` in [`.env`](.env). It targets **preprod**, the hackathon's
deployment network. Public networks need a [Demeter](https://demeter.run) API key (`DEMETER_API_KEY`).

## Roadmap

1. **Agent vault (on-chain), built.** A vault on ContractsLibrary's Smart wallet and Settings: the user is the
   admin, and the assistant's key can spend only within on-chain limits the user sets (a daily cap, allow-listed DEX
   order scripts, DEX orders that pay back to the vault). Next: a slippage check and the preprod deployment.
2. **Wallet sign-in and the first swap.** CIP-8 sign-in, then a full swap: quote, plan, policy checks, review,
   wallet signature, submission and confirmation.
3. **Automations.** Natural-language rules, such as watching the ADA price across two DEX pools, evaluated on a
   schedule. They notify or propose an action, and execute only through the vault's limits.
4. **Trading, lending and an MCP server.** A candlestick trade view, a lending adapter, and a Cardano MCP server for
   other agents.
