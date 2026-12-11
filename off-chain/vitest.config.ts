import { defineConfig } from "vitest/config";

// The devnet integration tests share one Yaci faucet, which refuses a top-up
// while another is in flight, so test files run one after another.
export default defineConfig({
  test: { fileParallelism: false },
});
