import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from '@tanstack/react-router';

import { AppShell } from './components/app-shell.tsx';
import { parseTradeSearch } from './lib/trade.ts';

const rootRoute = createRootRoute({ component: AppShell });

// Each page is its own chunk, so the first screen loads only what it shows.
const routeTree = rootRoute.addChildren([
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: lazyRouteComponent(() => import('./pages/overview.tsx'), 'OverviewPage'),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/research',
    component: lazyRouteComponent(() => import('./pages/research.tsx'), 'ResearchPage'),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/research/$slug',
    component: lazyRouteComponent(() => import('./pages/protocol.tsx'), 'ProtocolPage'),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/earn',
    component: lazyRouteComponent(() => import('./pages/earn.tsx'), 'EarnPage'),
  }),
  // The page's earlier address, kept for links already shared.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/yields',
    beforeLoad: () => {
      throw redirect({ to: '/earn' });
    },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/portfolio',
    component: lazyRouteComponent(() => import('./pages/portfolio.tsx'), 'PortfolioPage'),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/trade',
    validateSearch: parseTradeSearch,
    component: lazyRouteComponent(() => import('./pages/trade.tsx'), 'TradePage'),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/vault',
    component: lazyRouteComponent(() => import('./pages/vault.tsx'), 'VaultPage'),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/automations',
    component: lazyRouteComponent(() => import('./pages/automations.tsx'), 'AutomationsPage'),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/chat',
    component: lazyRouteComponent(() => import('./pages/chat.tsx'), 'ChatPage'),
  }),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
