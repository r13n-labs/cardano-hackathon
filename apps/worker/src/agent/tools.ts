import type { AgentTool } from '@earendil-works/pi-agent-core';
import { defineTool, untrusted } from '@harness/agent-runtime/tools';
import type { ChainReader } from '@harness/cardano/chain';
import type { ProtocolRow, YieldRow } from '@harness/data/defillama';
import { ADA_DECIMALS, formatRawAmount, rawFromText } from '@harness/domain/amount';
import { AppError } from '@harness/domain/errors';
import type { Db } from '@harness/jobs/jobs';
import { Type } from 'typebox';

import { holdingsTarget } from '../chain.ts';
import type { Config } from '../config.ts';
import { type Freshness, readSnapshot } from '../research/store.ts';

export const APPROVED_TOOLS = ['list_protocols', 'get_protocol', 'list_yields', 'get_wallet_balances'] as const;

const DEFAULT_LIMIT = 10;
const MAX_ASSETS_SHOWN = 15;

export interface ToolDeps {
  db: Db;
  config: Config;
  /** Created lazily: only a balance lookup needs the chain. */
  reader: () => ChainReader;
  nowMs: () => number;
}

/** The complete, read-only tool set. Nothing here can sign, submit, fetch arbitrary URLs or write state. */
export function createTools(deps: ToolDeps): AgentTool[] {
  const listProtocols = defineTool({
    name: 'list_protocols',
    label: 'Cardano protocols',
    description:
      'Lists Cardano DeFi protocols ranked by TVL on Cardano, from DefiLlama. Optionally filter by category ' +
      '(for example Dexs, Lending, CDP, Liquid Staking).',
    parameters: Type.Object({
      category: Type.Optional(Type.String({ minLength: 1, maxLength: 40 })),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 25 })),
    }),
    replay: 'safe',
    async run(args) {
      const { snapshot, freshness } = await readSnapshot(deps.db, 'protocols', deps.nowMs());
      const category = args.category?.toLowerCase();
      const rows = snapshot.rows
        .filter((row) => !category || row.category?.toLowerCase() === category)
        .slice(0, args.limit ?? DEFAULT_LIMIT);
      if (rows.length === 0) return { text: `${sourceLine(freshness)}\nNo protocols match.` };
      const lines = rows.map((row, index) => `${index + 1}. ${protocolLine(row)}`);
      return { text: `${sourceLine(freshness)}\n${untrusted('defillama', lines.join('\n'))}` };
    },
  });

  const getProtocol = defineTool({
    name: 'get_protocol',
    label: 'Protocol details',
    description: 'Details of one Cardano protocol by its slug, as returned by list_protocols.',
    parameters: Type.Object({ slug: Type.String({ minLength: 1, maxLength: 80 }) }),
    replay: 'safe',
    async run(args) {
      const { snapshot, freshness } = await readSnapshot(deps.db, 'protocols', deps.nowMs());
      const row = snapshot.rows.find((candidate) => candidate.slug === args.slug);
      if (!row) return { text: `No Cardano protocol has the slug "${args.slug}".`, isError: true };
      const details = [
        protocolLine(row),
        `Runs on ${row.chainCount} chain(s); total TVL ${usd(row.totalTvlUsd)}.`,
        row.url ? `Website: ${row.url}` : null,
        row.description ? `Description: ${row.description}` : null,
      ].filter(Boolean);
      return { text: `${sourceLine(freshness)}\n${untrusted('defillama', details.join('\n'))}` };
    },
  });

  const listYields = defineTool({
    name: 'list_yields',
    label: 'Cardano yields',
    description:
      'Lists Cardano yield pools from DefiLlama, ranked by TVL. APY figures are past observations in percent, ' +
      'not promises. Optionally filter by project slug or to stablecoin pools.',
    parameters: Type.Object({
      project: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
      stablecoinOnly: Type.Optional(Type.Boolean()),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 25 })),
    }),
    replay: 'safe',
    async run(args) {
      const { snapshot, freshness } = await readSnapshot(deps.db, 'yields', deps.nowMs());
      const rows = snapshot.rows
        .filter((row) => (!args.project || row.project === args.project) && (!args.stablecoinOnly || row.stablecoin))
        .slice(0, args.limit ?? DEFAULT_LIMIT);
      if (rows.length === 0) return { text: `${sourceLine(freshness)}\nNo pools match.` };
      const lines = rows.map((row, index) => `${index + 1}. ${yieldLine(row)}`);
      return { text: `${sourceLine(freshness)}\n${untrusted('defillama', lines.join('\n'))}` };
    },
  });

  const getWalletBalances = defineTool({
    name: 'get_wallet_balances',
    label: 'Wallet balances',
    description:
      `Reads the ADA and native-token balances of a ${deps.config.network} payment address, or of a whole wallet ` +
      'account given its stake address. Read-only.',
    parameters: Type.Object({ address: Type.String({ minLength: 10, maxLength: 200 }) }),
    replay: 'safe',
    async run(args, signal) {
      let target: ReturnType<typeof holdingsTarget>;
      try {
        target = holdingsTarget(args.address, deps.config);
      } catch (error) {
        if (error instanceof AppError) return { text: error.message, isError: true };
        throw error;
      }
      const holdings = await deps.reader().holdings(target, signal);
      const ada = formatRawAmount(rawFromText(holdings.lovelace), ADA_DECIMALS);
      const assets = holdings.assets.slice(0, MAX_ASSETS_SHOWN).map((asset) => {
        const amount =
          asset.decimals === null
            ? `${asset.quantity} (raw units)`
            : formatRawAmount(rawFromText(asset.quantity), asset.decimals);
        return `- ${asset.name ?? asset.fingerprint ?? asset.unit}: ${amount}`;
      });
      const more =
        holdings.assets.length > MAX_ASSETS_SHOWN
          ? `\n…and ${holdings.assets.length - MAX_ASSETS_SHOWN} more assets.`
          : '';
      const rewards =
        holdings.rewardsLovelace === null
          ? ''
          : `\nWithdrawable rewards: ${formatRawAmount(rawFromText(holdings.rewardsLovelace), ADA_DECIMALS)} ADA.`;
      return {
        text:
          `Chain tip slot ${holdings.tip.slot} at ${holdings.tip.blockTime} (${holdings.network}).\n` +
          `ADA: ${ada}${rewards}\n` +
          (assets.length ? untrusted('chain', `Native assets:\n${assets.join('\n')}${more}`) : 'No native assets.'),
      };
    },
  });

  return [listProtocols, getProtocol, listYields, getWalletBalances];
}

function sourceLine(freshness: Freshness): string {
  const origin = freshness.origin === 'live' ? 'live snapshot' : 'bundled snapshot';
  return `Source: DefiLlama ${origin} fetched ${freshness.fetchedAt}${freshness.stale ? ' (stale: say so)' : ''}.`;
}

function protocolLine(row: ProtocolRow): string {
  return (
    `${row.name} [slug: ${row.slug}] — ${row.category ?? 'uncategorized'} — Cardano TVL ${usd(row.cardanoTvlUsd)} ` +
    `(1d ${pct(row.change1dPct)}, 7d ${pct(row.change7dPct)})`
  );
}

function yieldLine(row: YieldRow): string {
  const parts = [
    `${row.project} ${row.symbol}${row.poolMeta ? ` (${row.poolMeta})` : ''}`,
    `APY ${pct(row.apyPct, false)} (base ${pct(row.apyBasePct, false)}, reward ${pct(row.apyRewardPct, false)})`,
    `TVL ${usd(row.tvlUsd)}`,
    `IL risk ${row.ilRisk ?? 'unknown'}`,
  ];
  if (row.outlier) parts.push('flagged as an outlier');
  return parts.join(', ');
}

function usd(value: number | null): string {
  if (value === null) return 'unknown';
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

function pct(value: number | null, signed = true): string {
  if (value === null) return 'unknown';
  return `${signed && value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}
