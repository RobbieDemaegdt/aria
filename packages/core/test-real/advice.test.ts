/**
 * On a system that doesn't allow sandboxes yet: what ARIA says to do about it, written to `$ARIA_ADVICE` for the CI job to do (ci.yml). Then
 * the other tests run, so the advice is tried and not only given.
 */
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { trySandbox } from "../src/policy/sandbox-trial.ts";
import { place, RealRuntime } from "./setup.ts";

it.runIf(process.env.ARIA_ADVICE)("says which line allows it", async () => {
  const runtime = new RealRuntime();
  const p = place(runtime);
  try {
    await runtime.startFor(p.dirs);
    const said = await trySandbox(p.dirs, runtime.runSandboxed.bind(runtime), { env: runtime.environment, runtimeTools: runtime.sandboxToolPaths() });
    console.log(JSON.stringify(said, null, 1));
    expect(said.supported).toBe(false);
    expect(said.reason).toBe("This system doesn't let programs make sandboxes for normal users");
    writeFileSync(process.env.ARIA_ADVICE!, `${/`(.*)`/s.exec(said.fix!)![1]!}\n`);
  } finally {
    await runtime.stop();
    p.remove();
  }
});
