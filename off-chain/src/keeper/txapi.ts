import { deserializeAddress, guard, mConStr0, type NetworkInput, spend, TxBuilder, type UTxO } from "@meshsdk/core";
import { addWitnesses } from "@meshsdk/transaction";

import type { ChainProvider } from "../chain.js";
import { waitForTx } from "../node.js";
import {
  AgentVault,
  createVault,
  launchVaultSettings,
  MINSWAP_V2_PREPROD_ORDER_SCRIPT,
  type Payer,
  SUNDAE_V4_PREPROD_ORDER_SCRIPT,
  type VaultDeployment,
} from "../vault.js";
import type { KeeperHub } from "./hub.js";

// Transactions a user signs in their browser wallet (CIP-30): built here from
// their address alone, returned unsigned, signed by the wallet, and sent back
// to `submit` with the wallet's witness set. The server never holds user keys.

const ADA = 1_000_000;

/** Sundae V4's published order.spend reference script on preprod. */
const SUNDAE_V4_PREPROD_ORDER_REFERENCE = {
  txHash: "b5ad7198aaca2bee2813a4568af5f21db4dfa704fa0f783359a7e4b9857efcbe",
  outputIndex: 0,
};

export type UnsignedTx = { tx: string; txHash: string };

/** A request the caller should retry later (e.g. waiting for a confirmation). */
export class NotReady extends Error {}

export function ownerKeyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("The address has no payment key: connect a normal wallet");
  return pubKeyHash;
}

async function utxoAt(provider: ChainProvider, ref: { txHash: string; outputIndex: number }): Promise<UTxO> {
  const utxo = (await provider.fetchUTxOs(ref.txHash)).find((u) => u.input.outputIndex === ref.outputIndex);
  if (utxo === undefined) throw new Error(`${ref.txHash}#${ref.outputIndex} not found (already spent?)`);
  return utxo;
}

/**
 * Cancel a SundaeSwap V4 order as its owner, the only key that can: spend it
 * with the `Cancel` redeemer, reading the order script from its published
 * reference UTxO. The funds go back to the payer.
 */
export async function buildSundaeCancel(p: {
  provider: ChainProvider;
  network: NetworkInput;
  payer: Payer;
  ownerKeyHash: string;
  order: { txHash: string; outputIndex: number };
}) {
  const order = await utxoAt(p.provider, p.order);
  const { dataHash: _ignored, ...orderOutput } = order.output;
  const reference = await utxoAt(p.provider, SUNDAE_V4_PREPROD_ORDER_REFERENCE);
  return new TxBuilder({ network: p.network, provider: p.provider }).build(
    [
      spend.plutus({ utxo: { ...order, output: orderOutput }, script: { reference }, redeemer: { data: mConStr0([]) } }),
      guard.pubKey({ keyHash: p.ownerKeyHash }),
    ],
    { payer: p.payer },
  );
}

type PendingCreate = { settingsSeed: VaultDeployment["settingsSeed"]; confirmed: boolean };

export class TxApi {
  private readonly pending = new Map<string, PendingCreate>();
  private readonly afterSubmit = new Map<string, () => Promise<void>>();

  constructor(private readonly hub: KeeperHub) {}

  private get base() {
    return { provider: this.hub.opts.provider, network: this.hub.opts.network };
  }

  private vaultFor(ownerAddress: string): AgentVault {
    const entry = this.hub.get(ownerKeyHashOf(ownerAddress));
    if (!entry) throw new Error("No vault for this wallet yet");
    return new AgentVault({ ...this.base, wallet: ownerAddress }, entry.deployment);
  }

  /** Run `then` once `txHash` is on chain. */
  private onConfirmed(txHash: string, then: () => void | Promise<void>): void {
    this.afterSubmit.set(txHash, async () => {
      await waitForTx(this.hub.opts.provider, txHash);
      await then();
    });
  }

  /**
   * Create a vault in two signatures: first the member list (owner + agent),
   * then, once that is confirmed, the vault. Call again after each submit.
   */
  async createVault(ownerAddress: string, dailyLimitAda: number): Promise<UnsignedTx & { step: "members" | "vault" }> {
    const ownerKeyHash = ownerKeyHashOf(ownerAddress);
    if (this.hub.get(ownerKeyHash)) throw new Error("This wallet already has a vault");
    const agentKeyHash = this.hub.opts.agentKeyHash;
    const pending = this.pending.get(ownerKeyHash);
    if (!pending) {
      const settings = await launchVaultSettings({ ...this.base, wallet: ownerAddress, agentKeyHash });
      const entry: PendingCreate = { settingsSeed: settings.settingsSeed, confirmed: false };
      this.pending.set(ownerKeyHash, entry);
      this.onConfirmed(settings.built.txHash, () => {
        entry.confirmed = true;
      });
      return { step: "members", tx: settings.built.tx, txHash: settings.built.txHash };
    }
    if (!pending.confirmed) throw new NotReady("Waiting for the member list to confirm");
    const created = await createVault({
      ...this.base,
      wallet: ownerAddress,
      settingsSeed: pending.settingsSeed,
      agentKeyHash,
      rules: {
        allowed: [
          { kind: "key", hash: ownerKeyHash },
          { kind: "script", hash: MINSWAP_V2_PREPROD_ORDER_SCRIPT },
          { kind: "script", hash: SUNDAE_V4_PREPROD_ORDER_SCRIPT },
        ],
        dailyLimitLovelace: Math.round(dailyLimitAda * ADA),
      },
    });
    this.onConfirmed(created.built.txHash, () => {
      this.hub.add(created.deployment);
      this.pending.delete(ownerKeyHash);
    });
    return { step: "vault", tx: created.built.tx, txHash: created.built.txHash };
  }

  async deposit(ownerAddress: string, assets: { unit: string; quantity: string }[]): Promise<UnsignedTx> {
    const built = await this.vaultFor(ownerAddress).deposit(assets);
    return { tx: built.tx, txHash: built.txHash };
  }

  async close(ownerAddress: string): Promise<UnsignedTx> {
    const built = await this.vaultFor(ownerAddress).close();
    const owner = ownerKeyHashOf(ownerAddress);
    this.onConfirmed(built.txHash, () => this.hub.remove(owner));
    return { tx: built.tx, txHash: built.txHash };
  }

  async cancelSundae(ownerAddress: string, order: { txHash: string; outputIndex: number }): Promise<UnsignedTx> {
    const built = await buildSundaeCancel({
      ...this.base,
      payer: ownerAddress,
      ownerKeyHash: ownerKeyHashOf(ownerAddress),
      order,
    });
    return { tx: built.tx, txHash: built.txHash };
  }

  /** Add the wallet's witness set to `tx`, submit it, and run its follow-up once confirmed. */
  async submit(tx: string, witnessSet: string): Promise<string> {
    const signed = await addWitnesses(tx, witnessSet);
    const txHash = await this.hub.opts.provider.submitTx(signed);
    const follow = this.afterSubmit.get(txHash);
    if (follow) {
      this.afterSubmit.delete(txHash);
      follow().catch((error) => console.error(`after ${txHash}:`, error));
    }
    return txHash;
  }
}
