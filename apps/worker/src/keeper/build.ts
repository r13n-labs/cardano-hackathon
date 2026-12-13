import type { SigningKey } from '@ch/cardano/key';
import { addWalletWitnesses } from '@ch/cardano/witness';
import { AppError } from '@ch/domain/errors';
import { Keeper, type Market, type RuleStore } from '@ch/off-chain/keeper';
import { preprodOrdersSettled } from '@ch/off-chain/keeper/settled';
import {
  AgentVault,
  createVault,
  launchVaultSettings,
  MINSWAP_V2_PREPROD_ORDER_SCRIPT,
  SUNDAE_V4_PREPROD_ORDER_SCRIPT,
  type VaultDeployment,
} from '@ch/off-chain/vault';
import { build, provider, type UnsignedTx } from '../trade/mesh.ts';
import { PAIR } from '../trade/pair.ts';
import type { VaultPlace } from '../vault/state.ts';

// The only module of the hosted keeper that loads Mesh and the vault's compiled contracts. Everything here builds for a
// wallet to sign, except what the agent sends from a vault, which the vault's own on-chain rules check.

const NETWORK = 'preprod' as const;

const CREATE_FUNDS =
  'This wallet does not hold enough. Creating a vault takes about 15 ADA, most of it returned when you close it.';
const VAULT_FUNDS = 'This wallet does not hold enough for that and the network fee.';

type Seed = VaultDeployment['settingsSeed'];

/** Step one of creating a vault: the list of who may act for it, the owner and the agent. */
export async function buildMembers(
  owner: string,
  agentKeyHash: string,
  token: string | undefined,
): Promise<{ unsigned: UnsignedTx; seed: Seed }> {
  let seed: Seed | undefined;
  const unsigned = await build(async () => {
    const launched = await launchVaultSettings({ ...base(token), wallet: owner, agentKeyHash });
    seed = launched.settingsSeed;
    return launched.built;
  }, CREATE_FUNDS);
  if (!seed) throw new AppError('internal', 'The vault could not be prepared.');
  return { unsigned, seed };
}

/** Step two: the vault itself, with its rules. They cannot be changed afterwards, by the agent or anyone else. */
export async function buildVault(p: {
  owner: string;
  ownerKeyHash: string;
  agentKeyHash: string;
  seed: Seed;
  dailyLimitLovelace: number;
  token: string | undefined;
  /** The wallet's last transaction, when the wallet has to show its change before anything is built on it. */
  after: string | null;
}): Promise<{ unsigned: UnsignedTx; deployment: VaultDeployment; place: VaultPlace }> {
  // Read once and build on that reading. The chain index runs on several servers, and one that is behind would offer
  // coins the member list already spent: the network would turn the vault down after the owner had signed it.
  const chain = provider(p.token);
  const coins = await chain.fetchAddressUTxOs(p.owner);
  if (p.after !== null && !coins.some((coin) => coin.input.txHash === p.after)) {
    throw new AppError('conflict', 'Waiting for your wallet to show the last transaction.');
  }
  const read = chain.fetchAddressUTxOs.bind(chain);
  chain.fetchAddressUTxOs = async (address, asset) => (address === p.owner && !asset ? coins : read(address, asset));

  let deployment: VaultDeployment | undefined;
  const unsigned = await build(async () => {
    const created = await createVault({
      provider: chain,
      network: NETWORK,
      wallet: p.owner,
      settingsSeed: p.seed,
      agentKeyHash: p.agentKeyHash,
      rules: {
        allowed: [
          { kind: 'key', hash: p.ownerKeyHash },
          { kind: 'script', hash: MINSWAP_V2_PREPROD_ORDER_SCRIPT },
          { kind: 'script', hash: SUNDAE_V4_PREPROD_ORDER_SCRIPT },
        ],
        dailyLimitLovelace: p.dailyLimitLovelace,
      },
    });
    deployment = created.deployment;
    return created.built;
  }, CREATE_FUNDS);
  if (!deployment) throw new AppError('internal', 'The vault could not be prepared.');
  return { unsigned, deployment, place: placeOf(deployment, p.token) };
}

export function buildDeposit(
  deployment: VaultDeployment,
  payer: string,
  amounts: { lovelace: bigint; token: bigint },
  token: string | undefined,
): Promise<UnsignedTx> {
  const assets = [
    { unit: 'lovelace', quantity: amounts.lovelace },
    { unit: PAIR.unit, quantity: amounts.token },
  ].filter((asset) => asset.quantity > 0n);
  return build(
    () =>
      openVault(deployment, payer, token).deposit(
        assets.map(({ unit, quantity }) => ({ unit, quantity: quantity.toString() })),
      ),
    VAULT_FUNDS,
  );
}

export function buildClose(deployment: VaultDeployment, owner: string, token: string | undefined): Promise<UnsignedTx> {
  return build(() => openVault(deployment, owner, token).close(), VAULT_FUNDS);
}

/** A vault's keeper: the same logic the team runs locally, signing as the agent through `sent`. */
export function openKeeper(p: {
  deployment: VaultDeployment;
  agent: SigningKey;
  store: RuleStore;
  pools: () => Market['pools'];
  token: string | undefined;
  /** Told about a transaction just before it goes out, and again with null if the network turns it down. */
  sent: (txHash: string | null) => void;
}): Keeper {
  const chain = provider(p.token);
  return new Keeper({
    vault: openVault(p.deployment, p.agent.address, p.token),
    sources: {
      minswap: { venue: 'minswap', read: async () => p.pools().minswap },
      sundae: { venue: 'sundae', read: async () => p.pools().sundae },
    },
    store: p.store,
    orders: { ownerKeyHash: p.deployment.ownerKeyHash, tokenUnit: PAIR.unit, networkId: 0 },
    ordersSettled: (txHash) => preprodOrdersSettled(txHash, p.token),
    submit: async (built) => {
      const signed = await addWalletWitnesses(built.tx, await p.agent.witness(built.txHash), built.txHash);
      p.sent(built.txHash);
      try {
        await chain.submitTx(signed);
      } catch (error) {
        p.sent(null);
        throw error;
      }
      return built.txHash;
    },
  });
}

function placeOf(deployment: VaultDeployment, token: string | undefined): VaultPlace {
  const vault = openVault(deployment, '', token);
  return {
    address: vault.scripts.address,
    scriptHash: vault.scripts.walletHash,
    inboxAddress: vault.scripts.inboxAddress,
    limitScriptHash: vault.periodLimitHash,
  };
}

function openVault(deployment: VaultDeployment, wallet: string, token: string | undefined): AgentVault {
  return new AgentVault({ ...base(token), wallet }, deployment);
}

function base(token: string | undefined) {
  return { provider: provider(token), network: NETWORK };
}
