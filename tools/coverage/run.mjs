// `npm run coverage` and its parts. It sets ARIA_COVERAGE, which Windows' shell can't do in a script's line.
//   unit    the unit tests, instrumented
//   ui      the app built instrumented, and the UI specs, with what you add for Playwright (on Linux run it from the root, in
//           apps/desktop/scripts/in-linux-desktop.sh, as for `npm run e2e`)
//   report  adds up what ran
//   (none)  unit, then report, without what an earlier `ui` kept
import { execSync } from "node:child_process";
import { globSync, rmSync } from "node:fs";
import path from "node:path";
import { RAW, ROOT } from "./instrument.mjs";

const [part, ...rest] = process.argv.slice(2);
const run = (command) => execSync(command, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ARIA_COVERAGE: "1" } });
/** Only this kind's counts of last time: the other kind's stay, to be added up with. */
const clear = (kind) => globSync(`${kind}-*.json`, { cwd: RAW }).forEach((file) => rmSync(path.join(RAW, file)));

try {
  // Everything at once starts from nothing, so counts of sources as they were don't stop the report.
  if (part === undefined) rmSync(RAW, { recursive: true, force: true });
  if (part === undefined || part === "unit") {
    clear("unit");
    run("npm test");
  }
  if (part === "ui") {
    clear("ui");
    run("npm run build");
    run(["npm run e2e -w @aria/desktop -- --trace off", ...rest].join(" "));
  }
  if (part === undefined || part === "report") run("node tools/coverage/report.mjs");
} catch (error) {
  process.exit(error.status ?? 1);
}
