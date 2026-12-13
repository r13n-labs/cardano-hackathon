import type { Holdings } from '@ch/cardano/chain';
import type { ChainTvlPoint, ProtocolRow, YieldRow } from '@ch/data/defillama';
import type { LendingRow } from '@ch/data/liqwid';
import type { SourceRef } from '@ch/data/source';
import type { CardanoNetwork } from '@ch/domain/network';

export interface Freshness {
  origin: 'live' | 'bundled';
  fetchedAt: string;
  ageSeconds: number;
  stale: boolean;
}

export interface Health {
  ok: boolean;
  service: string;
  network: CardanoNetwork;
  database: string;
}

interface CategorySummary {
  category: string;
  protocolCount: number;
  cardanoTvlUsd: number;
}

export interface Overview {
  tvl: { usd: number | null; change1dPct: number | null; change7dPct: number | null; asOf: string | null };
  protocolCount: number;
  categories: CategorySummary[];
  topProtocols: ProtocolRow[];
  sources: { chainTvl: SourceRef; protocols: SourceRef };
  freshness: { chainTvl: Freshness; protocols: Freshness };
}

export interface ProtocolsResponse {
  rows: ProtocolRow[];
  categories: CategorySummary[];
  source: SourceRef;
  freshness: Freshness;
}

export interface ProtocolResponse {
  protocol: ProtocolRow;
  source: SourceRef;
  freshness: Freshness;
}

export interface ChainTvlResponse {
  points: ChainTvlPoint[];
  source: SourceRef;
  freshness: Freshness;
}

export interface YieldsResponse {
  rows: YieldRow[];
  projects: string[];
  source: SourceRef;
  freshness: Freshness;
}

export interface LendingResponse {
  rows: LendingRow[];
  source: SourceRef;
  freshness: Freshness;
}

export interface PortfolioResponse {
  holdings: Holdings;
}

export class ApiError extends Error {
  override name = 'ApiError';
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: string, message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>(path, { method: 'GET', ...(signal ? { signal } : {}) });
}

export function postJson<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
  });
}

/**
 * Calls this app's own API. Its handlers validate everything they return, so the browser relies on that contract
 * here, in one place, rather than re-validating every response.
 */
async function request<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    throw new ApiError('network', 'Could not reach the server. Check your connection.', 0);
  }
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw errorFrom(body, response.status);
  return body as T;
}

function errorFrom(body: unknown, status: number): ApiError {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const { error } = body;
    if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
      const retry = 'retryAfterSeconds' in error && typeof error.retryAfterSeconds === 'number';
      return new ApiError(
        String(error.code),
        String(error.message),
        status,
        retry ? Number(error.retryAfterSeconds) : undefined,
      );
    }
  }
  return new ApiError('unknown', 'The server returned an unexpected response.', status);
}
