import { z } from 'zod';

/**
 * What the assistant may hand the user to act on. A draft only: the browser shows it as a card, and saving a rule or
 * signing a trade takes the user's own click. Limits are enforced here, so a model cannot draft past them.
 */
export const AUTOMATION_LIMITS = {
  minGapPct: { min: 0.2, max: 50 },
  tradeAda: { min: 5, max: 500 },
  slippagePct: { min: 0.1, max: 5 },
  minProfitAda: { min: 0, max: 100 },
  cooldownSec: { min: 30, max: 86_400 },
} as const;

const within = ({ min, max }: { min: number; max: number }) => z.number().min(min).max(max);

const AutomationProposal = z.strictObject({
  kind: z.literal('automation'),
  text: z.string().max(200),
  minGapPct: within(AUTOMATION_LIMITS.minGapPct),
  tradeAda: within(AUTOMATION_LIMITS.tradeAda),
  slippagePct: within(AUTOMATION_LIMITS.slippagePct),
  minProfitAda: within(AUTOMATION_LIMITS.minProfitAda),
  cooldownSec: within(AUTOMATION_LIMITS.cooldownSec),
  /** The gap between the two exchanges when this was drafted, or null when a price was missing. */
  currentGapPct: z.number().nullable(),
  /** What one trade of this size would make at that moment after every fee: usually a loss when the trade is small. */
  netAdaNow: z.number().nullable(),
});

const TradeProposal = z.strictObject({
  kind: z.literal('trade'),
  side: z.enum(['buy', 'sell']),
  venue: z.enum(['minswap', 'sundae']),
  pay: z.strictObject({ symbol: z.string(), amount: z.string() }),
  /** Roughly what the pool would return now. Null for a limit order, which waits for its price. */
  receive: z.strictObject({ symbol: z.string(), amount: z.string() }).nullable(),
  limitPrice: z.string().nullable(),
});

const ProposalSchema = z.discriminatedUnion('kind', [AutomationProposal, TradeProposal]);

export type Proposal = z.infer<typeof ProposalSchema>;

/** The tools whose results may reach the browser as a card. */
const PROPOSING_TOOLS: ReadonlySet<string> = new Set(['draft_automation', 'quote_trade']);

/** Reads a draft from a finished tool call. Anything else a tool returns stays on the server. */
export function proposalFrom(toolName: string, result: unknown): Proposal | null {
  if (!PROPOSING_TOOLS.has(toolName) || typeof result !== 'object' || result === null || !('details' in result)) {
    return null;
  }
  const parsed = ProposalSchema.safeParse(result.details);
  return parsed.success ? parsed.data : null;
}

interface OptionalTerms {
  tradeAda?: number | undefined;
  slippagePct?: number | undefined;
  minProfitAda?: number | undefined;
  cooldownSec?: number | undefined;
}

const NUMBER_WORD = /\b(five|ten|fifteen|twenty|thirty|forty|fifty|hundred|thousand)\b/i;

/**
 * The optional terms the user actually asked for. Small models fill in the ones nobody mentioned, so a value counts
 * only when the user's own words bring it up; the rest fall back to the app's defaults.
 */
export function statedTerms(drafted: OptionalTerms, said: string): OptionalTerms {
  const when = <T>(stated: boolean, value: T) => (stated ? value : undefined);
  const size = drafted.tradeAda;
  return {
    tradeAda: when(size !== undefined && (saysNumber(said, size) || NUMBER_WORD.test(said)), size),
    slippagePct: when(/slip/i.test(said), drafted.slippagePct),
    minProfitAda: when(/profit|earn|gain/i.test(said), drafted.minProfitAda),
    cooldownSec: when(
      /wait|cool.?down|pause|every|second|minute|hour|\b(sec|min)s?\b/i.test(said),
      drafted.cooldownSec,
    ),
  };
}

function saysNumber(text: string, value: number): boolean {
  return (text.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?/g) ?? []).some((found) => Number(found) === value);
}
