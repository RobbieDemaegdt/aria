import { defineConfig } from "vitest/config";
import { coverage } from "../../tools/coverage/instrument.mjs";

export default defineConfig({
  plugins: [coverage()],
  // Nothing leaves this PC and GitHub CLI never runs (core's guard, PLAN.md §0.4).
  test: { include: ["test/**/*.test.ts"], setupFiles: ["../../packages/core/test/no-network.ts"], testTimeout: 30_000 },
});
