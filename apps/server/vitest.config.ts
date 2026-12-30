import { defineConfig } from "vitest/config";

export default defineConfig({
  // Nothing leaves this PC and GitHub CLI never runs (core's guard, PLAN.md §0.4).
  test: { include: ["test/**/*.test.ts"], setupFiles: ["../../packages/core/test/no-network.ts"], testTimeout: 30_000 },
});
