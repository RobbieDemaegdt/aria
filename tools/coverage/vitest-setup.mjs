// Added by the coverage plugin: writes what one test file ran. `getBuiltinModule`, so a test that mocks node:fs doesn't catch it.
import { afterAll } from "vitest";
import { RAW } from "./instrument.mjs";

afterAll(() => {
  const counts = globalThis.__coverage__;
  if (!counts) return;
  const fs = process.getBuiltinModule("node:fs");
  fs.mkdirSync(RAW, { recursive: true });
  const slim = Object.fromEntries(Object.entries(counts).map(([name, f]) => [name, { hash: f.hash, s: f.s, f: f.f, b: f.b }]));
  fs.writeFileSync(`${RAW}/unit-${process.getBuiltinModule("node:crypto").randomUUID()}.json`, JSON.stringify(slim));
});
