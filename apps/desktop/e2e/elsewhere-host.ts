/** An ARIA on "another computer" for ui-elsewhere.spec.ts: the real host without a window, in plain Node, on loopback. The spec is at its terminal, over IPC. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { Server } from "node:net";
import path from "node:path";
import { aesCipher, newKey, type FakeRuntime } from "@aria/core";
import { createHost } from "@aria/host";
import { serviceShell } from "../../server/src/shell.ts";
import { fakeRuntime } from "../src/main/fake-runtime.ts";

const { E2E_DIR, E2E_PORT } = process.env;
const dir = E2E_DIR!;
const runtime = fakeRuntime("ui-cards") as FakeRuntime;
runtime.signInScripts.set("Work IQ Mail", { url: "https://login.example.invalid/authorize?client_id=aria", comesBack: true });
// Another computer has a "localhost" of its own, where its sign-ins wait. Here that's 127.0.0.2, so the app can wait on the same port on this one.
const OWN = "127.0.0.2";
const listen = Server.prototype.listen as (...args: unknown[]) => Server;
Server.prototype.listen = function (this: Server, ...args: unknown[]) {
  if (args[1] === "::1") {
    process.nextTick(() => this.emit("error", Object.assign(new Error("No IPv6 on this other computer."), { code: "EADDRNOTAVAIL" })));
    return this;
  }
  return listen.apply(this, args[0] === 0 && (args[1] === "127.0.0.1" || args[1] === "localhost") ? [0, OWN, ...args.slice(2)] : args);
} as typeof Server.prototype.listen;
const { get } = http;
http.get = ((url: URL, options: http.RequestOptions, answer: (response: http.IncomingMessage) => void) => get(url, { ...options, host: OWN, hostname: OWN }, answer)) as typeof http.get;

// Its secrets are readable after a restart.
const file = path.join(dir, "key");
if (!existsSync(file)) writeFileSync(file, newKey().toString("base64"));
const key = Buffer.from(readFileSync(file, "utf8"), "base64");

const host = createHost({
  kind: "service",
  appVersion: "0.9.0",
  edition: "stable",
  productName: "ARIA",
  dataDir: path.join(dir, "data"),
  cipher: aesCipher(() => key),
  scripted: runtime,
  shell: () => serviceShell("aria"),
  onEvent: () => undefined,
  lan: { webRoot: path.resolve(import.meta.dirname, "../out/renderer"), port: Number(E2E_PORT ?? 0), command: "aria", addresses: () => [{ address: "127.0.0.1", adapter: "wg0" }], allowOwnAddress: true },
  engine: { projectRoots: [path.join(dir, "projects")], worktreeRoot: path.join(dir, "wt") },
  env: process.env,
  warn: (message) => console.warn(message),
});
await host.start();

process.on("message", async ({ id, action, input }: { id: number; action: string; input: unknown }) => {
  try {
    const value = await (host.actions as unknown as Record<string, { run(input: unknown): unknown }>)[action]!.run(input);
    process.send!({ id, value });
  } catch (error) {
    process.send!({ id, error: String(error) });
  }
});
process.on("disconnect", () => void host.stop().finally(() => process.exit(0)));
process.send!({ ready: true });
