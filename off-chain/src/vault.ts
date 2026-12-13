import {
  applyParamsToScript,
  type Asset,
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  networkConfig,
  type NetworkInput,
  mConStr0,
  output,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  serializePlutusScript,
  spend,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import {
  type Credential,
  credentialToData,
  invokeWithdrawalScript,
  launchParts,
  lovelaceSpendingPeriodLimitScript,
  SETTINGS_TOKEN_NAME,
  type SettingsParams,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  type WalletDatum,
  walletCloseParts,
  walletConfigToData,
  walletDatumToData,
  walletDepositParts,
  walletMintParts,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";

import { type ChainProvider, chainTime, validatorCode } from "./chain.js";

// The agent vault: a ContractsLibrary smart wallet owned by a user, with an
// AI agent as a co-signer whose every spend must pass two rules:
//
//   vault_guard  (ours, ../on-chain/validators/vault_guard.ak) vault funds go
//                only to allowed credentials (DEX order scripts, the owner);
//                the agent gets back at most what it put in and pays every
//                fee itself, so the vault never loses ADA to fees.
//   period limit (library) at most `dailyLimitLovelace` leaves per period.
//
// The guard also checks every Minswap V2 and SundaeSwap V4 order the vault pays for: result and
// refund go to the vault's inbox (../on-chain/validators/vault_inbox.ak), only
// the owner may cancel, and the batcher fee is capped. Funds sent straight to
// the vault's address would be stuck (the vault only uses its NFT-bearing
// UTxO), so the inbox collects them and `sweepInbox` moves them in.
//
// The library's fee cap and asset allow-list would add nothing the guard does
// not already enforce, and the vault plus four rule scripts no longer fit in
// one transaction (16 KB), so they are left out.
//
// The owner is the wallet's admin: only they can change the rules or close
// the vault, and closing pays everything out with no rule applied. The member
// list (owner + agent, threshold 1) lives in a ContractsLibrary Settings UTxO
// that the wallet reads on every spend.

/** Asset name of the vault NFT: hex("VAULT"). */
export const VAULT_TOKEN_NAME = "5641554c54";

/** ADA the vault starts with: covers the minimum for its NFT and datum. */
const VAULT_START_LOVELACE = 5_000_000n;

/** Minswap V2 order script on preprod (the SDK's `orderScriptHash`). */
export const MINSWAP_V2_PREPROD_ORDER_SCRIPT =
  "da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a";

/** SundaeSwap V4 order script on preprod (the protocol's `order.spend`). */
export const SUNDAE_V4_PREPROD_ORDER_SCRIPT =
  "2d066c461f37f3a41d2b2e57df0bff04cdf1ac799d06cb103f685ff2";

/** The standard Minswap batcher fee, the default cap. */
const DEFAULT_MAX_BATCHER_FEE = 2_000_000;

/** One day, the default spending period. */
export const DAY_MS = 86_400_000;

/**
 * Anyone can pay into the inbox. These keep a sweep within a transaction's limits whatever is sent there: a few
 * UTxOs at a time (the rest wait for the next sweep), and none stuffed with tokens a DEX would never pay out.
 */
const MAX_SWEEP_UTXOS = 8;
const MAX_SWEEP_ASSETS = 4;

/** How long an agent spend stays valid. */
const SPEND_TTL_MS = 180_000;

export type VaultRules = {
  /** Payment credentials vault funds may be sent to (besides the vault). */
  allowed: Credential[];
  /** Lovelace that may leave the vault per period. */
  dailyLimitLovelace: number;
  /** Period length in POSIX ms (default one day). */
  periodMs?: number;
  /** Minswap V2 order script hash (default: preprod). */
  minswapOrderScript?: string;
  /** SundaeSwap V4 order script hash (default: preprod). */
  sundaeOrderScript?: string;
  /** Highest batcher fee / service budget (lovelace) a DEX order may allow (default 2 ADA). */
  maxBatcherFeeLovelace?: number;
};

/**
 * Everything needed to re-derive a vault: both one-shot seeds, the two keys
 * and the rules. It names only public chain data, so it can be stored as JSON.
 */
export type VaultDeployment = {
  settingsSeed: { txHash: string; outputIndex: number };
  walletSeed: { txHash: string; outputIndex: number };
  ownerKeyHash: string;
  agentKeyHash: string;
  rules: VaultRules;
};

/**
 * Who pays and signs: a wallet, or a bech32 address whose UTxOs the builder
 * reads itself (for building a transaction a browser wallet signs later).
 */
export type Payer = TxWallet | string;

export type VaultInput = {
  /** Reads chain state and submits. Share it with the wallet (see node.ts). */
  provider: ChainProvider;
  /** The wallet (or address) that pays fees and signs. */
  wallet: Payer;
  network: NetworkInput;
};

/**
 * One payout of an agent spend. `datum` is an inline datum, e.g. a DEX order:
 * Mesh `Data`, or `{ type: "JSON", content }` for a datum in Plutus JSON (what
 * the Minswap adapter encodes).
 */
export type Payout = {
  address: string;
  amount: Asset[];
  datum?: Data | { type: "JSON"; content: object };
};

type VaultScripts = {
  settings: PlutusScript;
  settingsAddress: string;
  wallet: PlutusScript;
  walletHash: string;
  address: string;
  nftUnit: string;
  guard: PlutusScript;
  periodLimit: PlutusScript;
  inbox: PlutusScript;
  inboxHash: string;
  inboxAddress: string;
};

function networkIdOf(network: NetworkInput): 0 | 1 {
  return networkConfig(network).networkId === 1 ? 1 : 0;
}

function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`${address} has no payment key`);
  return pubKeyHash;
}

function settingsParamsFor(seed: VaultDeployment["settingsSeed"], ownerKeyHash: string): SettingsParams {
  const owner = { kind: "key", hash: ownerKeyHash } as const;
  return {
    seedUtxo: seed,
    proposeAuth: owner,
    applyAuth: owner,
    applyDelay: 0,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

/** Our vault_inbox validator for one vault. */
export function vaultInboxScript(walletHash: string): PlutusScript {
  return {
    code: applyParamsToScript(
      validatorCode("vault_inbox.spend"),
      [walletHash, VAULT_TOKEN_NAME],
      "Mesh",
    ),
    version: "V3",
  };
}

/** Our vault_guard validator, parameterised for one vault. */
export function vaultGuardScript(p: {
  walletHash: string;
  allowed: Credential[];
  ownerKeyHash: string;
  inboxHash: string;
  minswapOrderScript: string;
  sundaeOrderScript: string;
  maxBatcherFeeLovelace: number;
}): PlutusScript {
  return {
    code: applyParamsToScript(
      validatorCode("vault_guard.withdraw"),
      [
        credentialToData({ kind: "script", hash: p.walletHash }),
        VAULT_TOKEN_NAME,
        p.allowed.map(credentialToData),
        p.ownerKeyHash,
        credentialToData({ kind: "script", hash: p.inboxHash }),
        credentialToData({ kind: "script", hash: p.minswapOrderScript }),
        credentialToData({ kind: "script", hash: p.sundaeOrderScript }),
        p.maxBatcherFeeLovelace,
      ],
      "Mesh",
    ),
    version: "V3",
  };
}

/** Every script of a vault, derived from its deployment. */
export function vaultScripts(deployment: VaultDeployment, networkId: 0 | 1): VaultScripts {
  const settings = settingsScript(settingsParamsFor(deployment.settingsSeed, deployment.ownerKeyHash));
  const wallet = smartWalletScript({
    seedUtxo: deployment.walletSeed,
    settingsPolicy: resolveScriptHash(settings.code, settings.version),
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: VAULT_TOKEN_NAME,
    admin: { kind: "key", hash: deployment.ownerKeyHash },
  });
  const walletHash = resolveScriptHash(wallet.code, wallet.version);
  const pinned = {
    wallet: { kind: "script", hash: walletHash } as const,
    walletTokenName: VAULT_TOKEN_NAME,
  };
  const { rules } = deployment;
  const inbox = vaultInboxScript(walletHash);
  const inboxHash = resolveScriptHash(inbox.code, inbox.version);
  return {
    settings,
    settingsAddress: settingsScriptAddress(settings, networkId),
    wallet,
    walletHash,
    address: smartWalletScriptAddress(wallet, networkId),
    nftUnit: walletHash + VAULT_TOKEN_NAME,
    guard: vaultGuardScript({
      walletHash,
      allowed: rules.allowed,
      ownerKeyHash: deployment.ownerKeyHash,
      inboxHash,
      minswapOrderScript: rules.minswapOrderScript ?? MINSWAP_V2_PREPROD_ORDER_SCRIPT,
      sundaeOrderScript: rules.sundaeOrderScript ?? SUNDAE_V4_PREPROD_ORDER_SCRIPT,
      maxBatcherFeeLovelace: rules.maxBatcherFeeLovelace ?? DEFAULT_MAX_BATCHER_FEE,
    }),
    periodLimit: lovelaceSpendingPeriodLimitScript({
      ...pinned,
      interval: rules.periodMs ?? DAY_MS,
      maxSpend: rules.dailyLimitLovelace,
    }),
    inbox,
    inboxHash,
    inboxAddress: serializePlutusScript(inbox, undefined, networkId).address,
  };
}

function ruleScripts(s: VaultScripts): PlutusScript[] {
  return [s.guard, s.periodLimit];
}

const hashOf = (script: PlutusScript) => resolveScriptHash(script.code, script.version);

/** The vault datum for a given spending-period state. */
export function vaultDatum(
  s: VaultScripts,
  period: { period: number; accSpend: number } = { period: 0, accSpend: 0 },
): WalletDatum {
  return {
    spenders: [
      { scriptHash: hashOf(s.guard), data: 0 },
      { scriptHash: hashOf(s.periodLimit), data: spendingPeriodStateToData(period) },
    ],
    depositors: [],
  };
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
  map?: { k: PlutusJson; v: PlutusJson }[];
  list?: PlutusJson[];
};

/** Read the period-limit state out of a vault UTxO's datum. */
export function readPeriodState(
  utxo: UTxO,
  periodLimitHash: string,
): { period: number; accSpend: number } {
  const json = deserializeDatum<PlutusJson>(utxo.output.plutusData!);
  const spenders = json.fields?.[0];
  const entries: [PlutusJson, PlutusJson][] = spenders?.map
    ? spenders.map.map((e) => [e.k, e.v])
    : (spenders?.list ?? []).map((p): [PlutusJson, PlutusJson] => [
        p.fields?.[0] ?? ({} as PlutusJson),
        p.fields?.[1] ?? ({} as PlutusJson),
      ]);
  const state = entries.find(([k]) => k.bytes === periodLimitHash)?.[1];
  const [period, acc] = state?.fields ?? [];
  if (period?.int === undefined || acc?.int === undefined) {
    throw new Error("vault datum has no spending-period state");
  }
  return { period: Number(period.int), accSpend: Number(acc.int) };
}

function lovelaceIn(amount: Asset[]): bigint {
  return amount.reduce((sum, a) => (a.unit === "lovelace" ? sum + BigInt(a.quantity) : sum), 0n);
}

/** `from` minus `minus`, unit by unit; drops units that reach zero. */
export function subtractAssets(from: Asset[], minus: Asset[]): Asset[] {
  const totals = new Map<string, bigint>();
  for (const a of from) totals.set(a.unit, (totals.get(a.unit) ?? 0n) + BigInt(a.quantity));
  for (const a of minus) {
    const left = (totals.get(a.unit) ?? 0n) - BigInt(a.quantity);
    if (left < 0n) throw new Error(`vault holds too little ${a.unit}`);
    totals.set(a.unit, left);
  }
  return [...totals]
    .filter(([, q]) => q > 0n)
    .map(([unit, q]) => ({ unit, quantity: q.toString() }));
}

/** Step 1 (owner): publish the member list (owner + agent) as a Settings UTxO. */
export async function launchVaultSettings(
  input: VaultInput & { agentKeyHash: string },
): Promise<{ built: BuiltTx; settingsSeed: VaultDeployment["settingsSeed"] }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");
  const ownerKeyHash = paymentKeyHash(changeAddress);
  const settingsSeed = { txHash: seed.txHash, outputIndex: seed.outputIndex };
  const parts = launchParts({
    script: settingsScript(settingsParamsFor(settingsSeed, ownerKeyHash)),
    seedUtxo: toMeshUtxo(seed),
    datum: {
      current: walletConfigToData({ members: [ownerKeyHash, input.agentKeyHash], threshold: 1 }),
      next: null,
      nextApply: null,
    },
    applyAuth: { kind: "key", hash: ownerKeyHash },
    networkId: networkIdOf(input.network),
  });
  return { built: await builder.build(parts, { payer: input.wallet }), settingsSeed };
}

/** Step 2 (owner): create the vault and register its rules. */
export async function createVault(
  input: VaultInput & {
    settingsSeed: VaultDeployment["settingsSeed"];
    agentKeyHash: string;
    rules: VaultRules;
  },
): Promise<{ built: BuiltTx; deployment: VaultDeployment }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos.find(
    (u) => !(u.txHash === input.settingsSeed.txHash && u.outputIndex === input.settingsSeed.outputIndex),
  );
  if (seed === undefined) throw new Error("No UTxO left to seed the vault");
  const deployment: VaultDeployment = {
    settingsSeed: input.settingsSeed,
    walletSeed: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    ownerKeyHash: paymentKeyHash(changeAddress),
    agentKeyHash: input.agentKeyHash,
    rules: input.rules,
  };
  const networkId = networkIdOf(input.network);
  const s = vaultScripts(deployment, networkId);
  const parts = walletMintParts({
    script: s.wallet,
    walletTokenName: VAULT_TOKEN_NAME,
    seedUtxo: toMeshUtxo(seed),
    datum: vaultDatum(s),
    admin: { kind: "key", hash: deployment.ownerKeyHash },
    registerScripts: ruleScripts(s),
    networkId,
  });
  // The library's vault output carries a fixed 1.5 ADA, too little for a datum
  // with four rules. Same output, with a larger starting balance.
  parts[parts.length - 1] = output({
    label: "wallet",
    address: s.address,
    value: { lovelace: VAULT_START_LOVELACE, [s.nftUnit]: 1n },
    datum: { type: "inline", data: walletDatumToData(vaultDatum(s)) },
  });
  return { built: await builder.build(parts, { payer: input.wallet }), deployment };
}

/**
 * Drop an inline datum's `dataHash`: some indexers (Yaci Store's address
 * endpoint) report one that is not the hash of the datum, and Mesh rejects the
 * UTxO. With the datum inline, the hash adds nothing.
 */
function withoutDataHash(utxo: UTxO): UTxO {
  if (utxo.output.plutusData === undefined) return utxo;
  const { dataHash: _ignored, ...rest } = utxo.output;
  return { ...utxo, output: rest };
}

/** A created vault: read it, deposit, spend as the agent, close as the owner. */
export class AgentVault {
  readonly scripts: VaultScripts;
  private readonly builder: TxBuilder;

  private readonly input: VaultInput;
  readonly deployment: VaultDeployment;

  constructor(input: VaultInput, deployment: VaultDeployment) {
    this.input = input;
    this.deployment = deployment;
    this.scripts = vaultScripts(deployment, networkIdOf(input.network));
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  /** Hash of the spending-period limit script (its state is in the vault datum). */
  get periodLimitHash(): string {
    return hashOf(this.scripts.periodLimit);
  }

  /** The vault's UTxO (the one holding its NFT). */
  async fetch(): Promise<UTxO> {
    const utxos = await this.input.provider.fetchAddressUTxOs(this.scripts.address);
    const vault = utxos.find((u) =>
      u.output.amount.some((a) => a.unit === this.scripts.nftUnit && a.quantity === "1"),
    );
    if (vault === undefined) throw new Error(`vault not found at ${this.scripts.address}`);
    return withoutDataHash(vault);
  }

  /** The Settings UTxO holding the member list. */
  async fetchSettings(): Promise<UTxO> {
    const utxos = await this.input.provider.fetchAddressUTxOs(this.scripts.settingsAddress);
    const policy = hashOf(this.scripts.settings);
    const found = utxos.find((u) => u.output.amount.some((a) => a.unit.startsWith(policy)));
    if (found === undefined) throw new Error("vault settings not found");
    return withoutDataHash(found);
  }

  /** Add funds. Deposits are open: any wallet may top the vault up. */
  async deposit(amount: Asset[], payer: Payer = this.input.wallet): Promise<BuiltTx> {
    const vault = await this.fetch();
    const datum = vaultDatum(this.scripts, readPeriodState(vault, hashOf(this.scripts.periodLimit)));
    const parts = walletDepositParts({
      script: this.scripts.wallet,
      walletUtxo: vault,
      datum,
      deposit: amount,
    });
    return this.builder.build(parts, { payer });
  }

  /**
   * Pay out of the vault as the agent (the input wallet signs as a member).
   * Every rule runs; a payout the rules reject fails while building.
   */
  async agentSpend(payouts: Payout[], now?: number): Promise<BuiltTx> {
    const vault = await this.fetch();
    const settingsUtxo = await this.fetchSettings();
    const interval = this.deployment.rules.periodMs ?? DAY_MS;
    const validFrom = now ?? (await chainTime(this.input.provider));
    const periodEnd = (Math.floor(validFrom / interval) + 1) * interval;
    const validUntil = Math.min(validFrom + SPEND_TTL_MS, periodEnd);

    const paid = payouts.flatMap((p) => p.amount);
    const change = subtractAssets(vault.output.amount, paid);
    const outflow = Number(lovelaceIn(vault.output.amount) - lovelaceIn(change));
    const current = readPeriodState(vault, hashOf(this.scripts.periodLimit));
    const accSpend = current.period === periodEnd ? current.accSpend + outflow : outflow;
    const datum = vaultDatum(this.scripts, { period: periodEnd, accSpend });

    const parts = [
      guard.pubKey({ keyHash: this.deployment.agentKeyHash }),
      ruleScripts(this.scripts).map(invokeWithdrawalScript),
      validity({ from: validFrom, until: validUntil }),
      spend.plutus({
        utxo: vault,
        script: this.scripts.wallet,
        redeemer: { data: walletSpendRedeemer() },
      }),
      referenceInput({ utxo: settingsUtxo }),
      payouts.map((p) =>
        output({
          address: p.address,
          value: p.amount,
          ...(p.datum === undefined
            ? {}
            : { datum: { type: "inline" as const, data: p.datum as Data } }),
        }),
      ),
      output({
        label: "wallet",
        address: this.scripts.address,
        value: change,
        datum: { type: "inline", data: walletDatumToData(datum) },
      }),
    ];
    return this.builder.build(parts, { payer: this.input.wallet });
  }

  /** Lovelace the agent may still spend in the period `now` falls in. */
  leftThisPeriod(vault: UTxO, now: number): number {
    const { period, accSpend } = readPeriodState(vault, hashOf(this.scripts.periodLimit));
    return this.deployment.rules.dailyLimitLovelace - (now < period ? accSpend : 0);
  }

  /** UTxOs waiting in the vault's inbox (DEX results and refunds). */
  async fetchInbox(): Promise<UTxO[]> {
    const utxos = await this.input.provider.fetchAddressUTxOs(this.scripts.inboxAddress);
    return utxos.map(withoutDataHash);
  }

  /**
   * Move what waits in the inbox into the vault, a few UTxOs at a time. Anyone
   * may do this (the input wallet only pays the fee); the inbox script only
   * lets it go to the vault. Returns null when there is nothing to move.
   */
  async sweepInbox(): Promise<BuiltTx | null> {
    const inbox = (await this.fetchInbox())
      .filter((utxo) => utxo.output.amount.length <= MAX_SWEEP_ASSETS)
      .slice(0, MAX_SWEEP_UTXOS);
    if (inbox.length === 0) return null;
    const vault = await this.fetch();
    const datum = vaultDatum(this.scripts, readPeriodState(vault, hashOf(this.scripts.periodLimit)));
    const parts = [
      inbox.map((utxo) =>
        spend.plutus({ utxo, script: this.scripts.inbox, redeemer: { data: mConStr0([]) } }),
      ),
      walletDepositParts({
        script: this.scripts.wallet,
        walletUtxo: vault,
        datum,
        deposit: inbox.flatMap((u) => u.output.amount),
      }),
    ];
    return this.builder.build(parts, { payer: this.input.wallet });
  }

  /** Close the vault as the owner: burn the NFT, everything goes to the owner. */
  async close(): Promise<BuiltTx> {
    const vault = await this.fetch();
    const parts = walletCloseParts({
      script: this.scripts.wallet,
      walletTokenName: VAULT_TOKEN_NAME,
      walletUtxo: vault,
      admin: { kind: "key", hash: this.deployment.ownerKeyHash },
      deregisterScripts: ruleScripts(this.scripts),
    });
    return this.builder.build(parts, { payer: this.input.wallet });
  }
}
