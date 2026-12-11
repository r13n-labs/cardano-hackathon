import { describe, expect, it } from 'vitest';

import {
  ADA_DECIMALS,
  AmountError,
  formatRawAmount,
  MAX_QUANTITY,
  parseDecimalAmount,
  rawFromText,
  rawToText,
} from '../src/amount.ts';

describe('parseDecimalAmount', () => {
  it('converts decimals to raw units without rounding', () => {
    expect(parseDecimalAmount('12.5', ADA_DECIMALS)).toBe(12_500_000n);
    expect(parseDecimalAmount('0.000001', ADA_DECIMALS)).toBe(1n);
    expect(parseDecimalAmount(' 7 ', 0)).toBe(7n);
  });

  it('rejects extra precision, signs, exponents and empty input', () => {
    for (const text of ['0.0000001', '-1', '1e6', '', '.5', '1.', 'abc']) {
      expect(() => parseDecimalAmount(text, ADA_DECIMALS)).toThrow(AmountError);
    }
  });

  it('rejects amounts above the ledger maximum', () => {
    expect(parseDecimalAmount(MAX_QUANTITY.toString(), 0)).toBe(MAX_QUANTITY);
    expect(() => parseDecimalAmount((MAX_QUANTITY + 1n).toString(), 0)).toThrow(AmountError);
  });
});

describe('formatRawAmount', () => {
  it('drops trailing zeros and pads small values', () => {
    expect(formatRawAmount(1_500_000n, 6)).toBe('1.5');
    expect(formatRawAmount(1n, 6)).toBe('0.000001');
    expect(formatRawAmount(42n, 0)).toBe('42');
    expect(formatRawAmount(0n, 6)).toBe('0');
  });

  it('round-trips with parseDecimalAmount', () => {
    for (const text of ['0', '1', '0.1', '123456.654321']) {
      expect(formatRawAmount(parseDecimalAmount(text, 6), 6)).toBe(text);
    }
  });
});

describe('raw text', () => {
  it('accepts only canonical integers', () => {
    expect(rawFromText('1000')).toBe(1000n);
    expect(rawToText(1000n)).toBe('1000');
    for (const text of ['01', '-1', '1.0', '', ' 1']) expect(() => rawFromText(text)).toThrow(AmountError);
    expect(() => rawToText(-1n)).toThrow(AmountError);
  });
});
