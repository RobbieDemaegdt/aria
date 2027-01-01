// Adds up coverage/raw/*.json (unit tests and UI specs, from any system) over every source file, also the ones nothing loaded.
//   coverage/summary.json  per file: how many lines, functions and branches, and how many nothing ran: by any test (`all`), and by a
//                          unit test (`unit`)
//   coverage/html/         the sources with what ran marked
import libCoverage from "istanbul-lib-coverage";
import libReport from "istanbul-lib-report";
import reports from "istanbul-reports";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { instrument, RAW, ROOT, sourceName } from "./instrument.mjs";

const raw = globSync("*.json", { cwd: RAW });
if (raw.length === 0) {
  console.error(`No coverage in ${RAW}. Run \`npm run coverage\` first.`);
  process.exit(1);
}

const files = new Map();
for (const found of globSync("{apps,packages}/*/src/**/*.{ts,tsx}", { cwd: ROOT })) {
  const name = sourceName(path.join(ROOT, found));
  if (name) files.set(name, instrument(readFileSync(path.join(ROOT, name), "utf8"), name).coverage);
}

const add = (into, from) => {
  for (const [key, count] of Object.entries(from)) {
    if (Array.isArray(count)) count.forEach((n, i) => (into[key][i] += n));
    else into[key] += count;
  }
};
const stale = new Set();
/** The maps, with the counts of these files added up. */
function counted(which) {
  const sum = structuredClone(files);
  for (const file of which) {
    let counts;
    try {
      counts = JSON.parse(readFileSync(path.join(RAW, file), "utf8"));
    } catch {
      // A process stopped while writing its counts. Its next-to-last write is lost with it.
      console.warn(`Skipped ${file}: it isn't whole.`);
      continue;
    }
    for (const [name, ran] of Object.entries(counts)) {
      const known = sum.get(name);
      if (!known || known.hash !== ran.hash) stale.add(name);
      else for (const kind of ["s", "f", "b"]) add(known[kind], ran[kind]);
    }
  }
  return libCoverage.createCoverageMap(Object.fromEntries(sum));
}
const all = counted(raw);
const unit = counted(raw.filter((file) => file.startsWith("unit-")));
if (stale.size > 0) {
  console.error(`The counts are of other sources than these:\n  ${[...stale].join("\n  ")}\nRemove coverage/ and run again.`);
  process.exit(1);
}

const missed = (map, name) => {
  const s = map.fileCoverageFor(name).toSummary();
  return Object.fromEntries(["lines", "functions", "branches"].map((kind) => [kind, { total: s[kind].total, uncovered: s[kind].total - s[kind].covered }]));
};
const summary = {};
for (const name of [...files.keys()].sort()) summary[name] = { all: missed(all, name), unit: missed(unit, name) };
const out = path.join(ROOT, "coverage");
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, "summary.json"), `${JSON.stringify(summary, null, 1)}\n`);

process.chdir(ROOT);
const context = libReport.createContext({ dir: path.join(out, "html"), coverageMap: all, sourceFinder: (name) => readFileSync(path.join(ROOT, name), "utf8") });
reports.create("html").execute(context);
reports.create("text-summary").execute(context);
