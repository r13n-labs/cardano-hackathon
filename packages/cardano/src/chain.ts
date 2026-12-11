import { parseAssetUnit } from '@harness/domain/asset';
import type { CardanoNetwork } from '@harness/domain/network';

export interface ChainTip {
  slot: number;
  blockHeight: number;
  blockTime: string;
}

export interface Holding {
  unit: string;
  policyId: string;
  assetNameHex: string;
  /** Printable asset name, when the on-chain name is text. */
  name: string | null;
  fingerprint: string | null;
  /** Display decimals from the provider's token registry; null when unknown (show the raw quantity). */
  decimals: number | null;
  /** Raw quantity as canonical decimal text. */
  quantity: string;
}

/** A payment address holds its own UTxOs; a stake address covers every address of one wallet account. */
export type HoldingsTarget = { kind: 'address'; value: string } | { kind: 'stake'; value: string };

export interface Holdings {
  network: CardanoNetwork;
  target: HoldingsTarget;
  /** Lovelace held, as canonical decimal text. */
  lovelace: string;
  /** Withdrawable staking rewards, for stake targets; null for a single address. */
  rewardsLovelace: string | null;
  delegatedPool: string | null;
  assets: Holding[];
  tip: ChainTip;
  source: { provider: 'koios' | 'blockfrost'; fetchedAt: string };
}

export interface ChainReader {
  readonly network: CardanoNetwork;
  tip(signal?: AbortSignal): Promise<ChainTip>;
  holdings(target: HoldingsTarget, signal?: AbortSignal): Promise<Holdings>;
}

export class ChainReadError extends Error {
  override name = 'ChainReadError';
  /** True when trying again later can succeed: rate limits, timeouts and provider outages. */
  readonly transient: boolean;
  /** The provider's HTTP status, when it answered at all. */
  readonly status: number | null;

  constructor(message: string, transient: boolean, options?: { cause?: unknown; status?: number }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.transient = transient;
    this.status = options?.status ?? null;
  }
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  fetch?: FetchFn;
  timeoutMs?: number;
  /** Extra attempts after a transient failure. */
  retries?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRIES = 2;
const RETRY_BASE_MS = 400;

/** JSON over HTTP with a deadline and bounded retries for transient failures. The body is returned undecoded. */
export async function requestJson(
  url: string,
  init: RequestInit,
  options: HttpOptions,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  const fetchFn = options.fetch ?? fetch;
  const retries = options.retries ?? DEFAULT_RETRIES;
  for (let attempt = 0; ; attempt += 1) {
    const deadline = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let error: ChainReadError;
    try {
      const response = await fetchFn(url, { ...init, signal: combined });
      if (response.ok) return await response.json();
      const transient = response.status === 429 || response.status >= 500;
      error = new ChainReadError(`Chain provider answered ${response.status}.`, transient, {
        status: response.status,
      });
    } catch (cause) {
      if (signal?.aborted) throw cause;
      error = new ChainReadError('Chain provider did not respond.', true, { cause });
    }
    if (!error.transient || attempt >= retries) throw error;
    await delay(RETRY_BASE_MS * 2 ** attempt, signal);
  }
}

export function holdingFrom(
  unit: string,
  quantity: string,
  extra: Pick<Holding, 'fingerprint' | 'decimals' | 'name'>,
): Holding {
  const asset = parseAssetUnit(unit);
  if (asset === 'lovelace') throw new ChainReadError('Lovelace is not a native asset.', false);
  return { unit, policyId: asset.policyId, assetNameHex: asset.assetNameHex, quantity, ...extra };
}

function delay(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
