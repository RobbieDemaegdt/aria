/** ARIA as a service for a spec (ui-service.spec.ts): the real one from apps/server in plain Node, with the scripted runtime, on loopback. */
import path from "node:path";
import type { FakeRuntime } from "@aria/core";
import { createService } from "../../server/src/service.ts";
import { fakeRuntime } from "../src/main/fake-runtime.ts";

// Copilot isn't signed in when it starts, and is by the time you reconnect.
const runtime = fakeRuntime("ui-offline") as FakeRuntime;
runtime.signInScripts.set("Work IQ Mail", { url: "https://login.example.invalid/authorize?client_id=aria", comesBack: true });

const service = createService({
  env: process.env,
  webRoot: path.resolve(import.meta.dirname, "../out/renderer"),
  scripted: runtime,
  lan: { addresses: () => [{ address: "127.0.0.1", adapter: "wg0" }], allowOwnAddress: true, port: 0 },
});
await service.start();
process.on("SIGTERM", () => void service.stop().finally(() => process.exit(0)));
console.log("ready");
