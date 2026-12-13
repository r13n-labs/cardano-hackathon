import { Button } from '@ch/ui/components/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@ch/ui/components/sheet';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import {
  ArrowLeftRightIcon,
  LayoutGridIcon,
  LockIcon,
  MenuIcon,
  MessageSquareIcon,
  PercentIcon,
  SearchIcon,
  WalletIcon,
  ZapIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

import { useHealth } from '../lib/queries.ts';
import { ChatPanel } from './chat-panel.tsx';
import { WalletButton } from './wallet-button.tsx';

const APP_NAME = 'AdaPilot';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutGridIcon },
  { to: '/trade', label: 'Trade', icon: ArrowLeftRightIcon },
  { to: '/research', label: 'Research', icon: SearchIcon },
  { to: '/earn', label: 'Earn', icon: PercentIcon },
  { to: '/portfolio', label: 'Portfolio', icon: WalletIcon },
  { to: '/vault', label: 'Vault', icon: LockIcon },
  { to: '/automations', label: 'Automations', icon: ZapIcon },
  { to: '/chat', label: 'Assistant', icon: MessageSquareIcon },
] as const;

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const health = useHealth();
  const network = health.data?.network;
  return (
    <>
      <Link
        to="/"
        onClick={onNavigate}
        className="mb-8 flex items-center gap-3 rounded-lg px-3 transition-colors hover:text-white"
        aria-label={`${APP_NAME}, overview`}
      >
        <Mark className="size-8 shrink-0 text-sidebar-primary" />
        <span className="font-pixel text-[40px] leading-none tracking-[0.02em]">{APP_NAME}</span>
      </Link>
      <nav className="mb-6 flex flex-col gap-1" aria-label="Main">
        {NAV.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            activeOptions={{ exact: item.to === '/', includeSearch: false }}
            className="group/nav flex h-11 items-center gap-3 rounded-xl px-3 text-[15px] text-sidebar-foreground/85 transition-colors duration-150 hover:bg-white/10 hover:text-sidebar-foreground data-[status=active]:bg-sidebar-accent data-[status=active]:text-sidebar-accent-foreground"
          >
            <item.icon className="size-[18px] text-sidebar-muted transition-colors group-hover/nav:text-sidebar-foreground group-data-[status=active]/nav:text-sidebar-accent-foreground" />
            {item.label}
          </Link>
        ))}
      </nav>
      <dl className="mt-auto flex flex-col gap-2.5 rounded-xl border border-sidebar-border p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-sidebar-muted">App network</dt>
          <dd className="flex items-center gap-2 capitalize">
            {network ? <span className="size-1.5 bg-[#4cc38a]" /> : null}
            {network ?? (health.isError ? 'Unknown' : 'Checking…')}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-sidebar-muted">Research data</dt>
          <dd>Mainnet</dd>
        </div>
      </dl>
    </>
  );
}

function MobileMenu() {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={<Button size="icon" variant="outline" aria-label="Open navigation" className="lg:hidden" />}
      >
        <MenuIcon />
      </SheetTrigger>
      <SheetContent
        side="left"
        className="gap-0 overflow-y-auto border-none bg-sidebar px-3 pt-6 pb-3 text-sidebar-foreground [&_[data-slot=sheet-close]]:text-sidebar-foreground [&_[data-slot=sheet-close]]:hover:bg-white/10"
      >
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <Navigation onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}

export function AppShell() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const section = NAV.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
  const label = section?.label ?? 'Page not found';
  useEffect(() => {
    document.title = `${label} · ${APP_NAME}`;
  }, [label]);

  return (
    <div className="flex min-h-svh gap-2 bg-frame p-2 md:h-svh md:min-h-0">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground focus:not-sr-only focus:fixed focus:top-4 focus:left-4"
      >
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 flex-col overflow-y-auto rounded-2xl bg-sidebar px-3 pt-6 pb-3 text-sidebar-foreground lg:flex">
        <Navigation />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col rounded-2xl bg-background md:overflow-hidden">
        <header className="flex h-16 shrink-0 items-center gap-2 border-b px-3 sm:gap-3 sm:px-4 md:px-8">
          <MobileMenu />
          <Link
            to="/"
            className="@container hidden h-10 w-24 min-w-8 items-center rounded-md text-link transition-colors hover:text-foreground min-[360px]:flex lg:hidden"
            aria-label={`${APP_NAME}, overview`}
          >
            <Mark className="mx-1 size-6 @min-[4.5rem]:hidden" />
            <span className="hidden font-pixel text-2xl @min-[4.5rem]:inline">{APP_NAME}</span>
          </Link>
          {section ? <section.icon className="hidden size-[18px] text-link lg:block" /> : null}
          <span className="hidden truncate text-sm min-[520px]:inline sm:text-[15px]">{label}</span>
          <div className="ml-auto flex items-center gap-2">
            {section?.to !== '/chat' ? <AssistantSheet /> : null}
            <WalletButton />
          </div>
        </header>
        <main id="main" data-scroll-restoration-id="main" className="flex-1 md:overflow-y-auto">
          <div className="mx-auto w-full max-w-[1200px] px-4 py-6 md:px-8 md:py-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

export function PageNotFound() {
  return (
    <>
      <PageHeader title="Page not found" description="Check the link or choose a section from the menu." />
      <Button nativeButton={false} render={<Link to="/" />}>
        Go to overview
      </Button>
    </>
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
  const location = useRouterState({ select: (state) => state.location });
  // A card in the chat can open another page; get out of its way. The conversation itself is kept.
  useEffect(() => {
    if (location) setOpen(false);
  }, [location]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button size="sm" variant="outline" aria-label="Ask the assistant" />}>
        <MessageSquareIcon />
        <span className="hidden sm:inline">Ask</span>
      </SheetTrigger>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader className="pr-12">
          <SheetTitle>Assistant</SheetTitle>
          <SheetDescription>Ask a question or draft a trade or rule.</SheetDescription>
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
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
