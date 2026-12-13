import { createRootRoute, createRoute, createRouter, lazyRouteComponent, redirect } from '@tanstack/react-router';

import { AppShell, PageNotFound } from './components/app-shell.tsx';
import { LoadingRows } from './components/states.tsx';
import { parseResearchSearch } from './lib/research.ts';
import { parseTradeSearch } from './lib/trade.ts';

const rootRoute = createRootRoute({ component: AppShell, notFoundComponent: PageNotFound });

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
    validateSearch: parseResearchSearch,
    component: lazyRouteComponent(() => import('./pages/research.tsx'), 'ResearchPage'),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/research/$slug',
    validateSearch: parseResearchSearch,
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

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  scrollRestoration: true,
  scrollToTopSelectors: ['#main'],
  // While a page's code is still arriving, show the app around it instead of nothing.
  defaultPendingComponent: () => <LoadingRows rows={6} />,
  defaultPendingMs: 150,
  defaultPendingMinMs: 0,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
