import { ADA_DECIMALS, formatRawAmount, rawFromText } from '@ch/domain/amount';
import { assetNameText } from '@ch/domain/asset';
import { AppError } from '@ch/domain/errors';
import { z } from 'zod';

import { koiosRows, type TradeChainDeps } from '../trade/chain.ts';

/**
 * The team's demo vault on preprod, read straight from the chain. A site without the agent's service can still show
 * what the vault holds and what the agent has done with it. The same values are in `off-chain/vault.json` and the README.
 */
export const DEMO_VAULT = {
  address: 'addr_test1wr6zc9cvhcqqdc0p2f9y9k0ty6lv233900yaqr4vcsqum2smlq04t',
  scriptHash: 'f42c170cbe0006e1e1524a42d9eb26bec546257bc9d00eacc401cdaa',
  inboxHash: 'f1efccb78f6fd586bbfa99e71e8a497aaea1707226d0310d8deb57eb',
  limitScriptHash: '37fa2d9fbbd2db8face3c4f102cf653512509dcf09c37b845a6e9b64',
  dailyLimitLovelace: 500_000_000n,
} as const;

/** Order scripts the vault may pay, by the exchange they belong to. */
const EXCHANGES: Record<string, string> = {
  da9525463841173ad1230b1d5a1b5d0a3116bbdeb4412327148a1b7a: 'Minswap',
  '2d066c461f37f3a41d2b2e57df0bff04cdf1ac799d06cb103f685ff2': 'SundaeSwap',
};

const RECENT = 12;

const Lovelace = z.string().regex(/^\d+$/);
const VaultUtxo = z.object({
  value: Lovelace,
  inline_datum: z.object({ value: z.unknown() }).nullable(),
  asset_list: z.array(
    z.object({ policy_id: z.string(), asset_name: z.string(), quantity: Lovelace, decimals: z.number().nullish() }),
  ),
});
const TxRef = z.object({ tx_hash: z.string().regex(/^[0-9a-f]{64}$/) });
const Put = z.object({ payment_addr: z.object({ cred: z.string().nullable() }), value: Lovelace });
const TxInfo = z.object({
  tx_hash: z.string(),
  tx_timestamp: z.number().int(),
  inputs: z.array(Put),
  outputs: z.array(Put),
});

export interface VaultEvent {
  txHash: string;
  at: string;
  kind: 'trade' | 'collect' | 'deposit' | 'create' | 'other';
  /** Exchanges a trade placed orders on. */
  exchanges: string[];
  /** What the transaction did to the vault's ADA, signed. */
  adaChange: string;
}

export async function readDemoVault(deps: TradeChainDeps, nowMs: number) {
  const [utxos, refs] = await Promise.all([
    koiosRows(deps, '/address_utxos', { _addresses: [DEMO_VAULT.address], _extended: true }),
    koiosRows(deps, `/address_txs?limit=${RECENT}`, { _addresses: [DEMO_VAULT.address] }),
  ]);
  // The vault is one UTxO, named by its NFT. Anything else at the address is not the vault.
  const vault = utxos
    .flatMap((row) => {
      const parsed = VaultUtxo.safeParse(row);
      return parsed.success ? [parsed.data] : [];
    })
    .find((utxo) => utxo.asset_list.some((asset) => asset.policy_id === DEMO_VAULT.scriptHash));
  if (!vault) throw new AppError('unavailable', 'The demo vault could not be read right now.');

  const hashes = z
    .array(TxRef)
    .parse(refs)
    .map((ref) => ref.tx_hash);
  const transactions = await koiosRows(deps, '/tx_info', {
    _tx_hashes: hashes,
    _inputs: true,
    _metadata: false,
    _assets: false,
    _withdrawals: false,
    _certs: false,
    _scripts: false,
    _bytecode: false,
  });
  return {
    address: DEMO_VAULT.address,
    ada: formatRawAmount(rawFromText(vault.value), ADA_DECIMALS),
    tokens: vault.asset_list
      .filter((asset) => asset.policy_id !== DEMO_VAULT.scriptHash)
      .map((asset) => ({
        name: tokenLabel(asset.asset_name),
        // Both stablecoins here have 6 decimals; preprod's token registry does not list them.
        amount: formatRawAmount(rawFromText(asset.quantity), asset.decimals || 6),
      })),
    spentTodayAda: formatRawAmount(spentToday(vault.inline_datum?.value, nowMs), ADA_DECIMALS),
    dailyLimitAda: formatRawAmount(DEMO_VAULT.dailyLimitLovelace, ADA_DECIMALS),
    events: transactions
      .flatMap((row) => {
        const parsed = TxInfo.safeParse(row);
        return parsed.success ? [vaultEvent(parsed.data)] : [];
      })
      .sort((a, b) => b.at.localeCompare(a.at)),
  };
}

/** What a transaction did, judged only by who it spent from and paid. */
export function vaultEvent(tx: z.infer<typeof TxInfo>): VaultEvent {
  const total = (puts: z.infer<typeof Put>[]) =>
    puts
      .filter((put) => put.payment_addr.cred === DEMO_VAULT.scriptHash)
      .reduce((sum, put) => sum + BigInt(put.value), 0n);
  const before = total(tx.inputs);
  const after = total(tx.outputs);
  const exchanges = [...new Set(tx.outputs.flatMap((put) => EXCHANGES[put.payment_addr.cred ?? ''] ?? []))];
  const collected = tx.inputs.some((put) => put.payment_addr.cred === DEMO_VAULT.inboxHash);
  const kind: VaultEvent['kind'] =
    before === 0n
      ? 'create'
      : exchanges.length > 0
        ? 'trade'
        : collected
          ? 'collect'
          : after > before
            ? 'deposit'
            : 'other';
  const change = after - before;
  return {
    txHash: tx.tx_hash,
    at: new Date(tx.tx_timestamp * 1000).toISOString(),
    kind,
    exchanges,
    adaChange: `${change > 0n ? '+' : ''}${formatRawAmount(change, ADA_DECIMALS)}`,
  };
}

/**
 * ADA spent in the current period, from the limit script's own state in the vault datum: a map from each rule script
 * to its state, which for the limit is the period's end and the amount spent in it.
 */
export function spentToday(datum: unknown, nowMs: number): bigint {
  const State = z.object({
    fields: z.tuple([
      z.object({ int: z.union([z.number(), z.string()]) }),
      z.object({ int: z.union([z.number(), z.string()]) }),
    ]),
  });
  const Datum = z.object({
    fields: z
      .tuple([z.object({ map: z.array(z.object({ k: z.object({ bytes: z.string() }), v: z.unknown() })) })])
      .rest(z.unknown()),
  });
  const parsed = Datum.safeParse(datum);
  const entry = parsed.data?.fields[0].map.find(({ k }) => k.bytes === DEMO_VAULT.limitScriptHash);
  const state = State.safeParse(entry?.v);
  if (!state.success) throw new AppError('unavailable', 'The demo vault could not be read right now.');
  const [periodEnd, spent] = state.data.fields;
  return Number(periodEnd.int) > nowMs ? BigInt(spent.int) : 0n;
}

/** A CIP-68 fungible token's name starts with a 4-byte label that is not part of what people call it. */
function tokenLabel(nameHex: string): string {
  const name = nameHex.startsWith('0014df10') ? nameHex.slice(8) : nameHex;
  return assetNameText(name) ?? `${nameHex.slice(0, 8)}…`;
}
