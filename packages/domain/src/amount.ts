export const ADA_DECIMALS = 6;

/** Ledger quantities are unsigned 64-bit integers. */
export const MAX_QUANTITY = 2n ** 64n - 1n;

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;
const INTEGER = /^(0|[1-9]\d*)$/;

export class AmountError extends Error {
  override name = 'AmountError';
}

/** Parses a user-facing decimal such as `12.5` into raw units. Never rounds: extra precision is an error. */
export function parseDecimalAmount(text: string, decimals: number): bigint {
  const match = DECIMAL.exec(text.trim());
  if (!match?.[1]) throw new AmountError(`Not a decimal amount: ${text}`);
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) throw new AmountError(`More than ${decimals} decimal places: ${text}`);
  const raw = BigInt(match[1] + fraction.padEnd(decimals, '0'));
  if (raw > MAX_QUANTITY) throw new AmountError(`Amount exceeds the ledger maximum: ${text}`);
  return raw;
}

/** Formats raw units as a plain decimal without trailing zeros, e.g. `1500000n, 6` -> `1.5`. */
export function formatRawAmount(raw: bigint, decimals: number): string {
  const negative = raw < 0n;
  const digits = (negative ? -raw : raw).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** Reads a raw amount stored as canonical decimal text (D1 cannot bind bigint). */
export function rawFromText(text: string): bigint {
  if (!INTEGER.test(text)) throw new AmountError(`Not a canonical raw amount: ${text}`);
  return BigInt(text);
}

export function rawToText(raw: bigint): string {
  if (raw < 0n) throw new AmountError('Raw amounts are never negative.');
  return raw.toString();
}
