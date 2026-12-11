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
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import {
  ActivityIcon,
  LayoutDashboardIcon,
  MessageSquareIcon,
  PercentIcon,
  SearchIcon,
  WalletIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { useHealth } from '../lib/queries.ts';
import { ChatPanel } from './chat-panel.tsx';
import { WalletButton } from './wallet-button.tsx';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboardIcon },
  { to: '/research', label: 'Research', icon: SearchIcon },
  { to: '/yields', label: 'Yields', icon: PercentIcon },
  { to: '/portfolio', label: 'Portfolio', icon: WalletIcon },
  { to: '/chat', label: 'Assistant', icon: MessageSquareIcon },
] as const;

export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const network = useHealth().data?.network;

  return (
    <div className="flex min-h-svh">
      <aside className="sticky top-0 hidden h-svh w-56 shrink-0 flex-col border-r bg-sidebar px-3 py-4 md:flex">
        <Link to="/" className="mb-6 flex items-center gap-2 px-2 font-semibold tracking-tight">
          <ActivityIcon className="size-5 text-primary" />
          Harness
        </Link>
        <nav className="flex flex-col gap-1" aria-label="Main">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: item.to === '/' }}
              className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              activeProps={{ className: 'bg-sidebar-accent text-sidebar-accent-foreground' }}
            >
              <item.icon className="size-4" />
              {item.label}
            </Link>
          ))}
        </nav>
        <p className="mt-auto px-2 text-xs text-muted-foreground">
          Research data: DefiLlama. Balances: Koios. Read-only workspace.
        </p>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur md:px-6">
          <nav className="flex gap-1 md:hidden" aria-label="Main">
            {NAV.map((item) => (
              <Link key={item.to} to={item.to} aria-label={item.label} className="rounded-md p-2 hover:bg-muted">
                <item.icon className="size-4" />
              </Link>
            ))}
          </nav>
          {network ? (
            <Badge variant="outline" className="font-mono text-xs capitalize">
              {network}
            </Badge>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            {pathname !== '/chat' ? <AssistantSheet /> : null}
            <WalletButton />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function AssistantSheet() {
  return (
    <Sheet>
      <SheetTrigger render={<Button size="sm" variant="outline" />}>
        <MessageSquareIcon />
        Ask
      </SheetTrigger>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Assistant</SheetTitle>
          <SheetDescription>Research answers from live Cardano data. Read-only.</SheetDescription>
        </SheetHeader>
        <ChatPanel className="flex-1 px-4 pb-4" />
      </SheetContent>
    </Sheet>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
