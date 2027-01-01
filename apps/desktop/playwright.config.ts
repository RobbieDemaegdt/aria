import { defineConfig } from "@playwright/test";
import { keepCoverage } from "./e2e/coverage-hook.ts";

if (process.env.ARIA_COVERAGE) keepCoverage();

export default defineConfig({
  testDir: "e2e",
  timeout: 10 * 60_000,
  expect: { timeout: 180_000 },
  workers: 1,
  reporter: [["list"]],
  outputDir: "e2e/.artifacts/results",
});
