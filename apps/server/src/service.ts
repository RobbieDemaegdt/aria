/**
 * ARIA as a service (docs/linux-plan.md, Phase F): the engine and the server for your devices, without a window, started by systemd. What
 * it's made of is packages/host, as for the app. Here is what only a service has.
 */
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromAnotherUser, ghAccounts, ghToken, ghTokenForUser, type AgentRuntime, type EngineOptions, type FetchLike, type PcAddress } from "@aria/core";
import { createHost, dropDevSwitches, githubOptions, isTestRun, ownRepo } from "@aria/host";
import { PACKAGED, VERSION } from "./build.ts";
import { ControlServer } from "./control.ts";
import { serviceKey } from "./key.ts";
import { places, serviceIdentity } from "./places.ts";
import { serviceShell } from "./shell.ts";
import { tellSystemd } from "./systemd.ts";
import { updateOptions } from "./update.ts";

/**
 * Node's own requests, by the rules GitHub's code counts on (the app's github-fetch.ts): a redirect comes back instead of being followed,
 * no cookies and nothing from a cache. `HTTPS_PROXY` counts when `NODE_USE_ENV_PROXY` says so, which the service's unit does.
 */
export const plainFetch: FetchLike = (input, init) => fetch(input, { ...init, redirect: "manual", credentials: "omit", cache: "no-store" });

export interface ServiceOptions {
  env: NodeJS.ProcessEnv;
  /** The built page (apps/desktop). */
  webRoot: string;
  /** For tests: a scripted runtime, and addresses of this PC's loopback in place of a network. */
  scripted?: AgentRuntime;
  lan?: { addresses: () => PcAddress[]; allowOwnAddress?: boolean; port: number };
  updates?: Pick<EngineOptions, "updateCheckFetch" | "updateInstaller" | "updatePackage" | "updateFailed">;
}

export interface Service {
  host: ReturnType<typeof createHost>;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createService({ env, webRoot, scripted, lan, updates }: ServiceOptions): Service {
  const identity = serviceIdentity(VERSION);
  const at = places(env, identity.name);
  // Yours alone, and so is whatever ARIA and its tasks make from here on.
  process.umask(0o077);
  for (const dir of [at.data, at.projects, at.worktrees, path.dirname(at.socket)]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(at.data, 0o700);
  const key = serviceKey(at.key, PACKAGED ? undefined : at.data);
  if (key.problem) console.error(`${key.problem} ARIA keeps no keys or tokens, and lets no other device in, until it has one.`);

  const testRun = isTestRun({ packaged: PACKAGED, env });
  const uid = process.getuid?.();
  const host = createHost({
    kind: "service",
    appVersion: VERSION,
    edition: identity.edition,
    productName: identity.productName,
    dataDir: at.data,
    cipher: key.cipher,
    github: githubOptions({
      testRun,
      testServer: env.ARIA_FAKE_GITHUB,
      testPushRoot: env.ARIA_FAKE_PUSH_ROOT,
      testLogHost: env.ARIA_FAKE_LOG_HOST,
      ghToken: () => ghToken(),
      ghAccounts: () => ghAccounts(),
      ghTokenForUser: () => ghTokenForUser(),
      fetch: plainFetch,
    }),
    scripted,
    shell: () => serviceShell(identity.name),
    // Your devices get what happens by themselves, and ARIA's own log has what's worth keeping. Nobody watches a journal.
    onEvent: () => undefined,
    lan: {
      webRoot,
      port: identity.port,
      choosesNetworks: true,
      command: identity.name,
      // Avahi says a server's name on the network, and many servers don't have it.
      answersToName: () => existsSync("/run/avahi-daemon/pid"),
      // Somebody at this machine who isn't ARIA's own user: a task always is.
      ...(uid === undefined ? {} : { fromYou: (ends) => fromAnotherUser(ends, { uid }) }),
      ...lan,
    },
    engine: {
      worktreeRoot: at.worktrees,
      projectRoots: [at.projects],
      excludePaths: PACKAGED ? [] : ownRepo(path.dirname(fileURLToPath(import.meta.url))),
      trackerLinkFetch: plainFetch,
      // From its source there's no version to compare with.
      ...(PACKAGED ? updateOptions({ dir: path.join(at.data, "update"), command: identity.name, fetch: plainFetch }) : {}),
      ...updates,
    },
    env,
    warn: (message) => console.warn(message),
  });

  const startedAt = Date.now();
  const control = new ControlServer({
    file: at.socket,
    about: () => ({ productName: identity.productName, version: VERSION, pid: process.pid, startedAt, ready: host.engine.isOpen(), ...(key.problem ? { keyProblem: key.problem } : {}) }),
    actions: () => host.actions,
    certificate: () => host.lan.certificate(),
  });
  return {
    host,
    async start() {
      await control.listen();
      await host.start();
      console.log(`${identity.productName} ${VERSION} runs. Its log is in ${path.join(at.data, "logs")}`);
    },
    async stop() {
      // The terminal first: nothing new comes in while the tasks end.
      await control.close();
      await host.stop();
    },
  };
}

/** The program systemd starts. */
export async function main(): Promise<void> {
  dropDevSwitches(PACKAGED, process.env);
  // As in the app: what one part of ARIA forgot to catch is said, and the rest goes on.
  process.on("unhandledRejection", (reason) => console.error("Something failed that nothing waited for:", reason));
  const here = path.dirname(fileURLToPath(import.meta.url));
  const service = createService({ env: process.env, webRoot: PACKAGED ? path.join(here, "web") : path.join(here, "../../desktop/out/renderer") });

  let stopping = false;
  const stop = (code: number): void => {
    if (stopping) return;
    stopping = true;
    void tellSystemd(process.env, "STOPPING=1")
      .then(() => service.stop())
      .catch((error: unknown) => console.error("ARIA didn't stop in order:", error))
      .finally(() => process.exit(code));
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => stop(0));

  // The PC was asleep, or its clock jumped: what's due is looked at now. (The app hears it from the system.)
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - last > 90_000) service.host.engine.systemResumed();
    last = now;
  }, 30_000).unref();

  try {
    await service.start();
    await tellSystemd(process.env, "READY=1", "STATUS=Running");
  } catch (error) {
    if (stopping) return;
    console.error(`ARIA couldn't start: ${error instanceof Error ? error.message : String(error)}`);
    stop(1);
  }
}
