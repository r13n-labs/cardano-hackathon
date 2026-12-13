import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

// The protocol API (off-chain/src/keeper/server.ts): every user's agent vault, its automations and activity, the
// live market, and unsigned transactions for the browser wallet to sign. In development it runs beside the app on
// localhost:8790 (`just frontend`). A production build uses it only when VITE_KEEPER_URL names a hosted one, so a
// public site never sends its visitors' browsers to their own localhost.

const KEEPER_URL: string | undefined =
  import.meta.env.VITE_KEEPER_URL || (import.meta.env.DEV ? 'http://localhost:8790' : undefined);

/** False on a deployment without a protocol API: the vault and automations cannot be reached there. */
export const keeperConfigured = KEEPER_URL !== undefined;

export type Venue = 'minswap' | 'sundae';

export interface KeeperHealth {
  ok: boolean;
  prices: 'live' | 'fake';
  agentKeyHash: string;
  tokenUnit: string;
}

export interface Market {
  at: number;
  /** ADA per token at each venue. */
  prices: Record<Venue, number>;
  /** Sundae's price against Minswap's, in basis points. */
  gapBps: number;
}

export interface VaultInfo {
  address: string;
  ada: number;
  token: number;
  tokenUnit: string;
  assets: { unit: string; quantity: string }[];
  spentThisPeriodAda: number;
  dailyLimitAda: number;
  agentKeyHash: string;
}

export interface VaultStatus {
  vault: VaultInfo | null;
  inbox?: { address: string; waiting: number };
}

export interface ArbRule {
  id: string;
  text: string;
  enabled: boolean;
  minGapBps: number;
  tradeLovelace: number;
  slippageBps: number;
  minProfitLovelace: number;
  cooldownMs: number;
  lastFiredAt?: number;
}

export interface NewRule {
  text: string;
  minGapPct: number;
  tradeAda: number;
  slippagePct: number;
  minProfitAda: number;
  cooldownSec: number;
}

export interface Activity {
  at: number;
  kind: 'check' | 'trade' | 'sweep' | 'error';
  message: string;
  ruleId?: string;
  gapBps?: number;
  txHash?: string;
}

export interface UnsignedTx {
  tx: string;
  txHash: string;
  step?: 'members' | 'vault';
}

export class KeeperError extends Error {
  override name = 'KeeperError';
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }

  /** 409: not yet, retry once a confirmation lands. */
  get notReady(): boolean {
    return this.status === 409;
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  if (KEEPER_URL === undefined) throw new KeeperError('The vault service is not online here yet.', 0);
  let response: Response;
  try {
    response = await fetch(`${KEEPER_URL}${path}`, {
      ...init,
      ...(init?.body ? { headers: { 'content-type': 'application/json' } } : {}),
    });
  } catch (cause) {
    if (init?.signal?.aborted) throw cause;
    throw new KeeperError('The protocol API is not running. Start it with `just frontend`.', 0);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `The protocol API answered ${response.status}.`;
    throw new KeeperError(message, response.status);
  }
  return body as T;
}

const post = <T>(path: string, body: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

const vaultPath = (owner: string) => `/vaults/${encodeURIComponent(owner)}`;

export function useKeeperHealth() {
  return useQuery({
    queryKey: ['keeper', 'health'],
    queryFn: ({ signal }) => call<KeeperHealth>('/health', { signal }),
    enabled: keeperConfigured,
    retry: false,
    refetchInterval: (query) => (query.state.status === 'error' ? 5_000 : 60_000),
  });
}

export function useMarket() {
  return useQuery({
    queryKey: ['keeper', 'market'],
    queryFn: ({ signal }) => call<Market | null>('/market', { signal }),
    enabled: keeperConfigured,
    refetchInterval: 5_000,
    retry: false,
  });
}

export function useVault(owner: string | null) {
  return useQuery({
    queryKey: ['keeper', 'vault', owner],
    queryFn: ({ signal }) => call<VaultStatus>(vaultPath(owner ?? ''), { signal }),
    enabled: owner !== null,
    refetchInterval: 10_000,
    retry: false,
  });
}

export function useRules(owner: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['keeper', 'rules', owner],
    queryFn: ({ signal }) => call<ArbRule[]>(`${vaultPath(owner ?? '')}/rules`, { signal }),
    enabled: owner !== null && enabled,
    retry: false,
  });
}

export function useActivity(owner: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['keeper', 'activity', owner],
    queryFn: ({ signal }) => call<Activity[]>(`${vaultPath(owner ?? '')}/activity?limit=60`, { signal }),
    enabled: owner !== null && enabled,
    refetchInterval: 5_000,
    retry: false,
  });
}

export function useRuleMutations(owner: string | null) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['keeper', 'rules', owner] });
  const path = `${vaultPath(owner ?? '')}/rules`;
  return {
    create: useMutation({ mutationFn: (rule: NewRule) => post<ArbRule>(path, rule), onSuccess: refresh }),
    toggle: useMutation({
      mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
        call<ArbRule>(`${path}/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => call<unknown>(`${path}/${id}`, { method: 'DELETE' }),
      onSuccess: refresh,
    }),
  };
}

export const keeperTx = {
  createVault: (owner: string, dailyLimitAda: number) => post<UnsignedTx>('/tx/vault/create', { owner, dailyLimitAda }),
  deposit: (owner: string, ada: number) => post<UnsignedTx>('/tx/vault/deposit', { owner, ada }),
  close: (owner: string) => post<UnsignedTx>('/tx/vault/close', { owner }),
  submit: (tx: string, witnessSet: string) => post<{ txHash: string }>('/tx/submit', { tx, witnessSet }),
};

/** Moves a fake pool's price (fake prices only), so a demo can open an arbitrage gap on cue. */
export function pushPrice(venue: Venue, pct: number) {
  return post<{ pushed: Venue; pct: number }>('/demo/push', { venue, pct });
}

/** The readable part of an asset unit (policy id + hex name), e.g. "tUSD". */
export function tokenName(unit: string): string {
  const hex = unit.slice(56);
  const text =
    hex
      .match(/../g)
      ?.map((byte) => String.fromCharCode(Number.parseInt(byte, 16)))
      .join('') ?? '';
  return /^[\x20-\x7e]+$/.test(text) ? text : `${unit.slice(0, 8)}…`;
}

export function explorerTx(txHash: string): string {
  return `https://preprod.cardanoscan.io/transaction/${txHash}`;
}

export function explorerAddress(address: string): string {
  return `https://preprod.cardanoscan.io/address/${address}`;
}
