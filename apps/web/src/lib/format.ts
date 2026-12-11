import { ADA_DECIMALS, formatRawAmount, rawFromText } from '@harness/domain/amount';

const compactUsd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 2,
});
const fullUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function formatUsd(value: number | null, compact = true): string {
  if (value === null) return '—';
  return (compact ? compactUsd : fullUsd).format(value);
}

export function formatPct(value: number | null, signed = true): string {
  if (value === null) return '—';
  const text = `${Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(2)}%`;
  return signed && value > 0 ? `+${text}` : text;
}

export function changeTone(value: number | null): string {
  if (value === null || value === 0) return 'text-muted-foreground';
  return value > 0 ? 'text-positive' : 'text-negative';
}

export function formatAge(seconds: number): string {
  if (seconds < 90) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

export function shortAddress(address: string): string {
  return address.length > 20 ? `${address.slice(0, 12)}…${address.slice(-6)}` : address;
}

/** Lovelace (canonical decimal text) as ADA with thousands separators. */
export function formatAda(lovelace: string): string {
  return groupThousands(formatRawAmount(rawFromText(lovelace), ADA_DECIMALS));
}

/** A token quantity in display units, or the raw quantity when the decimals are unknown. */
export function formatQuantity(quantity: string, decimals: number | null): string {
  return groupThousands(decimals === null ? quantity : formatRawAmount(rawFromText(quantity), decimals));
}

function groupThousands(decimal: string): string {
  const [whole = '0', fraction] = decimal.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}
