/**
 * The phone's connection (src/renderer/src/web/connection.ts) against ARIA's real server over HTTPS on loopback: what the
 * window gets from IPC for free has to hold over a network that comes and goes.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LanAccess, type ActionTable, type LanCertificates, type LanStored } from "@aria/core";
import { ACTION_NAMES, type ActionName, type EngineEvent } from "@aria/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PcConnection, type LinkState } from "../src/renderer/src/web/connection";
import { deviceName } from "../src/renderer/src/web/Pair";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 400 && !check(); i++) await sleep(10);
  expect(check(), what).toBe(true);
};
const status = (model: string): EngineEvent => ({ type: "status", status: { state: "ready", model } });
const models = (events: EngineEvent[]) => events.flatMap((e) => (e.type === "status" ? [e.status.model] : []));

describe("a device's connection to the PC", () => {
  let webRoot: string;
  let stored: LanStored;
  let certificates: LanCertificates | undefined;
  let port = 0;
  let lan: LanAccess;
  let answers: Partial<Record<ActionName, (input: unknown) => unknown>>;
  let ran: ActionName[];
  let connections: PcConnection[];
  let rejectUnauthorized: string | undefined;
  /** What the network does to a request; undefined lets it through. */
  let network: ((url: string) => "lost" | "answer lost" | undefined) | undefined;

  const run = async (): Promise<LanAccess> => {
    const table = Object.fromEntries(
      ACTION_NAMES.map((name) => {
        const level = name === "resetPrompt" ? "sensitive" : name === "getState" ? "look" : "act";
        return [name, { fixedLevel: level, level: () => level, run: (input: unknown) => (ran.push(name), answers[name]?.(input)) }];
      }),
    ) as unknown as ActionTable;
    const made = new LanAccess({
      settings: { read: () => stored, write: (next) => void (stored = next) },
      secrets: { read: () => certificates, write: (next) => void (certificates = next) },
      actions: () => table,
      webRoot,
      port,
      emit: () => {},
      watched: () => {},
      log: () => undefined,
      addresses: () => [{ address: "127.0.0.1", adapter: "Wi-Fi" }],
      hostname: "my-pc",
      allowOwnAddress: true,
    });
    await made.start();
    port = Number(new URL(made.state().addresses[0]!).port);
    return made;
  };
  const raw = (route: string, body: unknown) => fetch(`https://127.0.0.1:${port}/api/${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<Record<string, string>>);
  const pair = async () => {
    lan.openPairing();
    const { request } = await raw("pair", { code: lan.state().pairing!.shortCode, name: "Phone" });
    lan.decidePairing(lan.state().pairing!.request!.id, true, "full");
    return (await raw("claim", { request })).token!;
  };
  const connect = async (askPin: (c: PcConnection) => Promise<boolean> = async () => false) => {
    const events: EngineEvent[] = [];
    const links: LinkState[] = [];
    let resets = 0;
    const connection: PcConnection = new PcConnection({
      token: await pair(),
      fetch: async (input, init) => {
        const fate = network?.(String(input));
        if (fate === "lost") throw new TypeError("network");
        const response = await fetch(`https://127.0.0.1:${port}${String(input)}`, init);
        if (fate === "answer lost") throw new TypeError("network");
        return response;
      },
      onLink: (state) => links.push(state),
      onReset: () => void resets++,
      askPin: () => askPin(connection),
      visible: () => true,
      waitMs: 600,
    });
    connections.push(connection);
    connection.onEvent((event) => events.push(event));
    connection.start();
    await until(() => links.at(-1) === "online", "online");
    return { connection, events, links, resets: () => resets };
  };

  beforeEach(async () => {
    // The certificate is checked in core's lan.test.ts; Node's fetch has no way to be given its authority.
    rejectUnauthorized = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    webRoot = mkdtempSync(path.join(os.tmpdir(), "aria-web-"));
    writeFileSync(path.join(webRoot, "web.html"), "");
    stored = { enabled: true, devices: [] };
    certificates = undefined;
    port = 0;
    answers = {};
    ran = [];
    connections = [];
    network = undefined;
    lan = await run();
  });
  afterEach(async () => {
    for (const connection of connections) connection.stop();
    await lan.stop();
    rmSync(webRoot, { recursive: true, force: true });
    if (rejectUnauthorized === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = rejectUnauthorized;
  });

  it("gives an answer only after the events that came before it", async () => {
    const { connection, events } = await connect();
    for (let i = 0; i < 50; i++) {
      answers.getState = () => {
        lan.publish(status(`m${i}`));
        return i;
      };
      expect(await connection.call("getState")).toBe(i);
      expect(models(events).at(-1)).toBe(`m${i}`);
    }
  });

  it("passes on why an action failed", async () => {
    const { connection } = await connect();
    answers.cancelTask = () => {
      throw new Error("That task is gone.");
    };
    await expect(connection.call("cancelTask", { taskId: "t" })).rejects.toThrow("That task is gone.");
  });

  it("does something once when its answer gets lost", async () => {
    const { connection } = await connect();
    answers.startTask = () => "started";
    let losses = 2;
    network = (url) => (url.includes("startTask") && losses-- > 0 ? "answer lost" : undefined);
    expect(await connection.call("startTask", {})).toBe("started");
    expect(ran.filter((name) => name === "startTask")).toHaveLength(1);
  });

  it("gets what it missed when the connection was cut, each event once and in order", async () => {
    const { events, links, resets } = await connect();
    lan.publish(status("before"));
    await until(() => models(events).includes("before"), "the first event");
    // Every way in is closed, and the open stream is cut: the PC's Wi-Fi went.
    network = () => "lost";
    const cut = (lan as unknown as { server: { pages: Map<string, { close(): void }> } }).server.pages;
    for (const page of [...cut.values()]) page.close();
    await until(() => links.at(-1) === "offline", "offline");
    lan.publish(status("while away 1"));
    lan.publish(status("while away 2"));
    await sleep(300);
    expect(models(events)).toEqual(["before"]);
    network = undefined;
    await until(() => links.at(-1) === "online", "online again");
    lan.publish(status("after"));
    await until(() => models(events).includes("after"), "the last event");
    expect(models(events)).toEqual(["before", "while away 1", "while away 2", "after"]);
    expect(resets()).toBe(0);
  });

  it("reads everything again when ARIA was started again", async () => {
    const { links, resets, connection } = await connect();
    await lan.stop();
    await until(() => links.at(-1) === "offline", "offline");
    lan = await run();
    await until(() => links.at(-1) === "online", "online again");
    expect(resets()).toBe(1);
    answers.getState = () => "new";
    expect(await connection.call("getState")).toBe("new");
  });

  it("keeps a chat message until it can go, and tells you about a tap that can't", async () => {
    const { connection } = await connect();
    network = () => "lost";
    const message = connection.call("sendMessage", { text: "hi" });
    const tap = connection.call("decidePermission", {}).then(
      () => "done",
      (error: Error) => error.message,
    );
    expect(await tap).toBe("No connection to your PC. Try again when it's back.");
    expect(ran).toEqual([]);
    network = undefined;
    await message;
    expect(ran).toEqual(["sendMessage"]);
  });

  it("asks for the PIN and goes on with the same change, or leaves it", async () => {
    lan.setPin("123456");
    let give = false;
    const { connection } = await connect(async (c) => give && (await c.givePin("123456")) === "right");
    await expect(connection.call("resetPrompt", {})).rejects.toThrow("this needs your PIN");
    expect(ran).toEqual([]);
    give = true;
    await connection.call("resetPrompt", {});
    expect(ran).toEqual(["resetPrompt"]);
  });

  it("knows at once that the device was removed", async () => {
    const { connection, links } = await connect();
    lan.remove(lan.state().devices[0]!.id);
    await until(() => links.at(-1) === "unpaired", "unpaired");
    await expect(connection.call("getState")).rejects.toThrow("isn't connected to ARIA anymore");
  });
});

describe("a device's name to start with", () => {
  it.each([
    ["Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36", "Pixel 9"],
    ["Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36", "Android phone"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15", "iPhone"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/146.0.0.0 Safari/537.36", "Windows PC"],
    ["something else", "My device"],
  ])("%s", (agent, name) => expect(deviceName(agent)).toBe(name));
});
