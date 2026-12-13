import { env } from 'cloudflare:workers';
import type { VenuePool } from '@ch/adapters/venue';
import { assertExactTools } from '@ch/agent-runtime/tools';
import { drizzle } from 'drizzle-orm/d1';
import { describe, expect, it } from 'vitest';

import { proposalFrom, statedTerms } from '../src/agent/proposals.ts';
import { APPROVED_TOOLS, createTools } from '../src/agent/tools.ts';

const minswap: VenuePool = {
  venue: 'minswap',
  reserveAda: 9_196_749_091n,
  reserveToken: 4_785_562_052n,
  feeBps: 100n,
  lpAsset: { policyId: 'ab'.repeat(28), assetNameHex: '00' },
};
const sundae: VenuePool = {
  venue: 'sundae',
  reserveAda: 10_801_740_844n,
  reserveToken: 4_216_358_156n,
  feeBps: 50n,
  fixedTokenPerAda: { numerator: 53n, denominator: 100n },
};

function tools(pools: Record<'minswap' | 'sundae', VenuePool | null> = { minswap, sundae }, said = 'arb the gap') {
  return createTools({
    db: drizzle(env.DB),
    config: { network: 'preprod', koiosToken: undefined, devnetIndexerUrl: undefined },
    reader: () => {
      throw new Error('a draft never reads a wallet');
    },
    nowMs: () => Date.now(),
    said: () => said,
    pools: async () => pools,
  });
}

async function run(name: string, args: Record<string, unknown>, available = tools()) {
  const tool = available.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.execute('call-1', args as never, undefined);
}

describe('drafts from the assistant', () => {
  it('registers exactly the approved tools', () => {
    expect(() => assertExactTools(tools(), APPROVED_TOOLS)).not.toThrow();
  });

  it('turns a gap rule into a card with sensible defaults and the gap right now', async () => {
    const result = await run('draft_automation', { minGapPct: 1 });
    expect(proposalFrom('draft_automation', result)).toEqual({
      kind: 'automation',
      text: 'Trade tUSD when prices differ by at least 1%',
      minGapPct: 1,
      tradeAda: 15,
      slippagePct: 1,
      minProfitAda: 0,
      cooldownSec: 60,
      currentGapPct: 1.82,
      // 15 ADA buys 7.91025 tUSD on Sundae, which sells for 15.0251 ADA on Minswap, before 3.3 ADA of fees.
      netAdaNow: -3.27,
    });
    expect(JSON.stringify(result.content)).toContain('meets the threshold');
    expect(JSON.stringify(result.content)).toContain('before processing fees');
    expect(JSON.stringify(result.content)).toContain('LOSE about 3.27 ADA');
  });

  it('counts every fee, so a wide gap and a large trade can pay', async () => {
    const dear: VenuePool = { ...minswap, reserveToken: 3_800_000_000n };
    const result = await run(
      'draft_automation',
      { minGapPct: 5, tradeAda: 200 },
      tools({ minswap: dear, sundae }, 'arb over 5%, 200 ADA'),
    );
    const proposal = proposalFrom('draft_automation', result);
    if (proposal?.kind !== 'automation') throw new Error('expected a rule');
    expect(proposal.currentGapPct).toBeGreaterThan(20);
    expect(proposal.netAdaNow).toBeGreaterThan(0);
  });

  it('ignores terms the model made up', async () => {
    const said = 'Arb ADA/tUSD between Minswap and Sundae when the gap is over 1%, 20 ADA a trade.';
    const invented = { minGapPct: 1, tradeAda: 20, slippagePct: 0.1, minProfitAda: 2, cooldownSec: 300 };
    const result = await run('draft_automation', invented, tools(undefined, said));
    expect(proposalFrom('draft_automation', result)).toMatchObject({
      tradeAda: 20,
      slippagePct: 1,
      minProfitAda: 0,
      cooldownSec: 60,
    });
  });

  it('keeps the terms the user did ask for, however they put them', () => {
    const drafted = { tradeAda: 1500, slippagePct: 0.5, minProfitAda: 2, cooldownSec: 300 };
    const said = 'trade 1,500 ADA, slippage half a percent, only if it earns 2, wait 5 minutes between trades';
    expect(statedTerms(drafted, said)).toEqual(drafted);
    expect(statedTerms({ tradeAda: 50 }, 'fifty ADA a go').tradeAda).toBe(50);
    expect(statedTerms({ tradeAda: 100 }, 'gap over 1.5%').tradeAda).toBeUndefined();
  });

  it('refuses to show a rule outside the limits, whatever the model asked for', async () => {
    const asked = tools(undefined, '50,000 ADA a trade with 90% slippage');
    for (const args of [{ minGapPct: 1, tradeAda: 50_000 }, { minGapPct: 0 }, { minGapPct: 1, slippagePct: 90 }]) {
      expect(proposalFrom('draft_automation', await run('draft_automation', args, asked))).toBeNull();
    }
  });

  it('quotes both exchanges and proposes the better one', async () => {
    const result = await run('quote_trade', { side: 'buy', amount: 10 });
    expect(proposalFrom('quote_trade', result)).toEqual({
      kind: 'trade',
      side: 'buy',
      venue: 'sundae',
      pay: { symbol: 'ADA', amount: '10' },
      receive: { symbol: 'tUSD', amount: '5.2735' },
      limitPrice: null,
    });
  });

  it('does not offer the user a trade that the ticket cannot submit', async () => {
    for (const args of [
      { side: 'buy', amount: 4 },
      { side: 'sell', amount: 1 },
      { side: 'buy', amount: 6.0000001 },
      { side: 'sell', amount: 6, limitPrice: 0.0000001 },
    ]) {
      expect(proposalFrom('quote_trade', await run('quote_trade', args))).toBeNull();
    }
    const unavailable = tools({ minswap: null, sundae });
    const result = await run('quote_trade', { side: 'buy', amount: 10, limitPrice: 2 }, unavailable);
    expect(proposalFrom('quote_trade', result)).toBeNull();
    expect(JSON.stringify(result.content)).toContain('Minswap');
  });

  it('sends a limit order to Minswap, the exchange that can hold one', async () => {
    const proposal = proposalFrom(
      'quote_trade',
      await run('quote_trade', { side: 'sell', amount: 5, limitPrice: 2.1 }),
    );
    expect(proposal).toMatchObject({ venue: 'minswap', limitPrice: '2.1', receive: null });
  });

  it('says so when no exchange can fill a trade', async () => {
    const result = await run('quote_trade', { side: 'buy', amount: 10 }, tools({ minswap: null, sundae: null }));
    expect(proposalFrom('quote_trade', result)).toBeNull();
    expect(JSON.stringify(result.content)).toContain('Neither exchange');
  });

  it('never turns another tool into a card', async () => {
    const { details } = await run('draft_automation', { minGapPct: 1 });
    expect(proposalFrom('list_protocols', { details })).toBeNull();
    expect(proposalFrom('draft_automation', { details: { kind: 'transfer', to: 'addr1' } })).toBeNull();
  });

  it('marks Liqwid markets that are being wound down', async () => {
    const result = await run('list_lending_markets', { symbol: 'DJED' });
    expect(JSON.stringify(result.content)).toContain('BEING DELISTED');
  });
});
