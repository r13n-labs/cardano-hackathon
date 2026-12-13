import { resolveWalletNetwork } from '@ch/domain/network';
import { Button } from '@ch/ui/components/button';
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from '@ch/ui/components/popover';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@ch/ui/components/sheet';
import { toast } from '@ch/ui/components/sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ch/ui/components/tooltip';
import { cn } from 'cn';
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  LoaderIcon,
  LogOutIcon,
  WalletIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

import { shortAddress } from '../lib/format.ts';
import { useHealth } from '../lib/queries.ts';
import { type DetectedWallet, useWallet } from '../lib/wallet.tsx';
import { KNOWN_WALLETS, knownWalletFor } from '../lib/wallets.ts';

const ROW =
  'flex h-16 w-full items-center gap-3 rounded-xl border bg-card px-3 text-left transition-[transform,background-color,border-color] duration-150 ease-out hover:-translate-y-px hover:border-[#1b1a1733] hover:bg-[#fbfaf6] active:translate-y-0 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 outline-none';

/** The header's wallet control: connect, or the connected wallet with its address. */
export function WalletButton() {
  const { state, disconnect } = useWallet();
  const network = useHealth().data?.network;
  if (state.status !== 'connected') return <ConnectWallet />;
  const mismatch = network && resolveWalletNetwork(state.networkId, network) === null;
  return (
    <div className="flex items-center gap-1 sm:gap-2">
      <NetworkSwitch />
      <CopyAddress key={state.address} address={state.address} icon={state.icon} compact={!!mismatch} />
      <Tooltip>
        <TooltipTrigger
          render={<Button size="icon-sm" variant="ghost" aria-label="Disconnect wallet" onClick={disconnect} />}
        >
          <LogOutIcon />
        </TooltipTrigger>
        <TooltipContent>Disconnect wallet</TooltipContent>
      </Tooltip>
    </div>
  );
}

/**
 * The button to put where a page needs a wallet: connect one, or switch the connected one to the app's network. Shows
 * nothing once the wallet is ready.
 */
export function WalletAction({ className }: { className?: string }) {
  const { state } = useWallet();
  return state.status === 'connected' ? (
    <NetworkSwitch size="lg" className={className} />
  ) : (
    <ConnectWallet size="lg" className={className} />
  );
}

/** What a page shows in place of content that needs a wallet. */
export function ConnectCard({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return (
    <section className="enter flex flex-col gap-5 rounded-2xl bg-card p-6 ring-1 ring-border">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <div className="flex flex-col gap-1.5">
          <h2 className="text-lg font-medium">{title}</h2>
          <p className="max-w-[60ch] text-[13px] leading-relaxed text-muted-foreground">{note}</p>
        </div>
        <WalletAction className="max-sm:w-full" />
      </div>
      {children}
    </section>
  );
}

function ConnectWallet({ size = 'sm', className }: { size?: 'sm' | 'lg'; className?: string | undefined }) {
  const { wallets, state, connect, refreshWallets } = useWallet();
  const network = useHealth().data?.network;
  const [open, setOpen] = useState(false);

  // Extensions inject into `window.cardano` at their own pace, so keep looking while the panel is open: a wallet
  // installed in another tab shows up here without a reload.
  useEffect(() => {
    if (!open) return;
    refreshWallets();
    const timer = window.setInterval(refreshWallets, 1_000);
    return () => window.clearInterval(timer);
  }, [open, refreshWallets]);

  const detected = new Set(wallets.flatMap((wallet) => knownWalletFor(wallet.id)?.id ?? []));
  const installable = KNOWN_WALLETS.filter((wallet) => !detected.has(wallet.id));
  const connectingId = state.status === 'connecting' ? state.walletId : null;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button size={size} className={className} />}>
        <WalletIcon />
        {connectingId ? 'Connecting…' : 'Connect wallet'}
      </SheetTrigger>
      <SheetContent side="right" className="gap-0 overflow-y-auto">
        <SheetHeader className="gap-2 border-b p-5 pr-12">
          <SheetTitle className="text-lg font-medium">Connect a Cardano wallet</SheetTitle>
          <SheetDescription className="leading-relaxed">
            Connecting shares your address so we can show balances and find your vault. Your wallet asks before signing
            a transaction or a sign-in message. Never share your recovery phrase.
          </SheetDescription>
        </SheetHeader>

        <div className="flex min-h-48 flex-1 flex-col gap-6 overflow-y-auto p-5">
          <section className="flex flex-col gap-2" aria-labelledby="wallets-here">
            <h3 id="wallets-here" className="flex items-center justify-between text-xs text-muted-foreground">
              In this browser
              {wallets.length === 0 ? (
                <span className="flex items-center gap-2" role="status">
                  <span className="size-1.5 animate-pulse bg-warning-dot" />
                  Looking for wallets
                </span>
              ) : null}
            </h3>
            {wallets.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-4 text-sm leading-relaxed text-muted-foreground">
                No wallet detected. Install a wallet below or open this page in your wallet’s browser.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {wallets.map((wallet) => (
                  <li key={wallet.id}>
                    <DetectedRow
                      wallet={wallet}
                      busy={connectingId === wallet.id}
                      disabled={connectingId !== null}
                      onConnect={() => void connect(wallet.id)}
                    />
                  </li>
                ))}
              </ul>
            )}
            {connectingId ? (
              <p role="status" className="text-sm">
                Open your wallet and approve the connection.
              </p>
            ) : null}
            {state.status === 'error' ? (
              <p role="alert" className="text-sm text-destructive">
                {state.message}
              </p>
            ) : null}
          </section>

          {installable.length > 0 ? (
            <section className="flex flex-col gap-2" aria-labelledby="wallets-get">
              <h3 id="wallets-get" className="text-xs text-muted-foreground">
                {wallets.length > 0 ? 'Other Cardano wallets' : 'Get a wallet'}
              </h3>
              <ul className="flex flex-col gap-2">
                {installable.map((wallet) => (
                  <li key={wallet.id}>
                    <a href={wallet.url} target="_blank" rel="noopener noreferrer" className={`group/install ${ROW}`}>
                      <WalletLogo src={wallet.logo} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-sm font-medium">{wallet.name}</span>
                        <span className="truncate text-xs text-muted-foreground">{wallet.domain}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[13px] text-muted-foreground transition-colors group-hover/install:text-link">
                        Install
                        <ArrowUpRightIcon className="size-4" />
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <footer className="border-t p-5 text-xs leading-relaxed text-muted-foreground">
          {network ? (
            <>
              Choose <span className="font-medium text-foreground capitalize">{network}</span> in your wallet before
              connecting.
              {network === 'preprod' ? ' Use test ADA for trades and vault deposits.' : null}
            </>
          ) : (
            'Check that your wallet matches the app network before connecting.'
          )}
        </footer>
      </SheetContent>
    </Sheet>
  );
}

/** Where each wallet keeps its network setting; wallets not listed get generic steps. */
const SWITCH_STEPS: Record<string, (network: string) => readonly string[]> = {
  lace: (network) => ['Open Lace', 'Go to Settings, then Network', `Choose ${network}`],
};

/**
 * Shown while the wallet and the app are on different networks. CIP-30 gives websites no way to change a wallet's
 * network, so this explains where to switch it and watches for the change: it re-reads the wallet every few
 * seconds, and the header updates on its own once the networks match.
 */
function NetworkSwitch({ size = 'sm', className }: { size?: 'sm' | 'lg'; className?: string | undefined }) {
  const { state } = useWallet();
  const appNetwork = useHealth().data?.network;
  if (state.status !== 'connected' || !appNetwork) return null;
  if (resolveWalletNetwork(state.networkId, appNetwork) !== null) return null;
  return (
    <SwitchSteps
      walletId={state.walletId}
      walletName={state.name}
      walletNetworkId={state.networkId}
      appNetwork={appNetwork}
      size={size}
      className={className}
    />
  );
}

function SwitchSteps({
  walletId,
  walletName,
  walletNetworkId,
  appNetwork,
  size,
  className,
}: {
  walletId: string;
  walletName: string;
  walletNetworkId: number;
  appNetwork: string;
  size: 'sm' | 'lg';
  className: string | undefined;
}) {
  const { refreshAccount, connect } = useWallet();
  const [lost, setLost] = useState(false);
  const [checking, setChecking] = useState(false);
  const target = appNetwork.charAt(0).toUpperCase() + appNetwork.slice(1);
  const steps = SWITCH_STEPS[knownWalletFor(walletId)?.id ?? '']?.(target) ?? [
    `Open ${walletName}`,
    'Find its network setting',
    `Choose ${target}`,
  ];

  useEffect(() => {
    const timer = window.setInterval(() => {
      void refreshAccount().then((answered) => setLost(!answered));
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [refreshAccount]);

  async function checkNow() {
    setChecking(true);
    setLost(!(await refreshAccount()));
    setChecking(false);
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size={size}
            variant="outline"
            className={cn('border-warning/40 text-warning hover:border-warning/60 aria-expanded:bg-accent', className)}
          />
        }
      >
        <span className="size-1.5 shrink-0 animate-pulse bg-warning-dot" />
        {size === 'sm' ? <span className="sm:hidden">Switch</span> : null}
        <span className={size === 'sm' ? 'hidden sm:inline' : ''}>Switch to {target}</span>
      </PopoverTrigger>
      <PopoverContent align="end">
        <PopoverTitle>
          Switch {walletName} to {target}
        </PopoverTitle>
        <PopoverDescription>
          {walletName} is on {walletNetworkId === 1 ? 'Mainnet' : 'a test network'}. Wallets don't let websites change
          their network. This page will update when you switch.
        </PopoverDescription>
        <ol className="flex flex-col gap-2">
          {steps.map((step, index) => (
            <li key={step} className="flex items-center gap-3 text-[13px]">
              <span className="grid size-6 shrink-0 place-items-center rounded-md bg-secondary text-xs tabular-nums">
                {index + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
        <div className="flex items-center justify-between gap-3 border-t pt-3">
          <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
            <span className={cn('size-1.5 shrink-0', lost ? 'bg-negative' : 'animate-pulse bg-warning-dot')} />
            {lost ? `${walletName} stopped answering` : 'Watching for the switch'}
          </span>
          {lost ? (
            <Button size="sm" onClick={() => void connect(walletId)}>
              Reconnect
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={checking} onClick={() => void checkNow()}>
              Check now
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const COPY_LABELS = { idle: 'Copy address', copied: 'Copied', failed: 'Your browser blocked copying' } as const;

/** The connected wallet's address. The whole chip copies the full address, since only its ends are shown. */
function CopyAddress({ address, icon, compact }: { address: string; icon: string | null; compact: boolean }) {
  const [result, setResult] = useState<keyof typeof COPY_LABELS>('idle');
  const label = COPY_LABELS[result];

  useEffect(() => {
    if (result === 'idle') return;
    const timer = window.setTimeout(() => setResult('idle'), 2_000);
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setResult('copied');
    } catch {
      setResult('failed');
      toast.error('Your browser blocked copying.');
    }
  }

  return (
    <button
      type="button"
      onClick={() => void copy()}
      title={label}
      aria-label={`Copy address ${shortAddress(address)}`}
      className="group/copy inline-flex h-8 items-center gap-2 rounded-lg border bg-card px-2.5 text-xs whitespace-nowrap outline-none transition-colors duration-150 hover:border-[#1b1a1740] hover:bg-[#fbfaf6] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25"
    >
      {icon ? <img src={icon} alt="" className="size-4" /> : <WalletIcon className="size-4" />}
      {!compact ? (
        <span className="hidden min-[360px]:inline min-[440px]:hidden">
          {address.slice(0, 5)}…{address.slice(-5)}
        </span>
      ) : null}
      <span className={compact ? 'hidden sm:inline' : 'hidden min-[440px]:inline'}>{shortAddress(address)}</span>
      {result === 'copied' ? (
        <CheckIcon className="size-3.5 text-positive" strokeWidth={3} />
      ) : (
        <CopyIcon className="size-3.5 text-muted-foreground transition-colors group-hover/copy:text-foreground" />
      )}
      <span className="sr-only" role="status">
        {result === 'idle' ? '' : label}
      </span>
    </button>
  );
}

function DetectedRow({
  wallet,
  busy,
  disabled,
  onConnect,
}: {
  wallet: DetectedWallet;
  busy: boolean;
  disabled: boolean;
  onConnect(): void;
}) {
  const known = knownWalletFor(wallet.id);
  return (
    <button
      type="button"
      onClick={onConnect}
      disabled={disabled}
      className={`group/connect ${ROW} disabled:pointer-events-none disabled:opacity-60`}
    >
      <WalletLogo src={wallet.icon ?? known?.logo ?? null} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{known?.name ?? wallet.name}</span>
        <span className="text-xs text-muted-foreground">Installed</span>
      </span>
      {busy ? (
        <LoaderIcon className="size-4 animate-spin text-muted-foreground" aria-label="Connecting" />
      ) : (
        <span className="inline-flex items-center gap-1 text-[13px] text-link">
          Connect
          <ArrowRightIcon className="size-4 transition-transform duration-150 group-hover/connect:translate-x-0.5" />
        </span>
      )}
    </button>
  );
}

function WalletLogo({ src }: { src: string | null }) {
  return src ? (
    <img src={src} alt="" width={36} height={36} className="size-9 shrink-0 rounded-[10px] object-contain" />
  ) : (
    <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-secondary">
      <WalletIcon className="size-4 text-muted-foreground" />
    </span>
  );
}
