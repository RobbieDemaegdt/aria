/** ARIA as a service for a spec (ui-service.spec.ts): the real one from apps/server in plain Node, with the scripted runtime, on loopback. */
import path from "node:path";
import { DownloadError, type FakeRuntime } from "@aria/core";
import { createService } from "../../server/src/service.ts";
import { fakeRuntime } from "../src/main/fake-runtime.ts";
import { fakeUpdateFetch } from "../src/main/fake-update.ts";

// Copilot isn't signed in when it starts, and is by the time you reconnect.
const runtime = fakeRuntime("ui-offline") as FakeRuntime;
runtime.signInScripts.set("Work IQ Mail", { url: "https://login.example.invalid/authorize?client_id=aria", comesBack: true });

// A newer version on a made-up GitHub. The first time the server goes back from it, as it says when it starts again. The second time the
// spec starts the newer one.
const { E2E_UPDATE: newer, E2E_PORT, E2E_FAILED } = process.env;
let asked = 0;
const updates = newer
  ? {
      updates: {
        updateCheckFetch: fakeUpdateFetch([newer], undefined, "server-x64"),
        updatePackage: "server-x64" as const,
        updateInstaller: {
          fetch: fakeUpdateFetch([newer], undefined, "server-x64"),
          dir: path.join(process.env.STATE_DIRECTORY!, "data", "update"),
          launch: async (_file: string, version: string) => {
            if (asked++ === 0) throw new DownloadError("This version needs something the server doesn't have yet.");
            console.log(`asked for ${version}`);
          },
        },
        ...(E2E_FAILED ? { updateFailed: { version: newer, reason: E2E_FAILED } } : {}),
      },
    }
  : {};

const service = createService({
  ...updates,
  env: process.env,
  webRoot: path.resolve(import.meta.dirname, "../out/renderer"),
  scripted: runtime,
  lan: { addresses: () => [{ address: "127.0.0.1", adapter: "wg0" }], allowOwnAddress: true, port: Number(E2E_PORT ?? 0) },
});
await service.start();
process.on("SIGTERM", () => void service.stop().finally(() => process.exit(0)));
console.log("ready");
