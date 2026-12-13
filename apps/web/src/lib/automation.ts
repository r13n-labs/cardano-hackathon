import { AUTOMATION_LIMITS, MIN_RULE_LIMIT_ADA, ORDER_OVERHEAD_ADA } from '@ch/domain/automation';

import type { NewRule } from './keeper.ts';

type RuleField = Exclude<keyof NewRule, 'text'>;
export type RuleDraft = Record<keyof NewRule, string>;
export type RuleProblem = { key: RuleField; message: string };

export const DEFAULT_DRAFT: RuleDraft = {
  text: '',
  minGapPct: '2',
  tradeAda: '15',
  slippagePct: '1',
  minProfitAda: '0',
  cooldownSec: '60',
};

export const FIELDS: { key: RuleField; label: string; unit: string; decimals: number }[] = [
  { key: 'minGapPct', label: 'Minimum price gap', unit: '%', decimals: 2 },
  { key: 'tradeAda', label: 'ADA per trade', unit: 'ADA', decimals: 6 },
  { key: 'slippagePct', label: 'Max slippage per order', unit: '%', decimals: 2 },
  { key: 'minProfitAda', label: 'Min profit before fees', unit: 'ADA', decimals: 6 },
  { key: 'cooldownSec', label: 'Wait after each trade', unit: 's', decimals: 3 },
];

/** Reject blanks and values the keeper would round before asking the wallet to sign in. */
export function parseRule(draft: RuleDraft, token: string, local: boolean): NewRule | RuleProblem {
  const terms = {} as Record<RuleField, number>;
  for (const { key, label, unit, decimals } of FIELDS) {
    const value = draft[key].trim();
    const amount = Number(value);
    const { min, max } = AUTOMATION_LIMITS[key];
    if (!/^\d*\.?\d+$/.test(value) || !Number.isFinite(amount) || (value.split('.')[1]?.length ?? 0) > decimals) {
      return { key, message: `Enter a number for “${label}” with up to ${decimals} decimal places.` };
    }
    if (!local && (amount < min || amount > max)) {
      return { key, message: `${label} must be between ${min} and ${max.toLocaleString('en-US')} ${unit}.` };
    }
    if (local && key === 'tradeAda' && amount === 0) return { key, message: 'Enter an amount above zero.' };
    if (local && key === 'slippagePct' && amount > 100) return { key, message: 'Slippage cannot exceed 100%.' };
    terms[key] = amount;
  }
  const text = draft.text.trim() || `Trade ${token} when prices differ by at least ${terms.minGapPct}%`;
  return { ...terms, text };
}

/** Compare with the full daily allowance. A temporary shortfall resets at midnight UTC. */
export function ruleCapacityProblem(tradeAda: number, dailyLimit: number, local: boolean): string | null {
  if (!local && dailyLimit < MIN_RULE_LIMIT_ADA) {
    return `This vault’s daily limit is too low for the smallest trade, which needs ${MIN_RULE_LIMIT_ADA} ADA including fees and deposits.`;
  }
  const maxTrade = Math.round((dailyLimit - ORDER_OVERHEAD_ADA) * 1e6) / 1e6;
  if (maxTrade <= 0) return 'This vault’s daily limit cannot cover both orders’ fees and deposits.';
  if (tradeAda > maxTrade) {
    return `The daily limit allows up to ${maxTrade} ADA per trade after fees and deposits. Reduce the trade amount to fit.`;
  }
  return null;
}
