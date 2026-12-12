import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { deserializeAddress, type MeshWallet } from "@meshsdk/core";

import { hasBundledBlueprint } from "./chain.js";
import {
  type ChainEnv,
  createProvider,
  createWalletFromEnv,
  loadEnv,
  loadVault,
  resolveNetwork,
  saveVault,
  VAULT_FILE,
  waitForTx,
} from "./node.js";
import {
  AgentVault,
  createVault,
  launchVaultSettings,
  MINSWAP_V2_PREPROD_ORDER_SCRIPT,
  readPeriodState,
  SUNDAE_V4_PREPROD_ORDER_SCRIPT,
} from "./vault.js";
import { mintTusd, tusdAssetUnit } from "./tusd.js";

// Command-line driver for the agent vault. It submits real transactions when
// the blueprint is bundled and the environment is set (see .env.example), and
// prints guidance otherwise.
//
//   pnpm start                              status: blueprint, env, vault
//   tsx src/cli.ts agent                    the agent wallet's address and key hash
//   tsx src/cli.ts vault-create <agent> <dailyLimitAda>
//   tsx src/cli.ts deposit <ada>
//   tsx src/cli.ts sweep                    move the inbox into the vault
//   tsx src/cli.ts close                    owner takes everything back
//   tsx src/cli.ts mint-tusd <amount>       demo stablecoin, up to 10,000 per tx

const ADA = 1_000_000;

/** Step 1 of vault-create (the member list) is kept here until step 2 lands. */
const PENDING_FILE = "vault.pending.json";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function requireEnv(): ChainEnv {
  if (!hasBundledBlueprint()) {
    throw new Error("No blueprint bundled. Build on-chain first: just build-on-chain");
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(`Missing configuration: ${env.missing.join(", ")}. See .env.example.`);
  }
  return env.env;
}

/** The owner's wallet, the agent's (when AGENT_MNEMONIC is set), and the network, on one provider. */
async function connect(env: ChainEnv) {
  const provider = createProvider(env.provider);
  const owner = await createWalletFromEnv(env, env.mnemonic, provider);
  const agent = env.agentMnemonic
    ? await createWalletFromEnv(env, env.agentMnemonic, provider)
    : undefined;
  const network = await resolveNetwork(env, provider);
  return { provider, owner: owner.wallet, agent: agent?.wallet, network };
}

function keyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`${address} has no payment key`);
  return pubKeyHash;
}

function explorer(env: ChainEnv, txHash: string): string {
  return env.provider.kind === "yaci"
    ? txHash
    : `https://${env.network === "mainnet" ? "" : `${env.network}.`}cardanoscan.io/transaction/${txHash}`;
}

async function send(
  env: ChainEnv,
  provider: Awaited<ReturnType<typeof connect>>["provider"],
  label: string,
  built: { sign(): Promise<unknown>; submit(): Promise<unknown>; txHash: string },
) {
  await built.sign();
  await built.submit();
  console.log(`${label}: ${explorer(env, built.txHash)}`);
  await waitForTx(provider, built.txHash);
}

function requireVault() {
  const deployment = loadVault();
  if (deployment === null) {
    throw new Error(`No ${VAULT_FILE}. Create a vault first: just vault-create <agent> <dailyLimitAda>`);
  }
  return deployment;
}

async function status(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled. Build on-chain first: just build-on-chain");
    return;
  }
  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }
  const deployment = loadVault();
  if (deployment === null) {
    console.log("Environment ready. No vault yet: just vault-create <agent> <dailyLimitAda>");
    return;
  }
  const { provider, owner, network } = await connect(env.env);
  const vault = new AgentVault({ provider, wallet: owner, network }, deployment);
  const utxo = await vault.fetch();
  const lovelace = Number(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0);
  const spent = readPeriodState(utxo, vault.periodLimitHash);
  const inbox = await vault.fetchInbox();
  console.log(`Vault:   ${vault.scripts.address}`);
  console.log(`Balance: ${lovelace / ADA} ADA (+${utxo.output.amount.length - 2} other assets)`);
  console.log(`Spent this period: ${spent.accSpend / ADA} / ${deployment.rules.dailyLimitLovelace / ADA} ADA`);
  console.log(`Inbox:   ${vault.scripts.inboxAddress} (${inbox.length} waiting)`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === undefined || command === "status") return status();

  const env = requireEnv();
  const { provider, owner, agent, network } = await connect(env);
  const ownerInput = { provider, wallet: owner, network };
  const agentWallet = (): MeshWallet => {
    if (agent === undefined) throw new Error("Set AGENT_MNEMONIC for the agent's wallet.");
    return agent;
  };

  switch (command) {
    case "agent": {
      const address = await agentWallet().getChangeAddress();
      console.log(`Agent address:  ${address}`);
      console.log(`Agent key hash: ${keyHashOf(address)}`);
      return;
    }
    case "vault-create": {
      const [agentArg, limitArg] = args;
      if (!agentArg || !limitArg) throw new Error("usage: vault-create <agent address or key hash> <dailyLimitAda>");
      const agentKeyHash = agentArg.startsWith("addr") ? keyHashOf(agentArg) : agentArg;
      const ownerAddress = await owner.getChangeAddress();
      // Step 1: publish the member list, unless a previous run already did.
      let settingsSeed: { txHash: string; outputIndex: number };
      if (existsSync(PENDING_FILE)) {
        settingsSeed = JSON.parse(readFileSync(PENDING_FILE, "utf-8"));
        console.log(`Reusing the member list from ${PENDING_FILE}.`);
      } else {
        const settings = await launchVaultSettings({ ...ownerInput, agentKeyHash });
        await send(env, provider, "Member list published", settings.built);
        settingsSeed = settings.settingsSeed;
        writeFileSync(PENDING_FILE, `${JSON.stringify(settingsSeed)}\n`);
      }
      // Step 2: create the vault. The wallet caches its UTxOs for 10 s, so it
      // can still list the one step 1 spent; retry until it sees the change.
      const rules = {
        allowed: [
          { kind: "key" as const, hash: keyHashOf(ownerAddress) },
          { kind: "script" as const, hash: MINSWAP_V2_PREPROD_ORDER_SCRIPT },
          { kind: "script" as const, hash: SUNDAE_V4_PREPROD_ORDER_SCRIPT },
        ],
        dailyLimitLovelace: Number(limitArg) * ADA,
      };
      let created: Awaited<ReturnType<typeof createVault>> | undefined;
      for (let attempt = 1; created === undefined; attempt++) {
        try {
          created = await createVault({ ...ownerInput, settingsSeed, agentKeyHash, rules });
        } catch (error) {
          if (attempt >= 8 || !String((error as Error).message).includes("No UTxO left")) throw error;
          await sleep(8_000);
        }
      }
      await send(env, provider, "Vault created", created.built);
      saveVault(created.deployment);
      rmSync(PENDING_FILE, { force: true });
      console.log(`Saved ${VAULT_FILE}.`);
      return;
    }
    case "deposit": {
      const [ada] = args;
      if (!ada) throw new Error("usage: deposit <ada>");
      const vault = new AgentVault(ownerInput, requireVault());
      await send(env, provider, "Deposited", await vault.deposit([{ unit: "lovelace", quantity: String(Number(ada) * ADA) }]));
      return;
    }
    case "sweep": {
      const vault = new AgentVault({ ...ownerInput, wallet: agent ?? owner }, requireVault());
      const built = await vault.sweepInbox();
      if (built === null) console.log("Inbox is empty.");
      else await send(env, provider, "Inbox swept into the vault", built);
      return;
    }
    case "close": {
      const vault = new AgentVault(ownerInput, requireVault());
      await send(env, provider, "Vault closed, funds returned to the owner", await vault.close());
      return;
    }
    case "mint-tusd": {
      const amount = BigInt(args[0] ?? "10000");
      await send(env, provider, `Minted ${amount} tUSD (${tusdAssetUnit()})`, await mintTusd({ ...ownerInput, amount }));
      return;
    }
    default:
      throw new Error(
        `Unknown command "${command}". Commands: status, agent, vault-create, deposit, sweep, close, mint-tusd.`,
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
