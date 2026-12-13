import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_DRAFT, parseRule, ruleCapacityProblem } from '../src/lib/automation.ts';

test('the rule form accepts explicit zero profit but never treats a blank as zero', () => {
  const valid = parseRule({ ...DEFAULT_DRAFT, text: '   ', minProfitAda: '0' }, 'tUSD', false);
  assert.ok('minProfitAda' in valid);
  assert.equal(valid.minProfitAda, 0);
  assert.match(valid.text, /at least 2%/);
  for (const value of ['', '  ', '0x10', '2e1', '-1', '0.0000001']) {
    const problem = parseRule({ ...DEFAULT_DRAFT, minProfitAda: value }, 'tUSD', false);
    assert.ok('key' in problem && problem.key === 'minProfitAda', value);
  }
});

test('invalid rule values are caught before sign-in or rounding', () => {
  for (const [key, value] of Object.entries({
    tradeAda: '4.999999',
    minGapPct: '0.201',
    cooldownSec: '29',
    slippagePct: '5.01',
    minProfitAda: '101',
  })) {
    const problem = parseRule({ ...DEFAULT_DRAFT, [key]: value }, 'tUSD', false);
    assert.ok('key' in problem && problem.key === key, key);
  }
  const valid = parseRule({ ...DEFAULT_DRAFT, tradeAda: '5', minGapPct: '.20', cooldownSec: '30' }, 'tUSD', false);
  assert.ok('minGapPct' in valid && valid.minGapPct === 0.2);
});

test('daily cap includes both exchanges’ fees and deposits and accepts an exact fit', () => {
  assert.equal(ruleCapacityProblem(5, 13, false), null);
  assert.equal(ruleCapacityProblem(5.000001, 13.000001, false), null);
  assert.ok(ruleCapacityProblem(5.000002, 13.000001, false));
  assert.match(ruleCapacityProblem(5, 12, false) ?? '', /13 ADA/);
  assert.equal(ruleCapacityProblem(2, 10, true), null);
});
