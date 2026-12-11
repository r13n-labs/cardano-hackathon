import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// The runtime is tested inside workerd, the same runtime the Worker deploys to.
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: './test/wrangler.jsonc' } })],
  test: { fsModuleCachePath: 'node_modules/.vitest-cache' },
});
