import { resolveWalletNetwork } from '@harness/domain/network';
import { Badge } from '@harness/ui/components/badge';
import { Button } from '@harness/ui/components/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@harness/ui/components/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@harness/ui/components/tooltip';
import { LogOutIcon, WalletIcon } from 'lucide-react';
import { useState } from 'react';

import { shortAddress } from '../lib/format.ts';
import { useHealth } from '../lib/queries.ts';
import { useWallet } from '../lib/wallet.tsx';

export function WalletButton() {
  const { wallets, state, connect, disconnect, refreshWallets } = useWallet();
  const network = useHealth().data?.network;
  const [open, setOpen] = useState(false);

  if (state.status === 'connected') {
    const matches = network ? resolveWalletNetwork(state.networkId, network) !== null : true;
    return (
      <div className="flex items-center gap-2">
        {!matches ? (
          <Badge variant="outline" className="border-warning/50 text-warning">
            Wallet on another network
          </Badge>
        ) : null}
        <Badge variant="secondary" className="h-8 gap-2 px-2.5 font-mono text-xs">
          {state.icon ? <img src={state.icon} alt="" className="size-4" /> : <WalletIcon className="size-4" />}
          {shortAddress(state.address)}
        </Badge>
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

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) refreshWallets();
      }}
    >
      <SheetTrigger render={<Button size="sm" />}>
        <WalletIcon />
        {state.status === 'connecting' ? 'Connecting…' : 'Connect wallet'}
      </SheetTrigger>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle>Connect a Cardano wallet</SheetTitle>
          <SheetDescription>
            Read-only: the app reads your address to show balances. It never asks your wallet to sign anything and never
            needs your recovery phrase.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-2 px-4">
          {wallets.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No CIP-30 wallet was found in this browser. Install one such as Lace or Eternl, set it to{' '}
              {network ?? 'the app’s network'}, then reopen this panel.
            </p>
          ) : (
            wallets.map((wallet) => (
              <Button
                key={wallet.id}
                variant="outline"
                className="h-11 justify-start gap-3"
                disabled={state.status === 'connecting'}
                onClick={() => {
                  void connect(wallet.id).then(() => setOpen(false));
                }}
              >
                {wallet.icon ? <img src={wallet.icon} alt="" className="size-5" /> : <WalletIcon className="size-5" />}
                {wallet.name}
              </Button>
            ))
          )}
          {state.status === 'error' ? <p className="text-sm text-destructive">{state.message}</p> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
