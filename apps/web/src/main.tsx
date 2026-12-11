import '@fontsource-variable/chivo';
import '@fontsource-variable/chivo-mono';
import './styles.css';

import { Toaster } from '@ch/ui/components/sonner';
import { TooltipProvider } from '@ch/ui/components/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { WalletProvider } from './lib/wallet.tsx';
import { router } from './router.tsx';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element.');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <WalletProvider>
        <TooltipProvider>
          <RouterProvider router={router} />
          <Toaster />
        </TooltipProvider>
      </WalletProvider>
    </QueryClientProvider>
  </StrictMode>,
);
