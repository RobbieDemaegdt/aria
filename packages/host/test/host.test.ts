/**
 * A whole ARIA without a window, in plain Node, as a service has it (docs/linux-plan.md, Phase E): the engine, your keys, a phone over real
 * HTTPS on this PC's loopback, and whether you're there. The app's own tests are its UI specs.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aesCipher, FakeRuntime, newKey, type SecretCipher, type Shell } from "@aria/core";
import type { AppState, EngineEvent } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { createHost, type AriaHost, type AriaHostOptions } from "../src/index.ts";

const temps: string[] = [];
const hosts: AriaHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** No screen: whoever asks for one is told so. */
const noScreen = new Proxy({} as Shell, {
  get: (_target, name) => () => {
    throw new Error(`${String(name)} needs a screen.`);
  },
});

function setup() {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-host-"));
  temps.push(base);
  const webRoot = path.join(base, "web");
  const dataDir = path.join(base, "data");
  const projects = path.join(base, "projects");
  for (const dir of [webRoot, projects]) mkdirSync(dir);
  writeFileSync(path.join(webRoot, "web.html"), "<title>ARIA</title>");
  const make = (cipher: SecretCipher, over: Partial<AriaHostOptions> = {}) => {
    const events: EngineEvent[] = [];
    const warnings: string[] = [];
    const host = createHost({
      kind: "service",
      appVersion: "1.2.3",
      edition: "stable",
      productName: "ARIA",
      dataDir,
      cipher,
      scripted: new FakeRuntime(),
      shell: () => noScreen,
      onEvent: (event) => events.push(event),
      lan: { webRoot, port: 0, addresses: () => [{ address: "127.0.0.1", adapter: "eth0" }], allowOwnAddress: true },
      env: { ARIA_PROJECT_ROOTS: projects, ARIA_WORKTREE_ROOT: path.join(base, "wt") },
      warn: (message) => warnings.push(message),
      ...over,
    });
    hosts.push(host);
    return { host, events, warnings };
  };
  return { base, dataDir, projects, make };
}

const stop = async (host: AriaHost) => {
  hosts.splice(hosts.indexOf(host), 1);
  await host.stop();
};

async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A phone on the network, which trusts this ARIA's certificate. */
function phoneOf(host: AriaHost) {
  const { hostname, port } = new URL(host.lan.state().addresses[0]!);
  const open = (where: string, { body, token }: { body?: unknown; token?: string } = {}) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const headers = {
        "x-aria-call": randomUUID(),
        "x-aria-page": "page-0001",
        ...(text === undefined ? {} : { "content-type": "application/json" }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      };
      const req = https.request({ hostname, port, path: where, method: text === undefined ? "GET" : "POST", ca: host.lan.certificate(), agent: false, headers }, resolve);
      req.on("error", reject);
      req.end(text);
    });
  const ask = async (where: string, what: { body: unknown; token?: string }) => {
    let text = "";
    for await (const chunk of await open(where, what)) text += String(chunk);
    return JSON.parse(text) as Record<string, unknown>;
  };
  return { open, ask };
}

/** Lets a phone in, from this side, as you'd do in the window or in a terminal. */
async function add(host: AriaHost, ask: ReturnType<typeof phoneOf>["ask"]): Promise<string> {
  host.lan.openPairing();
  const asked = await ask("/api/pair", { body: { code: host.lan.state().pairing!.shortCode, name: "Phone" } });
  host.lan.decidePairing(host.lan.state().pairing!.request!.id, true, "full");
  return (await ask("/api/claim", { body: { request: asked.request } })).token as string;
}

describe("an ARIA without a window", () => {
  it("does nothing until it's started", () => {
    const { make, dataDir } = setup();
    const { host, events, warnings } = make(aesCipher(() => undefined));
    expect(host.engine.isOpen()).toBe(false);
    expect(existsSync(dataDir)).toBe(false);
    expect({ events, warnings }).toEqual({ events: [], warnings: [] });
  });

  it("starts, says what it is, and answers a phone, which gets what happens too", async () => {
    const { make, projects } = setup();
    const { host, events } = make(aesCipher(((key) => () => key)(newKey())));
    await host.start();
    expect(host.engine.getState()).toMatchObject({ status: { state: "ready" }, pc: { kind: "service" }, projectRoots: [projects] });

    await host.lan.set({ enabled: true });
    const { open, ask } = phoneOf(host);
    const token = await add(host, ask);
    const state = (await ask("/api/call/getState", { body: {}, token })).value as AppState;
    expect(state.pc).toMatchObject({ kind: "service", platform: host.engine.getState().pc!.platform });

    // Nobody looks, so you're away. A phone with ARIA open is you.
    expect(host.presence.present()).toBe(false);
    const stream = await open("/api/events", { token });
    let came = "";
    stream.on("data", (chunk) => (came += String(chunk))).on("error", () => undefined);
    await ask("/api/presence", { body: { visible: true }, token });
    await until(() => host.presence.present());

    host.engine.setAttention({ focusMode: true });
    await until(() => came.includes('"focusMode":true'));
    expect(events.some((event) => event.type === "attention")).toBe(true);
    // The code that lets another phone in is only for this side.
    host.lan.openPairing();
    const { shortCode } = host.lan.state().pairing!;
    expect(events.some((event) => event.type === "lan" && event.lan.pairing?.shortCode === shortCode)).toBe(true);
    host.engine.setAttention({ focusMode: false });
    await until(() => came.includes('"focusMode":false'));
    expect(came).toContain('"type":"lan"');
    expect(came).not.toContain(shortCode);
    stream.destroy();
    await until(() => !host.presence.present());

    // No screen, and it says so instead of doing nothing.
    await expect(async () => host.actions.pickProjectRoot.run(undefined)).rejects.toThrow("needs a screen");
  });

  it("lets a window that asks before it's started wait for its answer, instead of showing an ARIA without anything in it", async () => {
    const { make } = setup();
    const key = newKey();
    const first = make(aesCipher(() => key)).host;
    await first.start();
    await first.engine.sendMessage("Remember this one");
    await until(() => first.engine.getState().timeline.length > 0 && first.engine.getState().status.state === "ready");
    await stop(first);

    // As the app does on Linux: its window is there while the keyring is asked.
    const second = make(aesCipher(() => key)).host;
    let answer: AppState | undefined;
    const asked = Promise.resolve(second.actions.getState.run(undefined)).then((state) => (answer = state as AppState));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(answer).toBeUndefined();
    const started = second.start();
    await asked;
    expect(JSON.stringify(answer!.timeline)).toContain("Remember this one");
    await started;
  });

  it("keeps your keys encrypted with the host's key, and its certificate through a restart", async () => {
    const { make, dataDir } = setup();
    const key = newKey();
    const secret = "tk_a-secret-of-yours";
    const first = make(aesCipher(() => key)).host;
    await first.start();
    first.engine.setPhonePushSecrets({ ntfyToken: secret });
    await first.lan.set({ enabled: true });
    const certificate = first.lan.certificate();
    await stop(first);
    for (const file of readdirSync(dataDir, { recursive: true, withFileTypes: true })) {
      if (file.isFile()) expect(readFileSync(path.join(file.parentPath, file.name)).includes(secret), file.name).toBe(false);
    }

    const second = make(aesCipher(() => key)).host;
    await second.start();
    await until(() => second.lan.state().addresses.length > 0);
    expect(second.lan.certificate()).toBe(certificate);
    expect(second.engine.getState().attention.hasNtfyToken).toBe(true);
    await stop(second);
  });

  it("runs without its key, says why, and makes no other certificate, which your phone wouldn't know", async () => {
    const { make } = setup();
    let key: Buffer | undefined = newKey();
    const cipher: SecretCipher = { ...aesCipher(() => key), why: (what) => `ARIA can't ${what}: its key isn't there yet.` };
    const first = make(cipher).host;
    await first.start();
    await first.lan.set({ enabled: true });
    const certificate = first.lan.certificate();
    await stop(first);

    const kept = key;
    key = undefined;
    const second = make(cipher).host;
    await second.start();
    await until(() => second.lan.state().problem !== undefined);
    expect(second.lan.state()).toMatchObject({ problem: expect.stringContaining("its key isn't there yet"), addresses: [] });
    expect(() => second.engine.setPhonePushSecrets({ ntfyToken: "x" })).toThrow("its key isn't there yet");
    // And goes on once it's there.
    key = kept;
    await second.lan.set({});
    expect(second.lan.certificate()).toBe(certificate);
    await stop(second);
  });
});

describe("the two hosts", () => {
  const read = (dir: string) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .map((file) => ({ file, text: readFileSync(path.join(dir, file), "utf8") }));

  it("share this package, which knows nothing of Electron", () => {
    const files = read(fileURLToPath(new URL("../src", import.meta.url)));
    expect(files.length).toBeGreaterThan(5);
    for (const { file, text } of files) {
      const imports = [...text.matchAll(/(?:from|import\(?) ?"([^"]+)"/g)].map((match) => match[1]!);
      for (const name of imports) expect(name, file).toMatch(/^(?:node:|@aria\/(?:core|protocol)$|\.\/)/);
    }
  });

  it("have ARIA put together in one place: the app doesn't do it by itself", () => {
    const app = read(fileURLToPath(new URL("../../../apps/desktop/src/main", import.meta.url)));
    for (const { file, text } of app) expect(text, file).not.toMatch(/new (?:AriaEngine|LanAccess|RoutingRuntime|NativeRuntime|PresenceController)\(|\bariaActions\(/);
    expect(app.filter(({ text }) => text.includes("createHost({")).map(({ file }) => file)).toEqual(["index.ts"]);
  });
});
