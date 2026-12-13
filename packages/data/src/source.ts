/** Where a dataset came from and how current it is. Shown next to every figure derived from it. */
export interface SourceRef {
  provider: 'defillama' | 'geckoterminal' | 'liqwid';
  dataset: 'protocols' | 'chain_tvl' | 'yields' | 'ada_candles' | 'lending';
  url: string;
  /** When we fetched it. */
  fetchedAt: string;
  /** The newest point in time the provider's data describes, when it says; otherwise null. */
  asOf: string | null;
}

/** Parsed rows with the source they came from. Rows that failed validation are counted, never guessed. */
export interface Snapshot<Row> {
  source: SourceRef;
  rows: Row[];
  dropped: number;
}

/** Only absolute http(s) URLs survive; anything else from a provider becomes null. */
export function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** A finite number, or null. Providers use null, NaN, strings and missing fields interchangeably for "unknown". */
export function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
