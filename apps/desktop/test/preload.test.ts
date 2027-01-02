/** What the two preload scripts put on the page, and what goes over IPC from there (src/preload). */
import { APP_SHELL_CHANNELS, CHANNELS } from "@aria/protocol/channels";
import type { AppShell, AriaApi, InApp } from "@aria/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IN_APP_CHANNELS, KEPT_BY_THE_APP } from "../src/shared/in-app-channels.ts";

const electron = vi.hoisted(() => {
  const exposed: Record<string, unknown> = {};
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    exposed,
    listeners,
    contextBridge: { exposeInMainWorld: (name: string, value: unknown) => void (exposed[name] = value) },
    ipcRenderer: {
      invoke: vi.fn(async (..._args: unknown[]) => "answer"),
      send: vi.fn(),
      on: (channel: string, listener: (...args: unknown[]) => void) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel)!.add(listener);
      },
      removeListener: (channel: string, listener: (...args: unknown[]) => void) => void listeners.get(channel)?.delete(listener),
    },
    webUtils: { getPathForFile: vi.fn((_file: unknown) => "/home/me/notes.txt") },
    /** What the main process sends the page. */
    send: (channel: string, payload?: unknown) => listeners.get(channel)?.forEach((listener) => listener({}, payload)),
  };
});
vi.mock("electron", () => electron);

const argv = process.argv;
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  electron.listeners.clear();
  for (const name of Object.keys(electron.exposed)) delete electron.exposed[name];
});
afterEach(() => {
  process.argv = argv;
  vi.unstubAllGlobals();
});

describe("the app's own preload", () => {
  const load = async () => {
    await import("../src/preload/index.ts");
    return { aria: electron.exposed.aria as AriaApi, shell: electron.exposed.ariaApp as AppShell };
  };

  it("asks the main process on the action's channel, with its input", async () => {
    const { aria } = await load();
    await expect(aria.getState()).resolves.toBe("answer");
    await aria.cancelTask("task-1");
    expect(electron.ipcRenderer.invoke.mock.calls).toEqual([
      [CHANNELS.getState, undefined],
      [CHANNELS.cancelTask, { taskId: "task-1" }],
    ]);
  });

  it("gives a file's path, and nothing for one that has none", async () => {
    const { aria } = await load();
    const path = aria.getPathForFile!;
    const file = {} as Parameters<typeof path>[0];
    expect(path(file)).toBe("/home/me/notes.txt");
    electron.webUtils.getPathForFile.mockImplementationOnce(() => {
      throw new Error("not a file from disk");
    });
    expect(path(file)).toBe("");
  });

  it("passes on what the engine says, until the page stops listening", async () => {
    const { aria } = await load();
    const heard: unknown[] = [];
    const stop = aria.onEvent((event) => heard.push(event));
    electron.send(CHANNELS.event, { type: "first" });
    stop();
    electron.send(CHANNELS.event, { type: "second" });
    expect(heard).toEqual([{ type: "first" }]);
  });

  it("gives the page the app around it: its state, what to do, and when it changes", async () => {
    const { shell } = await load();
    await shell.state();
    await shell.do({ type: "show" } as unknown as Parameters<AppShell["do"]>[0]);
    expect(electron.ipcRenderer.invoke.mock.calls).toEqual([[APP_SHELL_CHANNELS.state], [APP_SHELL_CHANNELS.do, { type: "show" }]]);

    const states: unknown[] = [];
    let closed = 0;
    const stopState = shell.onState((state) => states.push(state));
    const stopQuick = shell.onCloseQuick(() => closed++);
    electron.send(APP_SHELL_CHANNELS.changed, { at: 1 });
    electron.send(APP_SHELL_CHANNELS.closeQuick);
    stopState();
    stopQuick();
    electron.send(APP_SHELL_CHANNELS.changed, { at: 2 });
    electron.send(APP_SHELL_CHANNELS.closeQuick);
    expect(states).toEqual([{ at: 1 }]);
    expect(closed).toBe(1);
  });

  it("says there's a fake microphone only when a test started it with one", async () => {
    await load();
    expect(Object.keys(electron.exposed).sort()).toEqual(["aria", "ariaApp"]);
    vi.resetModules();
    process.argv = [...argv, "--aria-fake-mic"];
    await load();
    expect(electron.exposed.ariaTestMic).toBe(true);
  });
});

describe("the preload of an ARIA elsewhere", () => {
  const storage = (setItem: (key: string, value: string) => void) => vi.stubGlobal("localStorage", { setItem });
  const load = async () => {
    await import("../src/preload/elsewhere.ts");
    return electron.exposed.ariaInApp as InApp;
  };

  it("puts only the bridge on the page, and a word where its key would be", async () => {
    const kept = new Map<string, string>();
    storage((key, value) => void kept.set(key, value));
    await load();
    expect(Object.keys(electron.exposed)).toEqual(["ariaInApp"]);
    expect([...kept]).toEqual([["aria.token", KEPT_BY_THE_APP]]);
  });

  it("carries messages both ways, until the page stops listening", async () => {
    storage(() => undefined);
    const app = await load();
    app.say({ type: "hello" } as unknown as Parameters<InApp["say"]>[0]);
    expect(electron.ipcRenderer.send).toHaveBeenCalledWith(IN_APP_CHANNELS.say, { type: "hello" });

    const heard: unknown[] = [];
    const stop = app.hear((message) => heard.push(message));
    electron.send(IN_APP_CHANNELS.hear, { n: 1 });
    stop();
    electron.send(IN_APP_CHANNELS.hear, { n: 2 });
    expect(heard).toEqual([{ n: 1 }]);
  });

  it("still gives the bridge to a page without storage", async () => {
    storage(() => {
      throw new Error("no storage here");
    });
    await expect(load()).resolves.toMatchObject({ v: 1 });
  });
});
