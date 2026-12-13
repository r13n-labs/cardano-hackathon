import { adaPerToken, quoteVenue, type Venue, type VenuePool } from '@ch/adapters/venue';
import { defineTool, untrusted } from '@ch/agent-runtime/tools';
import type { ChainReader } from '@ch/cardano/chain';
import type { ProtocolRow, YieldRow } from '@ch/data/defillama';
import type { LendingRow } from '@ch/data/liqwid';
import { ADA_DECIMALS, formatRawAmount, parseDecimalAmount, rawFromText } from '@ch/domain/amount';
import { AppError } from '@ch/domain/errors';
import type { Db } from '@ch/jobs/jobs';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';

import { holdingsTarget } from '../chain.ts';
import type { Config } from '../config.ts';
import { type Freshness, readSnapshot } from '../research/store.ts';
import { MIN_ADA, MIN_TOKEN, PAIR } from '../trade/pair.ts';
import { AUTOMATION_LIMITS, type Proposal, statedTerms } from './proposals.ts';

export const APPROVED_TOOLS = [
  'list_protocols',
  'get_protocol',
  'list_yields',
  'list_lending_markets',
  'get_wallet_balances',
  'quote_trade',
  'draft_automation',
] as const;

const DEFAULT_LIMIT = 10;
const MAX_ASSETS_SHOWN = 15;

export interface ToolDeps {
  db: Db;
  config: Config;
  /** Created lazily: only a balance lookup needs the chain. */
  reader: () => ChainReader;
  nowMs: () => number;
  /** Everything the user has written in this conversation. */
  said: () => string;
  /** Live preprod pools of the pair the app trades. */
  pools: () => Promise<Record<Venue, VenuePool | null>>;
}

/** The complete tool set. Tools read or draft; none can sign, submit, save, fetch arbitrary URLs or write state. */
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

  const listLendingMarkets = defineTool({
    name: 'list_lending_markets',
    label: 'Liqwid lending markets',
    description:
      'Lists lending markets on Liqwid (Cardano mainnet) with supply and borrow APY, utilization and size. Markets ' +
      'being delisted are marked: never recommend those.',
    parameters: Type.Object({
      symbol: Type.Optional(Type.String({ minLength: 1, maxLength: 20 })),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 25 })),
    }),
    replay: 'safe',
    async run(args) {
      const { snapshot, freshness } = await readSnapshot(deps.db, 'lending', deps.nowMs());
      const symbol = args.symbol?.toLowerCase();
      const rows = snapshot.rows
        .filter((row) => !symbol || row.symbol.toLowerCase().includes(symbol))
        .slice(0, args.limit ?? DEFAULT_LIMIT);
      if (rows.length === 0) return { text: `${sourceLine(freshness, 'Liqwid')}\nNo markets match.` };
      const lines = rows.map((row, index) => `${index + 1}. ${lendingLine(row)}`);
      return { text: `${sourceLine(freshness, 'Liqwid')}\n${untrusted('liqwid', lines.join('\n'))}` };
    },
  });

  const quoteTrade = defineTool({
    name: 'quote_trade',
    label: 'Trade quote',
    description:
      `Quotes a swap between ADA and ${PAIR.symbol} on the preprod test network at Minswap and SundaeSwap, and shows ` +
      'the user a card that opens it on the Trade page. Use it whenever the user wants a price, a swap or a limit ' +
      `order. side "buy" spends ADA to get ${PAIR.symbol}; "sell" spends ${PAIR.symbol} to get ADA. amount is what they ` +
      'pay. Set limitPrice (ADA per token) only for a limit order. It places nothing: the user reviews and signs.',
    parameters: Type.Object({
      side: Type.Union([Type.Literal('buy'), Type.Literal('sell')]),
      amount: Type.Number({ exclusiveMinimum: 0, maximum: 1_000_000 }),
      limitPrice: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 1_000_000 })),
    }),
    replay: 'safe',
    async run(args) {
      const [paySymbol, receiveSymbol] = args.side === 'buy' ? ['ADA', PAIR.symbol] : [PAIR.symbol, 'ADA'];
      if (args.amount < Number(args.side === 'buy' ? MIN_ADA : MIN_TOKEN) / 1e6) {
        return { text: 'The minimum order is 5 ADA to buy or 2 tUSD to sell. Ask for a larger amount.', isError: true };
      }
      if ([args.amount, args.limitPrice].some((value) => value !== undefined && Number(decimal(value)) !== value)) {
        return {
          text: 'Order amounts and prices support up to 6 decimal places. Ask for a revised value.',
          isError: true,
        };
      }
      const pay = decimal(args.amount);
      const amountIn = parseDecimalAmount(pay, 6);
      const pools = await deps.pools();
      const quotes = VENUES.flatMap((venue) => {
        const pool = pools[venue];
        if (!pool) return [];
        try {
          return [{ venue, price: adaPerToken(pool), out: quoteVenue(pool, args.side, amountIn).amountOut }];
        } catch {
          return []; // Too large for this pool, or nothing left after rounding.
        }
      }).sort((a, b) => (b.out > a.out ? 1 : -1));
      const [best] = quotes;
      if (!best) return { text: 'Neither exchange can fill that right now. Suggest a smaller amount.', isError: true };
      const limitPrice = args.limitPrice === undefined ? null : decimal(args.limitPrice);
      if (limitPrice && !quotes.some((quote) => quote.venue === 'minswap')) {
        return { text: 'Limit orders require a Minswap quote. Try again later or change the amount.', isError: true };
      }
      const proposal: Proposal = {
        kind: 'trade',
        side: args.side,
        venue: limitPrice ? 'minswap' : best.venue,
        pay: { symbol: paySymbol ?? '', amount: pay },
        receive: limitPrice ? null : { symbol: receiveSymbol ?? '', amount: formatRawAmount(best.out, 6) },
        limitPrice,
      };
      const lines = quotes.map(
        ({ venue, price, out }) =>
          `${VENUE_LABELS[venue]}: about ${formatRawAmount(out, 6)} ${receiveSymbol}, at ${price.toFixed(4)} ADA per ${PAIR.symbol}`,
      );
      return {
        text:
          `Live preprod quotes for ${pay} ${paySymbol} (test network, not real money):\n${lines.join('\n')}\n` +
          'Each order also costs up to 2 ADA in exchange fees, plus a 2 ADA deposit that comes back. ' +
          (limitPrice ? `A limit order at ${limitPrice} ADA would wait on Minswap. ` : '') +
          `A card with these numbers is on screen. Its button opens the Trade page, where they review the order and sign it in their own wallet. ${REPLY_NOTE}`,
        details: { ...proposal },
      };
    },
  });

  const draftAutomation = defineTool({
    name: 'draft_automation',
    label: 'Draft automation',
    description:
      `Drafts an arbitrage rule for the user's vault: when the ${PAIR.symbol} price differs between Minswap and ` +
      'SundaeSwap on preprod by at least minGapPct, the agent buys on the cheaper one and sells on the dearer one. ' +
      'This is the only kind of automation that exists. Use it when the user asks to automate, monitor or arbitrage a ' +
      'price gap (50 bps is 0.5). Leave out anything the user did not say. It saves nothing: the user gets a card and ' +
      'decides.',
    parameters: Type.Object({
      minGapPct: bounded(AUTOMATION_LIMITS.minGapPct),
      tradeAda: Type.Optional(bounded(AUTOMATION_LIMITS.tradeAda)),
      slippagePct: Type.Optional(bounded(AUTOMATION_LIMITS.slippagePct)),
      minProfitAda: Type.Optional(bounded(AUTOMATION_LIMITS.minProfitAda)),
      cooldownSec: Type.Optional(bounded(AUTOMATION_LIMITS.cooldownSec)),
    }),
    replay: 'safe',
    async run(args) {
      const { minswap, sundae } = await deps.pools();
      const stated = statedTerms(args, deps.said());
      const gapPct =
        minswap && sundae ? Math.abs((adaPerToken(sundae) - adaPerToken(minswap)) / adaPerToken(minswap)) * 100 : null;
      const tradeAda = stated.tradeAda ?? 15;
      const net = minswap && sundae ? netAfterFees(minswap, sundae, tradeAda) : null;
      const proposal: Proposal = {
        kind: 'automation',
        text: `Trade ${PAIR.symbol} when prices differ by at least ${args.minGapPct}%`,
        minGapPct: args.minGapPct,
        tradeAda,
        slippagePct: stated.slippagePct ?? 1,
        minProfitAda: stated.minProfitAda ?? 0,
        cooldownSec: stated.cooldownSec ?? 60,
        currentGapPct: gapPct === null ? null : round2(gapPct),
        netAdaNow: net === null ? null : round2(net),
      };
      const now =
        gapPct === null
          ? 'One of the exchanges is not answering, so the current gap is unknown.'
          : `The gap right now is ${gapPct.toFixed(2)}%, so the price gap ${gapPct >= args.minGapPct ? 'meets' : 'is below'} the threshold. Profit, balance and cooldown checks still apply.`;
      const outcome =
        net === null
          ? 'What a trade would earn right now is unknown.'
          : `After estimated fees, one trade at current prices would ${net < 0 ? 'LOSE' : 'make'} about ${Math.abs(net).toFixed(2)} ADA: tell them.`;
      return {
        text:
          `Drafted: trade ${proposal.tradeAda} ADA when the gap is at least ${proposal.minGapPct}%, ${proposal.slippagePct}% ` +
          `slippage per leg, at least ${proposal.minProfitAda} ADA profit before processing fees, ${proposal.cooldownSec} s between trades. ${now} ` +
          `${outcome} A card with these numbers is on screen. Its button saves the rule to their vault; after that the agent trades on its own, without asking, inside the vault limits the chain enforces. ${REPLY_NOTE}`,
        details: { ...proposal },
      };
    },
  });

  return [listProtocols, getProtocol, listYields, listLendingMarkets, getWalletBalances, quoteTrade, draftAutomation];
}

/** Appended to a draft's result so the answer adds to the card instead of reading it out. */
const REPLY_NOTE = 'Reply to them as "you" in one or two short sentences, with only what the card does not say.';

/** Both exchanges' fill fees plus the network fee for one round trip, as paid by the keeper's preprod trades. */
const ROUND_TRIP_FEES_ADA = 3.3;

/** What one arbitrage of this size would make right now: buy on the cheaper exchange, sell on the dearer one. */
function netAfterFees(minswap: VenuePool, sundae: VenuePool, tradeAda: number): number | null {
  const [cheap, dear] = adaPerToken(minswap) <= adaPerToken(sundae) ? [minswap, sundae] : [sundae, minswap];
  const spent = parseDecimalAmount(decimal(tradeAda), ADA_DECIMALS);
  try {
    const bought = quoteVenue(cheap, 'buy', spent).amountOut;
    const returned = quoteVenue(dear, 'sell', bought).amountOut;
    return Number(returned - spent) / 1e6 - ROUND_TRIP_FEES_ADA;
  } catch {
    return null; // One pool cannot fill a trade this large.
  }
}

const VENUES: readonly Venue[] = ['minswap', 'sundae'];
const VENUE_LABELS: Record<Venue, string> = { minswap: 'Minswap', sundae: 'SundaeSwap' };

function bounded({ min, max }: { min: number; max: number }) {
  return Type.Number({ minimum: min, maximum: max });
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** A plain decimal with at most 6 places, as the trade page and the ledger need it. */
function decimal(value: number): string {
  return value.toFixed(6).replace(/\.?0+$/, '');
}

function sourceLine(freshness: Freshness, provider = 'DefiLlama'): string {
  const origin = freshness.origin === 'live' ? 'live snapshot' : 'bundled snapshot';
  return `Source: ${provider} ${origin} fetched ${freshness.fetchedAt}${freshness.stale ? ' (stale: say so)' : ''}.`;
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

function lendingLine(row: LendingRow): string {
  const parts = [
    `${row.symbol}: supply APY ${pct(row.supplyApyPct, false)}, borrow APY ${pct(row.borrowApyPct, false)}`,
    `utilization ${pct(row.utilizationPct, false)}`,
    `supplied ${usd(row.suppliedUsd)}`,
    `available ${usd(row.availableUsd)}`,
  ];
  if ((row.utilizationPct ?? 0) >= 95) parts.push('almost fully lent out: withdrawals may have to wait, say so');
  if (row.delisting) parts.push('BEING DELISTED: do not recommend');
  if (row.frozen) parts.push('frozen');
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
