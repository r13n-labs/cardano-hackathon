import { adaPerToken } from '@ch/adapters/venue';
import { AmountError, parseDecimalAmount } from '@ch/domain/amount';
import { AppError } from '@ch/domain/errors';
import { type Context, Hono } from 'hono';
import { z } from 'zod';

import { AUTOMATION_LIMITS } from '../agent/proposals.ts';
import type { AppEnv } from '../app.ts';
import { decodeConfig } from '../config.ts';
import { shownPools } from '../trade/chain.ts';
import { PAIR } from '../trade/pair.ts';
import { chainDeps, SubmitBody } from '../trade/routes.ts';
import type { Outcome } from './vault-keeper.ts';

const LIMIT_LABELS: Record<keyof typeof AUTOMATION_LIMITS, string> = {
  minGapPct: 'The price difference (%)',
  tradeAda: 'ADA per trade',
  slippagePct: 'The price slip (%)',
  minProfitAda: 'The smallest profit (ADA)',
  cooldownSec: 'The wait after a trade (seconds)',
};

const within = ({ min, max }: { min: number; max: number }) => z.number().min(min).max(max);
const RuleBody = z.strictObject({
  text: z.string().trim().min(1).max(200),
  minGapPct: within(AUTOMATION_LIMITS.minGapPct),
  tradeAda: within(AUTOMATION_LIMITS.tradeAda),
  slippagePct: within(AUTOMATION_LIMITS.slippagePct),
  minProfitAda: within(AUTOMATION_LIMITS.minProfitAda),
  cooldownSec: within(AUTOMATION_LIMITS.cooldownSec),
});

const RulePatch = z.strictObject({ enabled: z.boolean() });
const SignInBody = z.strictObject({
  message: z.string().max(1_000),
  signature: z.string().max(8_192),
  key: z.string().max(2_048),
});
const CreateBody = z.strictObject({ owner: z.string(), dailyLimitAda: z.number().min(10).max(100_000) });
const DepositBody = z.strictObject({
  owner: z.string(),
  ada: z.number().min(0).max(1_000_000).optional(),
  token: z.number().min(0).max(1_000_000).optional(),
});
const CloseBody = z.strictObject({ owner: z.string() });

/** The vault has to hold a little ADA beside any token, and a deposit this small would mostly be fees. */
const MIN_DEPOSIT = 1_000_000n;

/**
 * The agent vault's API: the vault, its automations and the transactions its owner signs. The same shape as the
 * keeper the team runs locally (`off-chain/src/keeper/server.ts`), plus wallet sign-in for changing rules.
 */
export function createKeeperRoutes() {
  const routes = new Hono<AppEnv>();

  routes.use(async (c, next) => {
    if (decodeConfig(c.env).network !== 'preprod') {
      throw new AppError('unavailable', 'The agent vault runs on the preprod test network only.');
    }
    await next();
  });

  routes.get('/health', async (c) => {
    const { agentKeyHash } = unwrap(await keeper(c).health());
    return c.json({ ok: true, prices: 'live', agentKeyHash, tokenUnit: PAIR.unit, signIn: true });
  });

  routes.get('/market', async (c) => {
    const { minswap, sundae } = await shownPools(chainDeps(c.env));
    if (!minswap || !sundae) return c.json(null);
    const prices = { minswap: adaPerToken(minswap), sundae: adaPerToken(sundae) };
    return c.json({
      at: Date.now(),
      prices,
      gapBps: Math.round(((prices.sundae - prices.minswap) / prices.minswap) * 10_000),
    });
  });

  routes.get('/vaults/:owner', async (c) => c.json(unwrap(await keeper(c).status(c.req.param('owner')))));

  routes.get('/vaults/:owner/rules', async (c) => c.json(unwrap(await keeper(c).rules(c.req.param('owner')))));

  routes.get('/vaults/:owner/activity', async (c) => {
    const limit = z.coerce.number().int().min(1).max(200).catch(60).parse(c.req.query('limit'));
    return c.json(unwrap(await keeper(c).activity(c.req.param('owner'), limit)));
  });

  routes.post('/vaults/:owner/challenge', async (c) =>
    c.json(unwrap(await keeper(c).challenge(c.req.param('owner'))), 201),
  );

  routes.post('/vaults/:owner/sign-in', async (c) => {
    const { message, signature, key } = await body(c, SignInBody, 'The wallet did not return a signature.');
    return c.json(unwrap(await keeper(c).signIn(c.req.param('owner'), message, { signature, key })), 201);
  });

  routes.post('/vaults/:owner/rules', async (c) => {
    const rule = RuleBody.safeParse(await c.req.json().catch(() => undefined));
    if (!rule.success) throw new AppError('invalid_request', ruleProblem(rule.error));
    const { text, minGapPct, tradeAda, slippagePct, minProfitAda, cooldownSec } = rule.data;
    const added = await keeper(c).addRule(c.req.param('owner'), session(c), {
      text,
      minGapBps: Math.round(minGapPct * 100),
      tradeLovelace: Math.round(tradeAda * 1e6),
      slippageBps: Math.round(slippagePct * 100),
      minProfitLovelace: Math.round(minProfitAda * 1e6),
      cooldownMs: Math.round(cooldownSec * 1_000),
    });
    return c.json(unwrap(added), 201);
  });

  routes.patch('/vaults/:owner/rules/:id', async (c) => {
    const { enabled } = await body(c, RulePatch, 'Say whether the rule is on.');
    const { owner, id } = c.req.param();
    return c.json(unwrap(await keeper(c).setRuleEnabled(owner, session(c), id, enabled)));
  });

  routes.delete('/vaults/:owner/rules/:id', async (c) => {
    const { owner, id } = c.req.param();
    return c.json(unwrap(await keeper(c).removeRule(owner, session(c), id)));
  });

  routes.post('/tx/vault/create', async (c) => {
    const { owner, dailyLimitAda } = await body(c, CreateBody, 'Set a daily limit between 10 and 100,000 ADA.');
    return c.json(unwrap(await keeper(c).create(owner, Math.round(dailyLimitAda * 1e6))));
  });

  routes.post('/tx/vault/deposit', async (c) => {
    const { owner, ada, token } = await body(c, DepositBody, 'Enter an amount to deposit.');
    const amounts = { lovelace: raw(ada), token: raw(token) };
    if (amounts.lovelace < MIN_DEPOSIT && amounts.token < MIN_DEPOSIT) {
      throw new AppError('invalid_request', `The smallest deposit is 1 ADA or 1 ${PAIR.symbol}.`);
    }
    return c.json(unwrap(await keeper(c).deposit(owner, amounts)));
  });

  routes.post('/tx/vault/close', async (c) => {
    const { owner } = await body(c, CloseBody, 'Connect the wallet that owns the vault.');
    return c.json(unwrap(await keeper(c).close(owner)));
  });

  routes.post('/tx/submit', async (c) => {
    const { tx, witnessSet } = await body(c, SubmitBody, 'That is not a signed transaction.');
    return c.json(unwrap(await keeper(c).submit(tx, witnessSet)));
  });

  return routes;
}

function keeper(c: Context<AppEnv>) {
  return c.env.KEEPER.getByName('global');
}

function unwrap<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw new AppError(outcome.code, outcome.message);
  return outcome.value;
}

function session(c: Context<AppEnv>): string {
  return /^Bearer ([0-9a-f]{64})$/.exec(c.req.header('authorization') ?? '')?.[1] ?? '';
}

async function body<T>(c: Context<AppEnv>, schema: z.ZodType<T>, message: string): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) throw new AppError('invalid_request', message);
  return parsed.data;
}

function ruleProblem(error: z.ZodError): string {
  const field = error.issues[0]?.path[0];
  const known = (Object.keys(LIMIT_LABELS) as (keyof typeof LIMIT_LABELS)[]).find((key) => key === field);
  if (!known) return 'Check the rule and try again.';
  const { min, max } = AUTOMATION_LIMITS[known];
  return `${LIMIT_LABELS[known]} must be between ${min} and ${max.toLocaleString('en-US')}.`;
}

function raw(amount: number | undefined): bigint {
  try {
    return parseDecimalAmount((amount ?? 0).toFixed(6), 6);
  } catch (cause) {
    if (cause instanceof AmountError) throw new AppError('invalid_request', 'Enter a plain number.', { cause });
    throw cause;
  }
}
