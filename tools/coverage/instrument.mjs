// One instrumenter for the unit tests and for the built app, so a line or a branch is the same thing in both and their counts add up.
// It instruments the TypeScript as written, before anything else touches it.
import { createInstrumenter } from "istanbul-lib-instrument";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const RAW = path.join(ROOT, "coverage", "raw");

/** What counts: the sources of every app and package. Not declarations. */
const SOURCE = /^(apps|packages)\/[^/]+\/src\/.*(?<!\.d)\.tsx?$/;

/** The file as coverage names it (from the repository's root, with forward slashes), or undefined when it doesn't count. */
export function sourceName(id) {
  const name = path.relative(ROOT, id.split("?")[0]).replaceAll("\\", "/");
  return SOURCE.test(name) ? name : undefined;
}

const PARSER = ["asyncGenerators", "bigInt", "classProperties", "classPrivateProperties", "classPrivateMethods", "dynamicImport", "importMeta", "numericSeparator", "objectRestSpread", "optionalCatchBinding", "topLevelAwait", "typescript"];

/** The instrumented code of one file, with its map of statements, functions and branches. */
export function instrument(code, name) {
  const instrumenter = createInstrumenter({
    esModules: true,
    produceSourceMap: true,
    preserveComments: true,
    // istanbul's own way to find the global object is `new Function`, which the app's pages don't allow.
    coverageGlobalScope: "globalThis",
    coverageGlobalScopeFunc: false,
    parserPlugins: name.endsWith(".tsx") ? [...PARSER, "jsx"] : PARSER,
  });
  const out = instrumenter.instrumentSync(code, name);
  // The hash of the file's statements, functions and branches is in the code, and not in `lastFileCoverage()`.
  return { code: out, map: instrumenter.lastSourceMap(), coverage: { ...instrumenter.lastFileCoverage(), hash: /var hash="([0-9a-f]+)"/.exec(out)?.[1] } };
}

// The counts alone: the report makes the maps again from the sources.
const COUNTS = `const counts = () => JSON.stringify(Object.fromEntries(Object.entries(globalThis.__coverage__ ?? {}).map(([name, f]) => [name, { hash: f.hash, s: f.s, f: f.f, b: f.b }])));`;

/** In the built main process: its counts go to a file of its own, every second and when it ends. */
const mainReporter = () => `
;{
  ${COUNTS}
  const fs = process.getBuiltinModule("node:fs");
  const file = ${JSON.stringify(RAW)} + "/ui-main-" + process.pid + "-" + Date.now() + ".json";
  const write = () => { fs.mkdirSync(${JSON.stringify(RAW)}, { recursive: true }); fs.writeFileSync(file, counts()); };
  setInterval(write, 1000).unref();
  process.on("exit", write);
}`;

/**
 * In a built page: the specs ask it for its counts (apps/desktop/e2e/coverage-hook.ts). The page sends nothing, so its own limits stay as
 * they are.
 */
const pageReporter = () => `
;{
  ${COUNTS}
  const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  let last = "";
  globalThis.__ariaCoverageTake = () => {
    const now = counts();
    if (now === last) return null;
    last = now;
    return [id, now];
  };
}`;

const ENTRIES = {
  main: { reporter: mainReporter, files: ["apps/desktop/src/main/index.ts"] },
  page: { reporter: pageReporter, files: ["apps/desktop/src/renderer/src/main.tsx", "apps/desktop/src/renderer/src/web/main.tsx"] },
};

/**
 * The Vite plugin, for vitest and for electron-vite. It does nothing unless ARIA_COVERAGE is set. `build` says which part of the app is
 * being built, so its entry reports what it ran; under vitest leave it out, and `vitest-setup.mjs` does the reporting.
 */
export function coverage(build) {
  if (!process.env.ARIA_COVERAGE) return false;
  const entry = build ? ENTRIES[build] : undefined;
  return {
    name: "aria-coverage",
    enforce: "pre",
    config: () => (entry ? {} : { test: { setupFiles: [path.join(import.meta.dirname, "vitest-setup.mjs")] } }),
    transform(code, id) {
      const name = sourceName(id);
      if (!name) return null;
      const out = instrument(code, name);
      return { code: entry?.files.includes(name) ? out.code + entry.reporter() : out.code, map: out.map };
    },
  };
}
