import { resolveWalletNetwork } from '@ch/domain/network';
import { Badge } from '@ch/ui/components/badge';
import { Button } from '@ch/ui/components/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@ch/ui/components/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@ch/ui/components/tooltip';
import { ArrowRightIcon, ArrowUpRightIcon, LoaderIcon, LogOutIcon, WalletIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { shortAddress } from '../lib/format.ts';
import { useHealth } from '../lib/queries.ts';
import { type DetectedWallet, useWallet } from '../lib/wallet.tsx';
import { KNOWN_WALLETS, knownWalletFor } from '../lib/wallets.ts';

const ROW =
  'flex h-16 w-full items-center gap-3 rounded-xl border bg-card px-3 text-left transition-[transform,background-color,border-color] duration-150 ease-out hover:-translate-y-px hover:border-[#1b1a1733] hover:bg-[#fbfaf6] active:translate-y-0 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 outline-none';

export function WalletButton() {
  const { wallets, state, connect, disconnect, refreshWallets } = useWallet();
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

  if (state.status === 'connected') {
    const matches = network ? resolveWalletNetwork(state.networkId, network) !== null : true;
    return (
      <div className="flex items-center gap-2">
        {!matches ? (
          <Badge variant="outline" className="border-warning/40 text-warning">
            Wallet on another network
          </Badge>
        ) : null}
        <span className="inline-flex h-8 items-center gap-2 rounded-lg border bg-card px-2.5 text-xs">
          {state.icon ? <img src={state.icon} alt="" className="size-4" /> : <WalletIcon className="size-4" />}
          {shortAddress(state.address)}
        </span>
        <Tooltip>
          <TooltipTrigger
            render={<Button size="icon-sm" variant="ghost" aria-label="Disconnect" onClick={disconnect} />}
          >
            <LogOutIcon />
          </TooltipTrigger>
          <TooltipContent>Disconnect</TooltipContent>
        </Tooltip>
      </div>
    );
  }

  const detected = new Set(wallets.flatMap((wallet) => knownWalletFor(wallet.id)?.id ?? []));
  const installable = KNOWN_WALLETS.filter((wallet) => !detected.has(wallet.id));
  const connectingId = state.status === 'connecting' ? state.walletId : null;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button size="sm" />}>
        <WalletIcon />
        {connectingId ? 'Connecting…' : 'Connect wallet'}
      </SheetTrigger>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="gap-2 border-b p-5 pr-12">
          <SheetTitle className="text-lg font-medium">Connect a Cardano wallet</SheetTitle>
          <SheetDescription className="leading-relaxed">
            The app reads your address to show balances. It never asks your wallet to sign anything and never needs your
            recovery phrase.
          </SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5">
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
                No Cardano wallet found in this browser yet. Install one below; it appears here as soon as it loads.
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

        <footer className="flex items-start gap-3 border-t p-5 text-xs leading-relaxed text-muted-foreground">
          <span className="mt-1.5 size-1.5 shrink-0 bg-positive" />
          <span>
            This app runs on <span className="text-foreground capitalize">{network ?? 'preprod'}</span>. Switch your
            wallet to the same network before you connect.
          </span>
        </footer>
      </SheetContent>
    </Sheet>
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
