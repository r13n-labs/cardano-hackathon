import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

// The agent vault's API: every user's vault, its automations and activity, the live market, and unsigned transactions
// for the browser wallet to sign. It runs inside this app's own Worker. `just frontend` sets VITE_KEEPER_URL to use a
// keeper on this machine instead, which has no sign-in because nobody else can reach it.

const LOCAL_KEEPER: string | undefined = import.meta.env.VITE_KEEPER_URL;
const KEEPER_URL = LOCAL_KEEPER || '/api/keeper';

/** Whether the app talks to a keeper someone started by hand, so a page can say how to start it. */
export const localKeeper = Boolean(LOCAL_KEEPER);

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
  spentThisPeriodAda: number;
  dailyLimitAda: number;
  agentKeyHash: string;
}

/** How far a wallet without a vault has come in creating one. A local keeper does not say. */
export type Creating = 'members-confirming' | 'vault' | 'vault-confirming';

export interface VaultStatus {
  vault: VaultInfo | null;
  creating?: Creating | null;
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

async function call<T>(path: string, init?: RequestInit, token?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${KEEPER_URL}${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
  } catch (cause) {
    if (init?.signal?.aborted) throw cause;
    throw new KeeperError(
      localKeeper ? 'The keeper is not running. Start it with `just frontend`.' : 'The vault service did not answer.',
      0,
    );
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new KeeperError(errorMessage(body) ?? `The vault service answered ${response.status}.`, response.status);
  }
  return body as T;
}

/** The Worker wraps an error as `{ error: { message } }`; a local keeper sends `{ error: "…" }`. */
function errorMessage(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('error' in body)) return null;
  const { error } = body;
  if (typeof error === 'string') return error;
  return typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : null;
}

const post = <T>(path: string, body: unknown, token?: string) =>
  call<T>(path, { method: 'POST', body: JSON.stringify(body) }, token);

const vaultPath = (owner: string) => `/vaults/${encodeURIComponent(owner)}`;

export function useKeeperHealth() {
  return useQuery({
    queryKey: ['keeper', 'health'],
    queryFn: ({ signal }) => call<KeeperHealth>('/health', { signal }),
    retry: false,
    refetchInterval: (query) => (localKeeper && query.state.status === 'error' ? 5_000 : 60_000),
  });
}

export function useMarket() {
  return useQuery({
    queryKey: ['keeper', 'market'],
    queryFn: ({ signal }) => call<Market | null>('/market', { signal }),
    refetchInterval: 15_000,
    retry: false,
  });
}

export function useVault(owner: string | null) {
  return useQuery({
    queryKey: ['keeper', 'vault', owner],
    queryFn: ({ signal }) => call<VaultStatus>(vaultPath(owner ?? ''), { signal }),
    enabled: owner !== null,
    refetchInterval: 15_000,
    retry: false,
  });
}

export function useRules(owner: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['keeper', 'rules', owner],
    queryFn: ({ signal }) => call<ArbRule[]>(`${vaultPath(owner ?? '')}/rules`, { signal }),
    enabled: owner !== null && enabled,
    refetchInterval: 15_000,
    retry: false,
  });
}

export function useActivity(owner: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['keeper', 'activity', owner],
    queryFn: ({ signal }) => call<Activity[]>(`${vaultPath(owner ?? '')}/activity?limit=60`, { signal }),
    enabled: owner !== null && enabled,
    refetchInterval: 15_000,
    retry: false,
  });
}

/** Signs a message with the connected wallet: `signMessage` from `useWallet`. */
type SignMessage = (message: string) => Promise<{ signature: string; key: string }>;

const sessionKey = (owner: string) => `ch.session.${owner}`;

export function forgetSession(owner: string) {
  try {
    sessionStorage.removeItem(sessionKey(owner));
  } catch {
    // Storage may be disabled.
  }
}

/** The owner's session token for this tab, if they have signed in and it has not expired. */
function readSession(owner: string): string | null {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(sessionKey(owner)) ?? 'null');
    if (typeof saved !== 'object' || saved === null || !('token' in saved) || !('expiresAt' in saved)) return null;
    return Date.parse(String(saved.expiresAt)) > Date.now() ? String(saved.token) : null;
  } catch {
    return null;
  }
}

async function signIn(owner: string, signMessage: SignMessage): Promise<string> {
  const { message } = await post<{ message: string }>(`${vaultPath(owner)}/challenge`, {});
  const signed = await signMessage(message);
  const session = await post<{ token: string; expiresAt: string }>(`${vaultPath(owner)}/sign-in`, {
    message,
    ...signed,
  });
  try {
    sessionStorage.setItem(sessionKey(owner), JSON.stringify(session));
  } catch {
    // Sign in again next time if the browser cannot remember the session.
  }
  return session.token;
}

/** Runs a change as the vault's owner. The wallet signs a message the first time, and again once that expires. */
async function asOwner<T>(owner: string, signMessage: SignMessage, run: (token?: string) => Promise<T>): Promise<T> {
  if (localKeeper) return run();
  const saved = readSession(owner);
  if (saved) {
    try {
      return await run(saved);
    } catch (error) {
      if (!(error instanceof KeeperError) || error.status !== 401) throw error;
      forgetSession(owner);
    }
  }
  return run(await signIn(owner, signMessage));
}

export function useRuleMutations(owner: string | null, signMessage: SignMessage) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['keeper', 'rules', owner] });
  const path = `${vaultPath(owner ?? '')}/rules`;
  const change = <T>(run: (token?: string) => Promise<T>) => asOwner(owner ?? '', signMessage, run);
  return {
    create: useMutation({
      mutationFn: (rule: NewRule) => change((token) => post<ArbRule>(path, rule, token)),
      onSuccess: refresh,
    }),
    toggle: useMutation({
      mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
        change((token) =>
          call<unknown>(`${path}/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }, token),
        ),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => change((token) => call<unknown>(`${path}/${id}`, { method: 'DELETE' }, token)),
      onSuccess: refresh,
    }),
  };
}

export const keeperTx = {
  createVault: (owner: string, dailyLimitAda: number) => post<UnsignedTx>('/tx/vault/create', { owner, dailyLimitAda }),
  deposit: (owner: string, amount: { ada: number } | { token: number }) =>
    post<UnsignedTx>('/tx/vault/deposit', { owner, ...amount }),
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
