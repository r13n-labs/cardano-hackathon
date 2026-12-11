import { addressFromHex } from '@ch/domain/address';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { knownWalletFor } from './wallets.ts';

/** The parts of the CIP-30 API this app reads. Everything a wallet returns is treated as untrusted input. */
interface Cip30Api {
  getNetworkId(): Promise<number>;
  getChangeAddress(): Promise<string>;
  getRewardAddresses(): Promise<string[]>;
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
}

const STORAGE_KEY = 'ch.wallet';
const ICON = /^data:image\/(svg\+xml|png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const WalletContext = createContext<WalletContextValue | null>(null);

/**
 * Connects to a CIP-30 browser wallet (Lace, Eternl, …) for reading its address. This workspace never asks a wallet
 * to sign anything, and it never sees or stores keys or seed phrases.
 */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<DetectedWallet[]>([]);
  const [state, setState] = useState<WalletState>({ status: 'disconnected' });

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
    const wallet = findWallet(walletId);
    if (!wallet) {
      setState({ status: 'error', walletId, message: 'That wallet is no longer available in this browser.' });
      return;
    }
    setState({ status: 'connecting', walletId });
    try {
      const api = await wallet.enable();
      const [networkId, changeHex, rewardHexes] = await Promise.all([
        api.getNetworkId(),
        api.getChangeAddress(),
        api.getRewardAddresses(),
      ]);
      const address = typeof changeHex === 'string' ? addressFromHex(changeHex) : null;
      const firstReward = Array.isArray(rewardHexes) ? rewardHexes[0] : undefined;
      const stakeAddress = typeof firstReward === 'string' ? addressFromHex(firstReward) : null;
      if (!address || (networkId !== 0 && networkId !== 1)) {
        setState({ status: 'error', walletId, message: 'The wallet returned an address this app cannot read.' });
        return;
      }
      localStorage.setItem(STORAGE_KEY, walletId);
      setState({
        status: 'connected',
        walletId,
        name: safeName(wallet.name, walletId),
        icon: safeIcon(wallet.icon),
        networkId,
        address,
        stakeAddress,
      });
    } catch {
      setState({ status: 'error', walletId, message: 'The wallet declined the connection.' });
    }
  }, []);

  const disconnect = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setState({ status: 'disconnected' });
  }, []);

  useEffect(() => {
    // Wallet extensions inject themselves after load, so look again shortly after mounting.
    refreshWallets();
    const timer = setTimeout(refreshWallets, 1_000);
    const remembered = localStorage.getItem(STORAGE_KEY);
    const wallet = remembered ? findWallet(remembered) : undefined;
    if (remembered && wallet) {
      void wallet.isEnabled().then(
        (enabled) => {
          if (enabled) void connect(remembered);
        },
        () => undefined,
      );
    }
    return () => clearTimeout(timer);
  }, [connect, refreshWallets]);

  const value = useMemo(
    () => ({ wallets, state, connect, disconnect, refreshWallets }),
    [wallets, state, connect, disconnect, refreshWallets],
  );
  return <WalletContext value={value}>{children}</WalletContext>;
}

export function useWallet(): WalletContextValue {
  const context = useContext(WalletContext);
  if (!context) throw new Error('useWallet must be used inside WalletProvider.');
  return context;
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

function safeName(name: unknown, fallback: string): string {
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : fallback;
}

/** Only inline image data is shown, so a wallet cannot make the page load a remote URL. */
function safeIcon(icon: unknown): string | null {
  return typeof icon === 'string' && ICON.test(icon) ? icon : null;
}
