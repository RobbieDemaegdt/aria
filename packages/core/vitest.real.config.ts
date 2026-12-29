import { defineConfig } from "vitest/config";

// The real Copilot runtime with its real sandbox, and a scripted model on this machine (docs/linux-plan.md, Phase B). No account and no
// credits: nothing here signs in. Not part of `npm test`: it needs Linux with Bubblewrap and slirp4netns, and CI has a job for it.
export default defineConfig({
  test: { include: ["test-real/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000, fileParallelism: false },
});
