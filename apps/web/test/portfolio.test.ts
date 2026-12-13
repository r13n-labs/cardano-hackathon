import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addressFromHex } from '@ch/domain/address';

import { addressProblem } from '../src/lib/portfolio.ts';

test('portfolio accepts a payment or stake address on the selected network', () => {
  for (const prefix of ['60', 'e0']) {
    const address = addressFromHex(prefix + '12'.repeat(28));
    assert.ok(address);
    assert.equal(addressProblem(address, 'preprod'), null);
    assert.match(addressProblem(address, 'mainnet') ?? '', /test network/);
    const typo = address.slice(0, -1) + (address.endsWith('a') ? 'c' : 'a');
    assert.match(addressProblem(typo, 'preprod') ?? '', /checksum/);
  }
});

test('portfolio explains empty, partial, and wrong-network input before lookup', () => {
  assert.ok(addressProblem('', 'preprod'));
  assert.match(addressProblem('addr_test1abc', 'preprod') ?? '', /addr_test1/);
  const address = addressFromHex(`61${'12'.repeat(28)}`);
  assert.ok(address);
  assert.match(addressProblem(address, 'preprod') ?? '', /mainnet/);
  assert.equal(addressProblem(address, 'mainnet'), null);
});
