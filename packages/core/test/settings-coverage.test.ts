/**
 * No setting is forgotten when settings go to another ARIA (docs/settings-transfer-plan.md): transfer/coverage.ts says for each what
 * happens to it, and this holds it to the code and the database. It fails on a new setting: say there which group it's in, and add it
 * to transfer/, or why it stays.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { SETTINGS_GROUPS } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { ATTENTION, SEALED, SETTINGS, TABLES } from "../src/transfer/coverage.ts";
import { GroupSchemas } from "../src/transfer/format.ts";
import { cleanUp, computer } from "./helpers/transfer.ts";

afterEach(cleanUp);

const packages = fileURLToPath(new URL("../..", import.meta.url));
const sources = ["core/src", "host/src"].flatMap((dir) =>
  readdirSync(path.join(packages, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts"))
    .map((file) => ({ file: `${dir}/${file.replaceAll("\\", "/")}`, text: readFileSync(path.join(packages, dir, file), "utf8") })),
);

/** The keys the code gives `getSetting` and `setSetting`: written there, or as a constant. */
function keysInCode(): { keys: Set<string>; unknown: string[] } {
  const constants = sources.flatMap(({ file, text }) => [...text.matchAll(/const (\w+)(?:: string)? = "([^"]+)"/g)].map((m) => ({ file, name: m[1]!, value: m[2]! })));
  const keys = new Set<string>();
  const unknown: string[] = [];
  for (const { file, text } of sources) {
    for (const [, given] of text.matchAll(/\b[gs]etSetting(?:<(?:[^<>()]|<[^<>]*(?:<[^<>]*>)?[^<>]*>)*>)?\(\s*([^,)]+)/g)) {
      const key = given!.trim();
      const named = constants.filter((c) => c.name === key);
      const here = named.filter((c) => c.file === file);
      if (key.startsWith('"')) keys.add(key.slice(1, -1));
      else if (named.length > 0) for (const c of here.length > 0 ? here : named) keys.add(c.value);
      else unknown.push(`${file}: ${key}`);
    }
  }
  return { keys, unknown };
}

describe("what moves to another ARIA", () => {
  it("is said for every setting the code reads or writes, and for no other", () => {
    const { keys, unknown } = keysInCode();
    expect([...keys].sort()).toEqual(Object.keys(SETTINGS).sort());
    // The rest are the store's own functions, a key handed on by a function whose callers are in the list, and the sealed ones.
    expect(unknown.sort()).toEqual([
      "core/src/engine.ts: `encrypted.${key}`",
      "core/src/engine.ts: key",
      "core/src/engine.ts: storageKey",
      "core/src/engine.ts: storageKey",
      "core/src/store/store.ts: key: string",
      "core/src/store/store.ts: key: string",
      "core/src/transfer/collect.ts: key",
      "core/src/transfer/copy.ts: key",
    ]);
  });

  it("is said for every key that's sealed", () => {
    const stores = sources.find(({ file }) => file === "host/src/secret-stores.ts")!.text;
    const sealed = [...stores.matchAll(/secret(?:Value|Record)(?:<[^(]*>)?\(cipher, slots, "(\w+)"/g)].map((m) => m[1]!);
    expect(sealed.sort()).toEqual(Object.keys(SEALED).sort());
  });

  it("is said for every table", async () => {
    const { dataDir, engine } = await computer();
    await engine.stop();
    const db = new DatabaseSync(path.join(dataDir, "aria.db"), { readOnly: true });
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((t) => t.name);
    db.close();
    expect(tables.sort()).toEqual(Object.keys(TABLES).sort());
  });

  it("is in the file's shape: each of the attention settings in the group it says", () => {
    const { general, proactive, models } = GroupSchemas;
    const fields = (group: string) => Object.entries(ATTENTION).filter(([, where]) => where === group).map(([field]) => field).sort();
    expect(Object.keys(general.shape.attention.unwrap().shape).sort()).toEqual(fields("general"));
    expect(Object.keys(proactive.shape.outlook.shape).sort()).toEqual(fields("proactive"));
    expect(fields("models")).toEqual(["nativeRuntimeKinds"]);
    expect(models.shape.own.unwrap().shape).toHaveProperty("kinds");
    const places = new Set<unknown>([...Object.values(SETTINGS), ...Object.values(ATTENTION)]);
    for (const group of SETTINGS_GROUPS) if (!["prompts", "notes", "time"].includes(group)) expect(places).toContain(group);
  });
});
