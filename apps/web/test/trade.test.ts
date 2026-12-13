import assert from 'node:assert/strict';
import { test } from 'node:test';

import { estimate, type PreparedTrade, parseTradeSearch, tradeInputError, upfrontCost } from '../src/lib/trade.ts';

test('trade links overwrite malformed query values before they reach the order form', () => {
  const raw = { amount: [], price: {}, side: false, venue: 'unknown' };
  assert.deepEqual(
    { ...raw, ...parseTradeSearch(raw) },
    {
      amount: undefined,
      price: undefined,
      side: undefined,
      venue: undefined,
    },
  );
  const draft = { amount: '12.5', price: '1.25', side: 'sell', venue: 'minswap' };
  assert.deepEqual(parseTradeSearch(draft), draft);
});

test('trade input uses the same minima and decimal precision as the worker', () => {
  assert.equal(tradeInputError('5', 'buy'), null);
  assert.equal(tradeInputError(' 2.000000 ', 'sell'), null);
  assert.match(tradeInputError('4.999999', 'buy') ?? '', /5 ADA/);
  assert.match(tradeInputError('1.999999', 'sell') ?? '', /2 tUSD/);
  for (const value of ['', '-5', '20.0000001', '1e2', '0xff', 'Infinity', '18446744073710']) {
    assert.ok(tradeInputError(value, 'buy'), value);
  }
  assert.ok(tradeInputError('0'));
  assert.equal(tradeInputError('0.000001'), null);
});

test('fixed-price pools only quote amounts their reserves can cover', () => {
  const pool = { reserveAda: '10', reserveToken: '5', adaPerToken: 2, feePct: 0, fixedPrice: true };
  assert.equal(estimate(pool, 'buy', 10), 5);
  assert.equal(estimate(pool, 'sell', 5), 10);
  assert.equal(estimate(pool, 'buy', 10.1), null);
  assert.equal(estimate(pool, 'sell', 5.1), null);
  assert.equal(estimate({ ...pool, feePct: 0.5, reserveAda: '9.95' }, 'sell', 5.000001), 9.95);
  assert.equal(estimate({ ...pool, fixedPrice: false }, 'buy', 10), 2.5);
});

test('review totals include the fee budget, deposit and network fee in ADA on either side', () => {
  const review: PreparedTrade['review'] = {
    exchangeFeeAda: '2',
    depositAda: '2',
    networkFeeAda: '0.198765',
    venue: 'minswap',
    side: 'buy',
    kind: 'limit',
    pay: { amount: '10.123456', symbol: 'ADA' },
    expected: null,
    minimumReceived: { amount: '5', symbol: 'tUSD' },
    priceImpactPct: 0,
  };
  assert.equal(upfrontCost(review), '14.322221 ADA');
  assert.equal(
    upfrontCost({ ...review, side: 'sell', pay: review.minimumReceived, minimumReceived: review.pay }),
    '5 tUSD + 4.198765 ADA',
  );
});
