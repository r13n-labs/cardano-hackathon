import { addressFromHex } from '@ch/domain/address';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { forgetSession } from './keeper.ts';
import { knownWalletFor } from './wallets.ts';

/** The parts of the CIP-30 API this app reads. Everything a wallet returns is treated as untrusted input. */
interface Cip30Api {
  getNetworkId(): Promise<number>;
  getChangeAddress(): Promise<string>;
  getRewardAddresses(): Promise<string[]>;
  signTx(tx: string, partialSign: boolean): Promise<string>;
  signData(address: string, payload: string): Promise<{ signature: string; key: string }>;
}

interface Cip30Wallet {
  name: string;
  icon: string;
  enable(): Promise<Cip30Api>;
  isEnabled(): Promise<boolean>;
}

export interface DetectedWallet {
  id: string;
  name: string;
  icon: string | null;
}

export type WalletState =
  | { status: 'disconnected' }
  | { status: 'connecting'; walletId: string }
  | {
      status: 'connected';
      walletId: string;
      name: string;
      icon: string | null;
      networkId: number;
      address: string;
      stakeAddress: string | null;
    }
  | { status: 'error'; walletId: string; message: string };

interface WalletContextValue {
  wallets: DetectedWallet[];
  state: WalletState;
  connect(walletId: string): Promise<void>;
  disconnect(): void;
  refreshWallets(): void;
  /**
   * Re-reads the connected wallet's network and address without a new approval prompt. Resolves false when the
   * wallet no longer answers (some wallets drop the session when their network changes), meaning reconnect.
   */
  refreshAccount(): Promise<boolean>;
  /**
   * Asks the connected wallet to sign a transaction built for it (CBOR hex). Resolves to the wallet's
   * witness set; rejects with a readable message when the wallet refuses or is gone.
   */
  signTx(tx: string): Promise<string>;
  /** Asks the connected wallet to sign a plain message, which proves who it belongs to and moves nothing. */
  signMessage(message: string): Promise<{ signature: string; key: string }>;
}

const STORAGE_KEY = 'ch.wallet';
const ICON = /^data:image\/(svg\+xml|png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const WalletContext = createContext<WalletContextValue | null>(null);

/**
 * Connects to a CIP-30 browser wallet (Lace, Eternl, …). The app reads its address, and asks it to sign only what the
 * user starts: a trade or its cancellation, and the vault's own transactions. The wallet shows each one for review.
 * It never sees or stores keys or seed phrases.
 */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<DetectedWallet[]>([]);
  const [state, setState] = useState<WalletState>({ status: 'disconnected' });
  const session = useRef<{ api: Cip30Api; address: string; networkId: number } | null>(null);
  // A late reply from a remembered extension must never replace a connection the user chose.
  const attempt = useRef(0);

  // Polled while the connect panel is open, so keep the same array when nothing changed and skip a re-render.
  const refreshWallets = useCallback(
    () =>
      setWallets((current) => {
        const next = detectWallets();
        const same = next.length === current.length && next.every((wallet, index) => wallet.id === current[index]?.id);
        return same ? current : next;
      }),
    [],
  );

  const connect = useCallback(async (walletId: string) => {
    const id = ++attempt.current;
    session.current = null;
    const wallet = findWallet(walletId);
    if (!wallet) {
      setState({ status: 'error', walletId, message: 'That wallet is no longer available in this browser.' });
      return;
    }
    const label = knownWalletFor(walletId)?.name ?? safeName(wallet.name, walletId);
    setState({ status: 'connecting', walletId });
    let api: Cip30Api;
    try {
      api = await withTimeout(wallet.enable(), ENABLE_TIMEOUT_MS);
    } catch (error) {
      if (id !== attempt.current) return;
      console.warn(`${label} did not enable`, error);
      setState({ status: 'error', walletId, message: enableFailure(label, error) });
      return;
    }
    try {
      const account = await withTimeout(readAccount(api), ENABLE_TIMEOUT_MS);
      if (id !== attempt.current) return;
      if (!account) {
        setState({ status: 'error', walletId, message: `${label} returned an address this app cannot read.` });
        return;
      }
      session.current = { api, address: account.address, networkId: account.networkId };
      rememberWallet(walletId);
      setState({ status: 'connected', walletId, name: label, icon: safeIcon(wallet.icon), ...account });
    } catch (error) {
      if (id !== attempt.current) return;
      console.warn(`${label} did not share an address`, error);
      const { info } = walletError(error);
      setState({
        status: 'error',
        walletId,
        message: `${label} connected but did not share an address${info ? `: ${info}` : ''}. Check that it has an unlocked account.`,
      });
    }
  }, []);

  const refreshAccount = useCallback(async () => {
    const previous = session.current;
    if (!previous) return false;
    try {
      const account = await readAccount(previous.api);
      if (!account || session.current !== previous) return false;
      if (previous.address !== account.address || previous.networkId !== account.networkId) {
        forgetSession(previous.address);
        session.current = { api: previous.api, address: account.address, networkId: account.networkId };
      }
      setState((current) =>
        current.status === 'connected' &&
        (current.networkId !== account.networkId ||
          current.address !== account.address ||
          current.stakeAddress !== account.stakeAddress)
          ? { ...current, ...account }
          : current,
      );
      return true;
    } catch (error) {
      if (walletError(error).code === -4 && session.current === previous) {
        forgetSession(previous.address);
        session.current = null;
        rememberWallet(null);
        setState({ status: 'disconnected' });
      }
      return false;
    }
  }, []);

  // Extensions can switch accounts or networks while the app is in the background.
  useEffect(() => {
    const check = () => void refreshAccount();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [refreshAccount]);

  // A wallet prompt can outlive its page. Never hand a late signature to a submitter after a switch or disconnect.
  const withAccount = useCallback(
    async <T,>(sign: (api: Cip30Api) => Promise<T>) => {
      const active = session.current;
      if (!active || state.status !== 'connected') throw new Error('Connect a wallet first.');
      if (active.address !== state.address || active.networkId !== state.networkId) {
        throw new Error('The account changed. Review the request again.');
      }
      const signed = await sign(active.api);
      if (session.current !== active) throw new Error('The wallet changed. Nothing was sent.');
      return signed;
    },
    [state],
  );

  const signTx = useCallback(
    (tx: string) =>
      withAccount(async (api) => {
        try {
          return await api.signTx(tx, true);
        } catch (error) {
          const { code, info } = walletError(error);
          if (code === 2 || code === -3) throw new Error('The wallet declined to sign.');
          throw new Error(info ? `The wallet could not sign: ${info}` : 'The wallet could not sign this transaction.');
        }
      }),
    [withAccount],
  );

  const signMessage = useCallback(
    (message: string) =>
      withAccount(async (api) => {
        const payload = Array.from(new TextEncoder().encode(message), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        try {
          const { signature, key } = await api.signData(await api.getChangeAddress(), payload);
          return { signature, key };
        } catch (error) {
          const { code, info } = walletError(error);
          if (code === 3 || code === 2 || code === -3) throw new Error('The wallet declined to sign in.');
          throw new Error(info ? `The wallet could not sign in: ${info}` : 'The wallet could not sign in.');
        }
      }),
    [withAccount],
  );

  const disconnect = useCallback(() => {
    if (state.status === 'connected') forgetSession(state.address);
    attempt.current++;
    session.current = null;
    rememberWallet(null);
    setState({ status: 'disconnected' });
  }, [state]);

  useEffect(() => {
    let disposed = false;
    const restore = () => {
      refreshWallets();
      const remembered = rememberedWallet();
      const wallet = remembered ? findWallet(remembered) : undefined;
      if (attempt.current || !remembered || !wallet) return false;
      void wallet.isEnabled().then(
        (enabled) => {
          if (enabled && !disposed && !attempt.current) void connect(remembered);
        },
        () => undefined,
      );
      return true;
    };
    // Give a late-injected extension the same chance to reconnect.
    const found = restore();
    const timer = setTimeout(found ? refreshWallets : restore, 1_000);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [connect, refreshWallets]);

  const value = useMemo(
    () => ({ wallets, state, connect, disconnect, refreshWallets, refreshAccount, signTx, signMessage }),
    [wallets, state, connect, disconnect, refreshWallets, refreshAccount, signTx, signMessage],
  );
  return <WalletContext value={value}>{children}</WalletContext>;
}

export function useWallet(): WalletContextValue {
  const context = useContext(WalletContext);
  if (!context) throw new Error('useWallet must be used inside WalletProvider.');
  return context;
}

/** The wallet's network and addresses, or null when it returns something this app cannot read. */
async function readAccount(
  api: Cip30Api,
): Promise<{ networkId: number; address: string; stakeAddress: string | null } | null> {
  const [networkId, changeHex, rewardHexes] = await Promise.all([
    api.getNetworkId(),
    api.getChangeAddress(),
    api.getRewardAddresses(),
  ]);
  const address = typeof changeHex === 'string' ? addressFromHex(changeHex) : null;
  const firstReward = Array.isArray(rewardHexes) ? rewardHexes[0] : undefined;
  const stakeAddress = typeof firstReward === 'string' ? addressFromHex(firstReward) : null;
  if (!address || (networkId !== 0 && networkId !== 1)) return null;
  return { networkId, address, stakeAddress };
}

// Private browsing or disabled site storage must not prevent a manual connection.
function rememberedWallet() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function rememberWallet(id: string | null) {
  try {
    if (id) localStorage.setItem(STORAGE_KEY, id);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // The connection can still be used until this page is closed.
  }
}

function cardanoGlobal(): Record<string, unknown> {
  const value: unknown = Reflect.get(window, 'cardano');
  return typeof value === 'object' && value !== null ? { ...value } : {};
}

function findWallet(id: string): Cip30Wallet | undefined {
  const candidate = cardanoGlobal()[id];
  return isCip30Wallet(candidate) ? candidate : undefined;
}

/** CIP-30 wallets in `window.cardano`; a wallet injected under two names (Typhon) is listed once. */
function detectWallets(): DetectedWallet[] {
  const seen = new Set<string>();
  return Object.entries(cardanoGlobal()).flatMap(([id, candidate]) => {
    if (!isCip30Wallet(candidate)) return [];
    const identity = knownWalletFor(id)?.id ?? id;
    if (seen.has(identity)) return [];
    seen.add(identity);
    return [{ id, name: safeName(candidate.name, id), icon: safeIcon(candidate.icon) }];
  });
}

function isCip30Wallet(value: unknown): value is Cip30Wallet {
  return (
    typeof value === 'object' &&
    value !== null &&
    'enable' in value &&
    typeof value.enable === 'function' &&
    'isEnabled' in value &&
    typeof value.isEnabled === 'function'
  );
}

/** How long to wait for the wallet's approval prompt before telling the user to look for it. */
const ENABLE_TIMEOUT_MS = 120_000;

class WalletTimeout extends Error {}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new WalletTimeout()), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** CIP-30 errors are plain objects `{ code, info }` (code -3 means the user or wallet refused). */
function walletError(error: unknown): { code: number | null; info: string | null } {
  if (typeof error === 'string') return { code: null, info: clip(error) };
  if (typeof error !== 'object' || error === null) return { code: null, info: null };
  const code = 'code' in error && typeof error.code === 'number' ? error.code : null;
  const info =
    'info' in error && typeof error.info === 'string'
      ? clip(error.info)
      : 'message' in error && typeof error.message === 'string'
        ? clip(error.message)
        : null;
  return { code, info };
}

function clip(text: string): string | null {
  return text.trim().slice(0, 160) || null;
}

function enableFailure(label: string, error: unknown): string {
  if (error instanceof WalletTimeout) {
    return `No answer from ${label}. Open ${label}, unlock it and approve this site, then try again.`;
  }
  const { code, info } = walletError(error);
  if (code === -3) {
    return `${label} refused the connection${info ? ` (${info})` : ''}. Approve this site when ${label} asks; if it is listed under ${label}'s authorized dApps as blocked, remove it and try again.`;
  }
  if (code === -4) return `The account changed in ${label} while connecting. Try again.`;
  return info
    ? `${label} could not connect: ${info}${code === null ? '' : ` (code ${code})`}`
    : `${label} did not connect. Open ${label}, unlock it, then try again.`;
}

function safeName(name: unknown, fallback: string): string {
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : fallback;
}

/** Only inline image data is shown, so a wallet cannot make the page load a remote URL. */
function safeIcon(icon: unknown): string | null {
  return typeof icon === 'string' && ICON.test(icon) ? icon : null;
}
