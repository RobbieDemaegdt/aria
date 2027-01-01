// Holds the line: no file may have more lines, functions or branches that nothing runs than it had, and a new file may have none.
//   node tools/coverage/ratchet.mjs <main's summary.json> <this summary.json>
// Counts, not percentages: removing code that was tested lowers a percentage, and that's no loss.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const KINDS = ["lines", "functions", "branches"];
/**
 * What a UI spec runs depends a little on timing and the time of day, so two runs of the same code differ by a few. A unit test's doesn't.
 * So a file fails when it got worse and the unit tests alone see it too, or by more than this. Dropping a spec costs far more.
 */
export const SLACK = 5;

/** What got worse, one sentence each. */
export function worse(before, now) {
  const found = [];
  for (const [name, file] of Object.entries(now)) {
    const old = before[name];
    for (const kind of KINDS) {
      const was = old ? old.all[kind].uncovered : 0;
      const is = file.all[kind].uncovered;
      const byUnit = file.unit[kind].uncovered > (old ? old.unit[kind].uncovered : 0);
      if (is > was && (byUnit || is - was > SLACK)) found.push(old ? `${name}: ${is} ${kind} nothing runs, was ${was}` : `${name} is new and has ${is} ${kind} nothing runs`);
    }
  }
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [before, now] = process.argv.slice(2).map((file) => JSON.parse(readFileSync(file, "utf8")));
  const found = worse(before, now);
  if (found.length === 0) console.log("Coverage is as good as it was, or better.");
  else {
    console.error(`Coverage got worse:\n  ${found.join("\n  ")}\nTest what's new, or say why it can't be tested with /* istanbul ignore next -- why */.\nThe coverage-html artifact shows which lines.`);
    process.exit(1);
  }
}
