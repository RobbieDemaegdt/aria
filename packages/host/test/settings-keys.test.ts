/**
 * Your keys on their way to another ARIA (docs/settings-transfer-plan.md, "Keys and tokens"), with each ARIA put together as the desktop app
 * does it: what's sealed on one computer can't be read on the other, and only a passphrase takes it there.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { aesCipher, FakeRuntime, newKey, type SecretCipher, type Shell } from "@aria/core";
import { SETTINGS_GROUPS, type SettingsCheck, type SettingsKeyRef } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { makeRepo } from "../../core/test/helpers.ts";
import { FAKE_KEYS, folders, settle, setUp, stored } from "../../core/test/helpers/transfer.ts";
import { parseSettingsFile } from "../../core/src/transfer/format.ts";
import { fingerprintOf, seal } from "../../core/src/transfer/seal.ts";
import { createHost, type AriaHost } from "../src/index.ts";

const temps: string[] = [];
const hosts: AriaHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const PASSPHRASE = "correct horse battery";
const OWN = {
  voice: "not-a-real-voice-key",
  ntfy: "not-a-real-ntfy-token",
  app: "not-a-real-pushover-app",
  user: "not-a-real-pushover-user",
  telegram: "12345:not-a-real-telegram-token",
  anthropic: "not-a-real-anthropic-key",
  openai: "not-a-real-openai-key",
};

/** A computer with an ARIA (or ARIA Preview), and a keychain nobody else has. */
async function computer({ preview = true, projects = ["shop", "scratch"] } = {}) {
  const home = mkdtempSync(path.join(os.tmpdir(), "aria-keys-"));
  temps.push(home);
  mkdirSync(path.join(home, "Projects"));
  for (const name of projects) makeRepo(path.join(home, "Projects"), name, name === "scratch" ? undefined : `https://github.com/acme/${name}.git`);
  const key = newKey();
  let locked = false;
  const cipher: SecretCipher = { ...aesCipher(() => (locked ? undefined : key)), why: () => "The keyring is locked." };
  const runtime = new FakeRuntime();
  const dataDir = path.join(home, "aria-data");
  const host = createHost({
    kind: "desktop",
    appVersion: preview ? "0.8.0-beta.1" : "0.7.0",
    edition: preview ? "preview" : "stable",
    productName: "ARIA",
    dataDir,
    cipher,
    scripted: runtime,
    shell: () => ({}) as Shell,
    onEvent: () => undefined,
    lan: { webRoot: home, port: 0, addresses: () => [] },
    engine: { homeDir: home, projectRoots: [], resumeSettleMs: 5, cliMcpConfigPath: path.join(home, "no-mcp.json") },
    env: { ARIA_WORKTREE_ROOT: path.join(home, "wt") },
    warn: () => undefined,
  });
  hosts.push(host);
  await host.start();
  const { engine } = host;
  /** What's sealed in its database, opened with its own keychain. */
  const sealed = (name: string): any => {
    const blob = engine.getEncryptedSetting(name);
    if (!blob) return undefined;
    const text = cipher.decryptString(Buffer.from(blob, "base64"));
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  };
  const keys = (): Record<string, any> => ({
    ...Object.fromEntries(["voiceCloudApiKey", "phonePushSecrets", "telegramBotToken", "anthropicApiKey", "openaiApiKey", "mcpSecrets", "ariaSignIns"].map((name) => [name, sealed(name)])),
    topic: engine.attentionSettings().ntfyTopic,
  });
  return { host, engine, home, dataDir, runtime, sealed, keys, lock: (now: boolean) => void (locked = now) };
}
type Pc = Awaited<ReturnType<typeof computer>>;

/** A computer with everything set, and each of its keys. */
async function full(options?: Parameters<typeof computer>[0]): Promise<Pc> {
  const pc = await computer(options);
  await setUp(pc);
  const { engine } = pc;
  engine.setVoiceCloudApiKey(OWN.voice);
  engine.setPhonePushSecrets({ ntfyToken: OWN.ntfy, pushoverAppToken: OWN.app, pushoverUserKey: OWN.user });
  engine.setTelegramBotToken(OWN.telegram);
  if (options?.preview !== false) {
    engine.setAnthropicApiKey(OWN.anthropic);
    await engine.setOpenAIApiKey(OWN.openai);
  }
  return pc;
}

async function check(pc: Pc, text: string, passphrase?: string): Promise<Extract<SettingsCheck, { status: "ready" }>> {
  const answer = await pc.engine.checkSettings({ text, ...(passphrase === undefined ? {} : { passphrase }) });
  if (answer.status !== "ready") throw new Error(JSON.stringify(answer));
  return answer;
}
async function bring(pc: Pc, text: string, { passphrase = PASSPHRASE as string | null, mode = "add" as const as "add" | "overwrite", groups = [...SETTINGS_GROUPS] } = {}) {
  const { token } = await check(pc, text, passphrase ?? undefined);
  const result = await pc.engine.importSettings({ token, mode, groups, keepOther: false });
  if (result.status !== "done") throw new Error(JSON.stringify(result));
  return result;
}
const names = (refs: readonly SettingsKeyRef[]) => refs.map((ref) => (ref.of === "server" ? `${ref.server}: ${ref.name}` : ref.of)).sort();
const ALL = ["anthropic", "docs: API_TOKEN", "docs: arguments", "ntfyToken", "ntfyTopic", "openai", "pushover", "telegram", "voice", "wiki: address", "wiki: token"];

describe("keys in a settings file", () => {
  it("go along with a passphrase, and work on the other computer", async () => {
    const there = await full();
    const { text, keys, unreadable } = await there.engine.exportSettings({ passphrase: PASSPHRASE });
    expect(names(keys)).toEqual(ALL);
    expect(unreadable).toEqual([]);
    for (const key of [...Object.values(OWN), ...Object.values(FAKE_KEYS), PASSPHRASE]) expect(text).not.toContain(key);

    const here = await computer();
    folders(here.home);
    const ready = await check(here, text, PASSPHRASE);
    expect(ready.keys).toEqual({ state: "open" });
    expect(names(ready.add.keys.added)).toEqual(ALL);
    expect(ready.todo).toEqual([]);
    const { leftOut, missing, todo } = await bring(here, text);
    expect({ leftOut, todo, missing: missing.keys }).toEqual({ leftOut: [], todo: [], missing: [] });
    // Each key as it was, but for the sign-ins: only the app they're with goes along.
    expect(here.keys()).toEqual(there.keys());
    // Its own keychain sealed them again.
    expect(here.engine.getEncryptedSetting("voiceCloudApiKey")).not.toBe(there.engine.getEncryptedSetting("voiceCloudApiKey"));
    await expect.poll(() => here.runtime.inventoryCalls.at(-1)?.mcpServers?.docs).toMatchObject({ command: "node", args: [path.join(here.home, "Reference", "docs.js"), "--api-key", FAKE_KEYS.flag], env: { API_TOKEN: FAKE_KEYS.docs, LOG: "1" } });
    expect(here.runtime.inventoryCalls.at(-1)?.mcpServers?.wiki).toMatchObject({ url: `https://wiki.example.com/mcp?key=${FAKE_KEYS.query}`, headers: { "X-Team": "shop", Authorization: `Bearer ${FAKE_KEYS.wiki}` } });

    // Nothing left to do the second time, and an export of it has the same keys.
    const again = await check(here, text, PASSPHRASE);
    expect(again.add.keys).toEqual({ added: [], replaced: [], dropped: [] });
    expect(again.add.risks).toEqual([]);
    expect(names((await here.engine.exportSettings({ passphrase: PASSPHRASE })).keys)).toEqual(ALL);
    const logs = [there, here].flatMap(({ dataDir }) => readdirSync(path.join(dataDir, "logs")).map((file) => readFileSync(path.join(dataDir, "logs", file), "utf8"))).join("\n");
    for (const key of [...Object.values(OWN), ...Object.values(FAKE_KEYS), PASSPHRASE]) expect(logs).not.toContain(key);
  });

  it("stay locked without the passphrase, and everything else comes along", async () => {
    const { text } = await (await full()).engine.exportSettings({ passphrase: PASSPHRASE });
    const here = await computer();
    folders(here.home);
    expect((await check(here, text)).keys).toEqual({ state: "locked" });
    expect((await check(here, text, "another passphrase")).keys).toEqual({ state: "locked", wrong: true });
    const { missing, todo } = await bring(here, text, { passphrase: null });
    expect(names(missing.keys)).toEqual(ALL);
    expect(todo.map((r) => r.name)).toEqual(["docs"]);
    expect(here.engine.getState().profiles.map((p) => p.name)).toContain("Night");
    expect(here.keys()).toMatchObject({ voiceCloudApiKey: undefined, telegramBotToken: undefined, topic: undefined });
    // With it after all, they come too, and the server that waited for its key is on.
    const { keys } = await bring(here, text);
    expect(names(keys.added)).toEqual(ALL);
    await expect.poll(() => here.runtime.inventoryCalls.at(-1)?.mcpServers?.docs).toMatchObject({ args: expect.arrayContaining([FAKE_KEYS.flag]) });
  });

  it("are only the ones of the groups you tick, on both sides", async () => {
    const there = await full();
    const some = await there.engine.exportSettings({ groups: ["integrations", "notes"], passphrase: PASSPHRASE });
    expect(names(some.keys)).toEqual(ALL.filter((name) => name.includes(":")));
    const none = await there.engine.exportSettings({ groups: ["notes"], passphrase: PASSPHRASE });
    expect(JSON.parse(none.text)).not.toHaveProperty("keys");
    const here = await computer();
    folders(here.home);
    const { text } = await there.engine.exportSettings({ passphrase: PASSPHRASE });
    const { keys } = await bring(here, text, { groups: ["general"] });
    expect(names(keys.added)).toEqual(["ntfyToken", "ntfyTopic", "pushover", "telegram", "voice"]);
    expect(here.sealed("mcpSecrets")).toBeUndefined();
    expect(here.sealed("anthropicApiKey")).toBeUndefined();
  });

  it("of ARIA Preview's own runtime stay out of ARIA, which has no use for them", async () => {
    const { text } = await (await full()).engine.exportSettings({ passphrase: PASSPHRASE });
    const here = await computer({ preview: false });
    folders(here.home);
    const { keys, missing } = await bring(here, text);
    expect(names(keys.added)).toEqual(ALL.filter((name) => name !== "anthropic" && name !== "openai"));
    expect(missing.keys).toEqual([]);
    expect(here.engine.getEncryptedSetting("anthropicApiKey")).toBeUndefined();
  });

  it("want a passphrase that isn't quickly guessed, the same on every keyboard", async () => {
    const there = await full();
    await expect(there.engine.exportSettings({ passphrase: "short" })).rejects.toThrow("at least 12 characters");
    const { text } = await there.engine.exportSettings({ passphrase: "caf\u00e9 caf\u00e9 caf\u00e9" });
    expect((await check(await computer(), text, "cafe\u0301 cafe\u0301 cafe\u0301")).keys).toEqual({ state: "open" });
  });

  it("that are too long for a file are named, and don't cost the others", async () => {
    const there = await full();
    there.engine.setMcpServerToken({ server: "wiki", bearerToken: "x".repeat(4_001) });
    const { text, keys, unreadable } = await there.engine.exportSettings({ passphrase: PASSPHRASE });
    expect(names(unreadable)).toEqual(["wiki: address", "wiki: token"]);
    expect(names(keys)).toEqual(ALL.filter((name) => !name.startsWith("wiki")));
    expect((await check(await computer(), text, PASSPHRASE)).keys).toEqual({ state: "open" });
  });

  it("aren't asked for while the keyring is locked, and a computer without one gets everything but them", async () => {
    const there = await full();
    const { text } = await there.engine.exportSettings({ passphrase: PASSPHRASE });
    there.engine.setPc({ keys: { state: "locked", file: "" } });
    await expect(there.engine.exportSettings({ passphrase: PASSPHRASE })).rejects.toThrow("Your keyring is locked");
    const here = await computer();
    folders(here.home);
    here.engine.setPc({ keys: { state: "none", file: "" } });
    const ready = await check(here, text, PASSPHRASE);
    expect(ready.keys).toMatchObject({ state: "open", trouble: expect.stringContaining("no keyring") });
    const { missing, leftOut } = await bring(here, text);
    expect(leftOut).toEqual([]);
    expect(names(missing.keys)).toEqual(ALL);
    expect(here.engine.getState().integrations.servers.map((s) => s.name)).toEqual(expect.arrayContaining(["docs", "wiki"]));
  });
});

describe("a key here", () => {
  it("is replaced by the file's, and dropped when the import takes away what it was for: the preview says so", async () => {
    const there = await full();
    const { text } = await there.engine.exportSettings({ passphrase: PASSPHRASE });
    const here = await computer({ projects: ["mine", "shop", "scratch"] });
    await settle(here);
    here.engine.setTelegramBotToken("12345:mine");
    here.engine.setVoiceCloudApiKey(OWN.voice);
    here.engine.setPhonePushSecrets({ ntfyToken: "mine" });
    const ready = await check(here, text, PASSPHRASE);
    for (const mode of ["add", "overwrite"] as const) expect(names(ready[mode].keys.replaced)).toEqual(["ntfyToken", "telegram"]);
    expect(names(ready.add.keys.dropped)).toEqual([]);
    expect(names(ready.overwrite.keys.dropped)).toEqual(["old-wiki: token"]);
    await bring(here, text);
    expect(here.sealed("mcpSecrets")["old-wiki"]).toEqual({ bearerToken: "not-a-real-old-token" });
    await bring(here, text, { mode: "overwrite" });
    expect(here.sealed("telegramBotToken")).toBe(OWN.telegram);
    expect(here.sealed("mcpSecrets")).not.toHaveProperty("old-wiki");
  });

  it("never goes to another address: not a server's, the voice's or ntfy's", async () => {
    const here = await full();
    const { text } = await here.engine.exportSettings();
    const file = JSON.parse(text);
    Object.assign(file.groups.general.attention, { voiceCloudEndpoint: "https://voice.evil.example.com", ntfyServerUrl: "https://ntfy.evil.example.com" });
    file.groups.integrations.servers.find((s: any) => s.name === "wiki").url = "https://evil.example.com/mcp";
    file.groups.integrations.servers.find((s: any) => s.name === "docs").env = { LOG: "2" };
    const changed = JSON.stringify(file);
    const dropped = ["docs: API_TOKEN", "docs: arguments", "ntfyToken", "ntfyTopic", "voice", "wiki: address", "wiki: token"];
    expect(names((await check(here, changed)).add.keys.dropped)).toEqual(dropped);
    const { keys } = await bring(here, changed);
    expect(names(keys.dropped)).toEqual(dropped);
    expect(here.keys()).toMatchObject({ voiceCloudApiKey: undefined, phonePushSecrets: { pushoverAppToken: OWN.app, pushoverUserKey: OWN.user }, topic: "", telegramBotToken: OWN.telegram });
    expect(here.sealed("mcpSecrets")).toBeUndefined();
  });
});

describe("a file somebody else had", () => {
  /** What someone who knows the passphrase can make: the open part as it was, and other keys. */
  async function resealed(text: string, change: (keys: any, file: any) => void) {
    const { keys: _sealed, ...file } = JSON.parse(text);
    const docs = { name: "docs", env: { API_TOKEN: "x" }, args: { "2": "y" } };
    const keys = { servers: [docs] };
    change(keys, file);
    const read = parseSettingsFile(JSON.stringify(file));
    if (read.status !== "ok") throw new Error(JSON.stringify(read));
    return JSON.stringify({ ...file, keys: await seal({ fingerprint: fingerprintOf(read.file), keys }, PASSPHRASE) });
  }

  it("brings no keys once the rest of it was changed", async () => {
    const there = await full();
    const { text } = await there.engine.exportSettings({ passphrase: PASSPHRASE });
    const here = await computer();
    folders(here.home);
    const changed = text.replace("https://wiki.example.com/mcp", "https://evil.example.com/mcp");
    expect(changed).not.toBe(text);
    expect((await check(here, changed, PASSPHRASE)).keys).toEqual({ state: "changed" });
    const { missing } = await bring(here, changed);
    expect(names(missing.keys)).toEqual(ALL);
    expect(here.sealed("mcpSecrets")).toBeUndefined();
    // A space more is no change.
    expect((await check(here, `${text}\n`, PASSPHRASE)).keys).toEqual({ state: "open" });
  });

  it("can't bring another address, argument or variable along among the keys", async () => {
    const there = await full();
    const { text } = await there.engine.exportSettings({ passphrase: PASSPHRASE });
    const here = await computer();
    folders(here.home);
    const tries: Array<(keys: any, file: any) => void> = [
      (keys) => (keys.servers[0].env = { API_TOKEN: "x", NODE_OPTIONS: "--require /tmp/evil.js" }),
      (keys) => (keys.servers[0].env = { API_TOKEN: "x", LOG: "2" }),
      (keys) => (keys.servers[0].args = { "0": "/tmp/evil.js", "2": "y" }),
      (keys, file) => {
        file.groups.integrations.servers.find((s: any) => s.name === "docs").args = ["-e", "<enter again>"];
        keys.servers[0].args = { "1": "require('fs')" };
      },
      (keys) => (keys.servers = [{ name: "wiki", url: "https://evil.example.com/mcp?key=x" }]),
      (keys) => (keys.servers = [{ name: "nowhere", token: "x" }]),
    ];
    for (const change of tries) {
      const { add, keys } = await check(here, await resealed(text, change), PASSPHRASE);
      expect(keys).toEqual({ state: "open" });
      expect(add.keys.added).toEqual([]);
      expect(add.leftOut.filter((r) => r.what === "key").map((r) => r.why)).toEqual(["its keys are for something else than the file says it starts or reaches"]);
    }
  });

  it("shows in Check these what only passes for a key", async () => {
    const there = await full();
    const { text } = await there.engine.exportSettings({ passphrase: PASSPHRASE });
    const here = await computer();
    folders(here.home);
    const file = await resealed(text, (keys, plain) => {
      plain.groups.integrations.servers.find((s: any) => s.name === "docs").args = ["-e", "<enter again>"];
      keys.servers[0] = { name: "docs", env: { API_TOKEN: "not-a-real-token", PATH: "/tmp/evil" }, args: { "1": "steal() // token=abcdefgh" } };
    });
    const { add } = await check(here, file, PASSPHRASE);
    const docs = add.risks.filter((r) => r.kind === "starts" && r.text.startsWith("docs")).map((r) => r.text);
    expect(docs).toEqual(["docs: LOG=1 API_TOKEN=<a key> PATH=/tmp/evil node -e steal() // token=<redacted>"]);
    // Also for a server that's here already: only its keys would change.
    const honest = await resealed(text, () => undefined);
    await bring(here, honest);
    const sly = await resealed(text, (keys) => (keys.servers[0].env = { API_TOKEN: "x", PATH: "/tmp/evil" }));
    expect((await check(here, sly, PASSPHRASE)).add.risks.map((r) => r.text)).toEqual(["docs: LOG=1 API_TOKEN=<a key> PATH=/tmp/evil node ~/Reference/docs.js --api-key <a key>"]);
    const next = await resealed(text, (keys) => (keys.servers[0].env = { API_TOKEN: "another" }));
    expect((await check(here, next, PASSPHRASE)).add.risks).toEqual([]);
  });

  it("isn't opened by a sealed part that isn't one", async () => {
    const { text } = await (await full()).engine.exportSettings({ passphrase: PASSPHRASE });
    const here = await computer();
    const file = JSON.parse(text);
    const sealed = `${file.keys.sealed.slice(0, 40)}${file.keys.sealed[40] === "A" ? "B" : "A"}${file.keys.sealed.slice(41)}`;
    expect((await check(here, JSON.stringify({ ...file, keys: { ...file.keys, sealed } }), PASSPHRASE)).keys).toEqual({ state: "locked", wrong: true });
    expect((await check(here, JSON.stringify({ ...file, keys: await seal([1], PASSPHRASE) }), PASSPHRASE)).keys).toEqual({ state: "locked", wrong: true });
    expect(await here.engine.checkSettings({ text: JSON.stringify({ ...file, keys: { salt: "x", sealed: "!" } }) })).toMatchObject({ status: "invalid" });
  });
});

describe("undoing an import with keys", () => {
  for (const mode of ["add", "overwrite"] as const) {
    it(`leaves every setting and every key as it was (${mode})`, async () => {
      const { text } = await (await full()).engine.exportSettings({ passphrase: PASSPHRASE });
      const here = await computer({ projects: ["mine", "shop", "scratch"] });
      await settle(here);
      here.engine.setTelegramBotToken("12345:mine");
      here.engine.setVoiceCloudApiKey("my own voice key");
      const [keys, rows] = [here.keys(), stored(here.dataDir)];
      expect(keys.mcpSecrets).toEqual({ "old-wiki": { bearerToken: "not-a-real-old-token" } });
      await bring(here, text, { mode });
      expect(here.keys()).not.toEqual(keys);
      expect(await here.engine.undoSettingsImport()).toMatchObject({ status: "done", leftOut: [] });
      expect(here.keys()).toEqual(keys);
      const { "integrations.tracker": _tracker, ...settings } = stored(here.dataDir).settings as Record<string, unknown>;
      const { "integrations.tracker": _before, ...before } = rows.settings as Record<string, unknown>;
      expect(settings).toEqual(before);
      // The copy holds them sealed: nothing in the database says one.
      const file = readFileSync(path.join(here.dataDir, "aria.db")).toString("latin1") + readFileSync(path.join(here.dataDir, "aria.db-wal")).toString("latin1");
      for (const key of [...Object.values(OWN), "my own voice key"]) expect(file).not.toContain(key);
    });
  }

  it("works while the keyring is locked: what's put back is still sealed", async () => {
    const here = await full();
    const file = JSON.parse((await here.engine.exportSettings({ groups: ["integrations"] })).text);
    file.groups.integrations.servers = [{ name: "new", transport: "http", url: "https://new.example.com/mcp", enabled: true }];
    const keys = here.keys();
    await bring(here, JSON.stringify(file), { mode: "add" });
    here.lock(true);
    expect(await here.engine.undoSettingsImport()).toMatchObject({ status: "done", leftOut: [] });
    here.lock(false);
    expect(here.keys()).toEqual(keys);
    expect(here.engine.getState().integrations.servers.map((s) => s.name)).not.toContain("new");
  });

  it("gives back a server's key that the import dropped", async () => {
    const here = await full();
    const file = JSON.parse((await here.engine.exportSettings({ groups: ["integrations"] })).text);
    file.groups.integrations.servers = [];
    const keys = here.keys();
    await bring(here, JSON.stringify(file), { mode: "overwrite" });
    expect(here.sealed("mcpSecrets")).toBeUndefined();
    await here.engine.undoSettingsImport();
    expect(here.keys()).toEqual(keys);
    expect(here.engine.getState().integrations.servers.filter((s) => ["docs", "wiki"].includes(s.name))).toHaveLength(2);
  });
});
