import { Button } from '@ch/ui/components/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@ch/ui/components/sheet';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import {
  ArrowLeftRightIcon,
  LayoutGridIcon,
  LockIcon,
  MessageSquareIcon,
  PercentIcon,
  SearchIcon,
  WalletIcon,
  ZapIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { useHealth } from '../lib/queries.ts';
import { ChatPanel } from './chat-panel.tsx';
import { WalletButton } from './wallet-button.tsx';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutGridIcon },
  { to: '/trade', label: 'Trade', icon: ArrowLeftRightIcon },
  { to: '/research', label: 'Research', icon: SearchIcon },
  { to: '/yields', label: 'Yields', icon: PercentIcon },
  { to: '/portfolio', label: 'Portfolio', icon: WalletIcon },
  { to: '/vault', label: 'Vault', icon: LockIcon },
  { to: '/automations', label: 'Automations', icon: ZapIcon },
  { to: '/chat', label: 'Assistant', icon: MessageSquareIcon },
] as const;

function sectionFor(pathname: string) {
  return NAV.find((item) => (item.to === '/' ? pathname === '/' : pathname.startsWith(item.to))) ?? NAV[0];
}

export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const network = useHealth().data?.network;
  const main = useRef<HTMLElement>(null);
  const section = sectionFor(pathname);

  // The paper panel scrolls on its own on wide screens, so a new page starts at its top.
  useEffect(() => {
    if (pathname) main.current?.scrollTo({ top: 0 });
  }, [pathname]);

  return (
    <div className="flex min-h-svh gap-2 bg-frame p-2 md:h-svh md:min-h-0">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground focus:not-sr-only focus:fixed focus:top-4 focus:left-4"
      >
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 flex-col rounded-2xl bg-sidebar px-3 pt-6 pb-3 text-sidebar-foreground md:flex">
        <Link to="/" className="mb-10 flex items-center gap-3 px-3" aria-label="Cardano Hackathon, overview">
          <Mark className="size-7 shrink-0 text-sidebar-primary" />
          <span className="font-pixel text-[26px] leading-[0.9] tracking-[0.02em]">
            CARDANO
            <br />
            HACKATHON
          </span>
        </Link>
        <nav className="flex flex-col gap-1" aria-label="Main">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: item.to === '/' }}
              className="group/nav flex h-11 items-center gap-3 rounded-xl px-3 text-[15px] text-sidebar-foreground/85 transition-colors duration-150 hover:bg-white/5 hover:text-sidebar-foreground data-[status=active]:bg-sidebar-accent data-[status=active]:text-sidebar-accent-foreground"
            >
              <item.icon className="size-[18px] text-sidebar-muted transition-colors group-hover/nav:text-sidebar-foreground group-data-[status=active]/nav:text-sidebar-accent-foreground" />
              {item.label}
            </Link>
          ))}
        </nav>
        <dl className="mt-auto flex flex-col gap-2.5 rounded-xl border border-sidebar-border p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-sidebar-muted">Network</dt>
            <dd className="flex items-center gap-2 capitalize">
              <span className="size-1.5 bg-[#4cc38a]" />
              {network ?? '—'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-sidebar-muted">Mode</dt>
            <dd>Vault-bound agent</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-sidebar-muted">Data</dt>
            <dd>DefiLlama, Koios</dd>
          </div>
        </dl>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col rounded-2xl bg-background md:overflow-hidden">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b px-4 md:px-8">
          <Link to="/" className="md:hidden" aria-label="Cardano Hackathon, overview">
            <Mark className="size-6 text-primary" />
          </Link>
          <div className="flex min-w-0 items-center gap-2.5 text-[15px]">
            <section.icon className="hidden size-[18px] text-link md:block" />
            <span className="hidden truncate sm:inline">{section.label}</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {pathname !== '/chat' ? <AssistantSheet /> : null}
            <WalletButton />
          </div>
        </header>
        <nav className="flex gap-1 overflow-x-auto border-b px-3 py-2 md:hidden" aria-label="Sections">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: item.to === '/' }}
              className="flex h-10 shrink-0 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground data-[status=active]:bg-card data-[status=active]:text-foreground data-[status=active]:ring-1 data-[status=active]:ring-border"
            >
              <item.icon className="size-4" />
              {item.label}
            </Link>
          ))}
        </nav>
        <main id="main" ref={main} className="flex-1 md:overflow-y-auto">
          <div className="mx-auto w-full max-w-[1200px] px-4 py-6 md:px-8 md:py-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

/** The mark: an agent (the dot) inside a vault (the frame). */
function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="8.5" y="8.5" width="7" height="7" rx="1.5" fill="currentColor" />
      <rect x="16.5" y="5.5" width="2" height="2" fill="currentColor" />
    </svg>
  );
}

function AssistantSheet() {
  const [open, setOpen] = useState(false);
  const href = useRouterState({ select: (state) => state.location.href });
  // A card in the chat can open another page; get out of its way. The conversation itself is kept.
  useEffect(() => {
    if (href) setOpen(false);
  }, [href]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button size="sm" variant="outline" aria-label="Ask the assistant" />}>
        <MessageSquareIcon />
        <span className="hidden sm:inline">Ask</span>
      </SheetTrigger>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Assistant</SheetTitle>
          <SheetDescription>Answers from Cardano data, and drafts you approve.</SheetDescription>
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
    <div className="enter mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px] leading-tight md:text-[32px]">{title}</h1>
        {description ? (
          <p className="max-w-[72ch] text-sm leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
