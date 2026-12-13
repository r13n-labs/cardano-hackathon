/** Shared by the assistant's drafts, the rule form and the hosted keeper's request validation. */
export const AUTOMATION_LIMITS = {
  minGapPct: { min: 0.2, max: 50 },
  tradeAda: { min: 5, max: 500 },
  slippagePct: { min: 0.1, max: 5 },
  minProfitAda: { min: 0, max: 100 },
  cooldownSec: { min: 30, max: 86_400 },
} as const;

/** Each of the two keeper orders reserves 2 ADA for processing and a 2 ADA refundable deposit. */
export const ORDER_OVERHEAD_ADA = 8;
export const MIN_RULE_LIMIT_ADA = AUTOMATION_LIMITS.tradeAda.min + ORDER_OVERHEAD_ADA;
