import path from 'node:path';

import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));

// Agent tests run against a scripted model: one tool call, then an answer, for every turn.
const FAUX_SCRIPT = [
  { toolCall: { name: 'list_protocols', args: { category: 'Dexs', limit: 3 } } },
  { text: 'Minswap is the largest Cardano DEX in the snapshot.' },
];

export default defineConfig({
  resolve: {
    alias: { 'libsodium-wrappers-sumo': path.join(import.meta.dirname, 'src/trade/no-sodium.ts') },
  },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      // Pinned, so a developer's .dev.vars (network, real provider key) never reaches the tests.
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          CARDANO_NETWORK: 'preprod',
          PI_PROVIDER: 'faux',
          PI_MODEL_ID: 'faux',
          PI_FAUX_SCRIPT: JSON.stringify(FAUX_SCRIPT),
          OPENROUTER_API_KEY: 'test-placeholder',
          KOIOS_API_TOKEN: '',
          // RFC 8032's first test key: public knowledge.
          AGENT_SIGNING_KEY: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
          // Tests share one client key, so the per-client window is opened wide; admission has its own tests.
          AGENT_GUEST_TURNS_PER_15_MIN: '10000',
          AGENT_MAX_ACTIVE_RUNS: '100',
        },
      },
    }),
  ],
  test: {
    fsModuleCachePath: 'node_modules/.vitest-cache',
    // The first test in each file waits for the Worker's modules to compile, which is slow when packages test together.
    testTimeout: 30_000,
    setupFiles: ['./test/apply-migrations.ts'],
  },
});
