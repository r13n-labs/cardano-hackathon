import { defineConfig } from 'vitest/config';

// A cache per package, so parallel turbo runs never share one directory.
export default defineConfig({
  test: { fsModuleCachePath: 'node_modules/.vitest-cache' },
});
