/** What's different when ARIA is a service on a server (docs/linux-plan.md, Phase F): its networks, its own machine, the sandbox and the time. */
import { mkdtempSync, rmSync } from "node:fs";
import https from "node:https";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import type { EngineEvent } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import type { ActionTable } from "../src/api/actions.ts";
import { AriaEngine } from "../src/engine.ts";
import type { EngineOptions } from "../src/engine-options.ts";
import type { LanStored } from "../src/lan/devices.ts";
import { LanAccess } from "../src/lan/lan.ts";
import { offeredNetworks, type PcAddress } from "../src/lan/network.ts";
import { connectionUser, fromAnotherUser } from "../src/lan/own-machine.ts";
import { Pairing } from "../src/lan/pairing.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { liveIn } from "../src/util/time-zone.ts";
import { commitFile, makeRepo, waitMs } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((engine) => engine.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  liveIn(undefined);
});

async function until(check: () => boolean, ms = 5_000): Promise<void> {
  const end = Date.now() + waitMs(ms);
  while (!check()) {
    if (Date.now() > end) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("whose connection it is", () => {
  // As Linux writes them: 10.8.0.1:50000 to 10.8.0.1:47800.
  const head = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";
  const line = (local: string, remote: string, state: string, uid: number) => `   4: ${local} ${remote} ${state} 00000000:00000000 00:00000000 00000000  ${uid}        0 41552 1 0000 20 4 30 10 -1`;
  const ends = { remoteAddress: "10.8.0.1", remotePort: 50_000, localAddress: "10.8.0.1", localPort: 47_800 };
  const [theirs, ours] = ["0100080A:C350", "0100080A:BAB8"];
  const machine = (tcp: string[], more: Record<string, string> = {}) => (file: string) => {
    const files: Record<string, string> = { "/proc/net/tcp": [head, ...tcp].join("\n"), "/proc/net/tcp6": head, "/etc/passwd": "root:x:0:0::/root:/bin/sh\naria:x:990:990::/var/lib/aria:/bin/sh\nsam:x:1000:1000::/home/sam:/bin/bash\n", ...more };
    if (files[file] === undefined) throw new Error(`ENOENT: ${file}`);
    return files[file];
  };

  it("is read from their end of it", () => {
    // The server's own end has ARIA's user.
    const read = machine([line(ours, theirs, "01", 990), line(theirs, ours, "01", 1000)]);
    expect(connectionUser(ends, read)).toBe(1000);
    expect(fromAnotherUser(ends, { uid: 990, read })).toBe(true);
    expect(connectionUser({ ...ends, remotePort: 50_001 }, read)).toBeUndefined();
    const six = machine([], { "/proc/net/tcp6": [head, line(`0000000000000000FFFF0000${theirs}`, `0000000000000000FFFF0000${ours}`, "01", 1000)].join("\n") });
    expect(connectionUser({ ...ends, remoteAddress: "::ffff:10.8.0.1" }, six)).toBe(1000);
  });

  it("is refused when it's ARIA's own user, a user inside its containers, or nobody can tell", () => {
    const refused = (read: (file: string) => string) => expect(fromAnotherUser(ends, { uid: 990, read })).toBe(false);
    refused(machine([line(theirs, ours, "01", 990)]));
    refused(machine([line(theirs, ours, "01", 200_005)], { "/etc/subuid": "sam:100000:65536\naria:165536:65536\n" }));
    // Closed on their side, Linux says it's root's.
    refused(machine([line(theirs, ours, "04", 0)]));
    refused(machine([]));
    refused(() => {
      throw new Error("no /proc");
    });
    // Somebody else's container is somebody else.
    expect(fromAnotherUser(ends, { uid: 990, read: machine([line(theirs, ours, "01", 100_005)], { "/etc/subuid": "sam:100000:65536\naria:165536:65536\n" }) })).toBe(true);
  });

  it.runIf(process.platform === "linux")("is right for a real connection", async () => {
    const met: Socket[] = [];
    const server = createServer((socket) => met.push(socket));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const client = connect((server.address() as AddressInfo).port, "127.0.0.1");
    await until(() => met.length === 1);
    const me = process.getuid!();
    expect(fromAnotherUser(met[0]!, { uid: me })).toBe(false);
    expect(fromAnotherUser(met[0]!, { uid: me + 1 })).toBe(true);
    client.destroy();
    server.close();
  });
});

describe("a server's networks", () => {
  const machine: PcAddress[] = [
    { address: "192.168.1.5", adapter: "eth0" },
    { address: "172.17.0.1", adapter: "docker0" },
    { address: "172.18.0.1", adapter: "br-3f2a" },
    { address: "10.8.0.1", adapter: "wg0" },
  ];

  it("are offered with your VPN first, and without the ones only its containers are on", () => {
    expect(offeredNetworks(machine).map((network) => network.adapter)).toEqual(["wg0", "eth0"]);
  });

  /** On this PC's loopback in place of the networks, each with a name. */
  async function access(over: Partial<ConstructorParameters<typeof LanAccess>[0]> = {}) {
    let kept: LanStored = { enabled: false, devices: [] };
    let addresses: PcAddress[] = [{ address: "127.0.0.1", adapter: "wg0" }, { address: "127.0.0.2", adapter: "docker0" }];
    const lan = new LanAccess({
      settings: { read: () => kept, write: (next) => void (kept = next) },
      secrets: { read: () => undefined, write: () => undefined },
      actions: () => ({}) as ActionTable,
      webRoot: os.tmpdir(),
      port: 0,
      emit: () => undefined,
      watched: () => undefined,
      log: () => undefined,
      addresses: () => addresses,
      choosesNetworks: true,
      hostname: "server",
      ...over,
    });
    await lan.start();
    return { lan, now: (next: PcAddress[]) => (addresses = next) };
  }

  it("aren't answered on until you choose one", async () => {
    const { lan, now } = await access();
    expect(lan.state().networks).toEqual([{ name: "wg0", address: "127.0.0.1", chosen: false }]);
    expect(await lan.set({ enabled: true })).toMatchObject({ addresses: [], problem: expect.stringContaining("sudo aria listen") });
    const on = await lan.set({ networks: ["wg0"] });
    expect(on.networks).toEqual([{ name: "wg0", address: "127.0.0.1", chosen: true }]);
    expect(on.addresses[0]).toMatch(/^https:\/\/127\.0\.0\.1:/);
    // It goes down, and it's still what you chose.
    now([]);
    expect(await lan.set({})).toMatchObject({ addresses: [], problem: expect.stringContaining("wg0 isn't there now"), networks: [{ name: "wg0", chosen: true }] });
    await lan.stop();
  });

  it("aren't for a PC to choose, which answers on every private one", async () => {
    const { lan } = await access({ choosesNetworks: false });
    expect(lan.state()).not.toHaveProperty("networks");
    await expect(lan.set({ networks: ["wg0"] })).rejects.toThrow("every private network");
    await lan.stop();
  });

  it("let in this machine's own people, and never without knowing that it's them", async () => {
    const asked: Array<number | undefined> = [];
    let yours = true;
    const { lan } = await access({
      fromYou: (ends) => {
        asked.push(ends.remotePort);
        return yours;
      },
    });
    const { addresses } = await lan.set({ enabled: true, networks: ["wg0"] });
    const port = Number(new URL(addresses[0]!).port);
    /** Whether the server keeps the connection. */
    const kept = () =>
      new Promise<boolean>((resolve) => {
        const socket = connect(port, "127.0.0.1");
        socket.on("error", () => resolve(false)).on("close", () => resolve(false));
        setTimeout(() => {
          resolve(true);
          socket.destroy();
        }, waitMs(150));
      });
    expect(await kept()).toBe(true);
    expect(asked).toEqual([expect.any(Number)]);
    yours = false;
    expect(await kept()).toBe(false);
    await lan.stop();
  });

  it("let nobody in who came by one you didn't choose, though Linux takes them for the same address", async () => {
    const asked: string[] = [];
    let from: string | undefined = "127.0.0.1";
    const { lan } = await access({
      fromYou: () => true,
      routedFrom: async (remote) => {
        asked.push(remote);
        // It may take a moment, and what they say meanwhile isn't lost.
        await new Promise((resolve) => setTimeout(resolve, 30));
        return from;
      },
    });
    const { addresses } = await lan.set({ enabled: true, networks: ["wg0"] });
    const port = Number(new URL(addresses[0]!).port);
    /** The certificate is what a server says first. */
    const knock = () =>
      new Promise<string>((resolve) => {
        https
          .get({ host: "127.0.0.1", port, path: "/aria-ca.crt", rejectUnauthorized: false, agent: false }, (res) => (res.resume(), resolve(String(res.statusCode))))
          .on("error", () => resolve("nothing"));
      });
    expect(await knock()).toBe("200");
    // docker0's own address: they're in a container.
    from = "127.0.0.2";
    expect(await knock()).toBe("nothing");
    // No way back to them that this machine knows.
    from = undefined;
    expect(await knock()).toBe("nothing");
    from = "127.0.0.1";
    expect(await Promise.all([knock(), knock(), knock()])).toEqual(["200", "200", "200"]);
    expect(new Set(asked)).toEqual(new Set(["127.0.0.1"]));
    await lan.stop();
  });
});

describe("a service", () => {
  function setup(options: Partial<EngineOptions> = {}) {
    const base = mkdtempSync(path.join(os.tmpdir(), "aria-service-"));
    temps.push(base);
    const projects = path.join(base, "projects");
    commitFile(makeRepo(projects, "Moonrise"), "README.md", "# Moonrise\n", "Initial commit");
    const runtime = new FakeRuntime();
    const events: EngineEvent[] = [];
    const make = () => {
      const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime, host: "service", projectRoots: [projects], resumeSettleMs: 10, worktreeRoot: path.join(base, "wt"), taskSettleMs: 20, autopilotGraceMs: 150, ...options });
      engine.onEvent((event) => events.push(event));
      engines.push(engine);
      return engine;
    };
    return { make, runtime, events };
  }
  const run = async (engine: AriaEngine) => {
    const { id } = await engine.startTask({ repoId: engine.getState().projects[0]!.id, brief: "Look around" });
    const task = () => engine.getState().tasks.find((t) => t.id === id)!;
    await until(() => ["done", "failed"].includes(task().state));
    return task();
  };

  it("starts no task when the sandbox doesn't work, and says why; a PC does", async () => {
    const server = setup();
    server.runtime.sandboxSupported = false;
    const engine = server.make();
    await engine.start();
    const task = await run(engine);
    expect(task).toMatchObject({ state: "failed" });
    expect(JSON.stringify(task)).toContain("On a server tasks only run in the sandbox");
    expect(server.runtime.workers.size).toBe(0);
    expect(engine.getState().policy.sandbox).toMatchObject({ supported: false, required: true });
    const doctor = await engine.runDoctor();
    expect(doctor.checks.find((check) => check.id === "sandbox")).toMatchObject({ category: "required", status: "error", summary: expect.stringContaining("Tasks don't start") });

    const pc = setup({ host: "desktop" });
    pc.runtime.sandboxSupported = false;
    pc.runtime.workerScripts.push({ steps: [{ complete: "Looked." }] });
    const app = pc.make();
    await app.start();
    expect(await run(app)).toMatchObject({ state: "done", sandboxed: false });
  });

  it("runs a project's tasks without the sandbox when you turned it off for that project", async () => {
    const { make, runtime } = setup();
    runtime.sandboxSupported = false;
    runtime.workerScripts.push({ steps: [{ complete: "Looked." }] });
    const engine = make();
    await engine.start();
    const repoId = engine.getState().projects[0]!.id;
    expect(() => engine.setProjectSandbox({ repoId, profile: "off" })).toThrow("needs your confirmation");
    engine.setProjectSandbox({ repoId, profile: "off", confirm: true });
    expect(await run(engine)).toMatchObject({ state: "done", sandboxed: false });
  });

  it("lives in the time zone you say, also after a restart, and its routines with it", async () => {
    const { make } = setup();
    const before = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const first = make();
    await first.start();
    expect(first.getState().pc?.timeZone).toEqual({ name: before, chosen: false });
    const next = () => first.getState().routines!.find((routine) => routine.enabled && routine.nextRunAt !== undefined)?.nextRunAt;
    first.setTimeZone("Asia/Tokyo");
    expect(first.getState().pc?.timeZone).toEqual({ name: "Asia/Tokyo", chosen: true });
    expect(new Date(0).getHours()).toBe(9);
    const tokyo = next();
    first.setTimeZone("America/New_York");
    expect(new Date(0).getHours()).toBe(19);
    if (tokyo !== undefined) expect(next()).not.toBe(tokyo);
    expect(() => first.setTimeZone("Mars/Olympus")).toThrow("isn't a time zone");
    await first.stop();
    liveIn(undefined);

    const second = make();
    await second.start();
    expect(second.getState().pc?.timeZone).toEqual({ name: "America/New_York", chosen: true });
    second.setTimeZone(null);
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(before);
    expect(() => setup({ host: "desktop" }).make().setTimeZone("Asia/Tokyo")).toThrow("this PC's own");
  });

  it("hears a new device's time zone, when it's one", () => {
    const pairing = new Pairing(Date.now, () => undefined);
    const ask = (zone: string | undefined) => {
      pairing.open();
      pairing.ask(pairing.view(() => [])!.shortCode, "Phone", zone);
      return pairing.view(() => [])!.request;
    };
    expect(ask("Europe/Brussels")).toMatchObject({ name: "Phone", timeZone: "Europe/Brussels" });
    for (const no of [undefined, "", "Mars/Olympus", "Europe/Brussels\u001b[2J"]) expect(ask(no), String(no)).not.toHaveProperty("timeZone");
  });
});
