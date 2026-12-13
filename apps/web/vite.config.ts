import { fileURLToPath } from 'node:url';

import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// One dev server for the SPA and the application Worker (apps/worker), which serves /api/* and the built assets
// from the same origin. Local state lives with the Worker, so `pnpm --filter @ch/worker db:migrate:local`
// migrates the database this server uses.
export default defineConfig(({ command }) => ({
  // Mesh's signing library cannot load in a Worker, and the Worker never signs. Nothing in the browser uses it.
  resolve: {
    alias: {
      'libsodium-wrappers-sumo': fileURLToPath(new URL('../worker/src/trade/no-sodium.ts', import.meta.url)),
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    cloudflare({
      // Wrangler filters .dev.vars to known bindings. Allow optional local keys only during dev.
      config: command === 'serve' ? { vars: { KOIOS_API_TOKEN: '', DEVNET_INDEXER_URL: '' } } : {},
      configPath: '../worker/wrangler.jsonc',
      persistState: { path: '../worker/.wrangler/state' },
    }),
  ],
}));
