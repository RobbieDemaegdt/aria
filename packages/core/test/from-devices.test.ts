/** What ARIA does differently for another device (D110): who answered first, the PC's folders, the inspector open in two places. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TranscriptEntry } from "@aria/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Asker } from "../src/api/actions.ts";
import { Decisions } from "../src/api/decisions.ts";
import { ConductorInspector } from "../src/conductor/inspector.ts";
import { listPcFolders, pcFolder, pcProjectFolder, pcRootFolder } from "../src/memory/folders.ts";
import type { ConductorHandle } from "../src/runtime/types.ts";

const phone: Asker = { device: "Pixel 9", page: "p1" };
const tablet: Asker = { device: "Tablet", page: "p2" };

describe("two places that answer the same thing", () => {
  const gone = () => {
    throw new Error("That question was already answered.");
  };

  it("tells the second who was first, also while the first is still being done", async () => {
    const decisions = new Decisions();
    let finish = () => {};
    const first = decisions.run("q1", true, phone, () => new Promise<void>((resolve) => (finish = resolve)));
    await expect(decisions.run("q1", true, undefined, gone)).rejects.toThrow("This was answered on Pixel 9 already.");
    finish();
    await first;
    await expect(decisions.run("q1", true, tablet, gone)).rejects.toThrow("answered on Pixel 9 already");
    await decisions.run("q2", true, undefined, () => undefined);
    await expect(decisions.run("q2", true, phone, gone)).rejects.toThrow("answered on the PC already");
  });

  it("leaves an error alone when nobody else was first", async () => {
    const decisions = new Decisions();
    await expect(decisions.run("q1", true, phone, gone)).rejects.toThrow("That question was already answered.");
    // It failed there, so it isn't answered: whoever comes next gets the reason.
    await expect(decisions.run("q1", true, tablet, gone)).rejects.toThrow("That question was already answered.");
    await decisions.run("q1", true, tablet, () => undefined);
    await expect(decisions.run("q1", true, tablet, gone)).rejects.toThrow("That question was already answered.");
  });

  it("keeps the reason for a card, which can be used more than once", async () => {
    const decisions = new Decisions();
    await decisions.run("card", false, phone, () => undefined);
    await expect(
      decisions.run("card", false, undefined, () => {
        throw new Error("GitHub said no.");
      }),
    ).rejects.toThrow("GitHub said no. (Pixel 9 answered it already.)");
  });
});

describe("the PC's folders, for another device", () => {
  let base: string;
  const at = (...parts: string[]) => path.join(base, ...parts);
  const places = () => ({ roots: [at("work")], protectedDirs: [at("work", "aria-data")], home: at("home") });

  beforeEach(() => {
    // As it really is: Windows can give the temp folder by a short name (RUNNER~1), and ARIA answers with the real one.
    base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "aria-folders-")));
    for (const dir of ["home/Documents/notes", "home/.ssh", "home/.copilot", "work/app/.git", "work/App 10", "work/App 9", "work/node_modules", "work/aria-data", "elsewhere/secret"]) mkdirSync(at(dir), { recursive: true });
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  it("starts at your project roots and your home folder, and goes down from there", () => {
    expect(listPcFolders(undefined, places()).folders.map((f) => f.path)).toEqual([at("work"), at("home")]);
    const work = listPcFolders(at("work"), places());
    expect(work.folders).toEqual([
      { path: at("work", "app"), name: "app", repo: true },
      { path: at("work", "App 9"), name: "App 9", repo: false },
      { path: at("work", "App 10"), name: "App 10", repo: false },
    ]);
    expect(work.parent).toBeUndefined();
    expect(listPcFolders(at("home", "Documents"), places()).parent).toBe(at("home"));
    expect(listPcFolders(at("home"), places()).folders.map((f) => f.name)).toEqual(["Documents"]);
  });

  it("opens nothing else, whichever way it's asked", () => {
    for (const folder of [at("elsewhere"), base, at("home", ".ssh"), at("work", "aria-data"), at("work", "..", "elsewhere"), at("nothing"), "work", "/"]) {
      expect(() => listPcFolders(folder, places()), folder).toThrow("can't be opened from another device");
      expect(() => pcFolder(folder, places()), folder).toThrow("can't be opened from another device");
    }
    expect(pcFolder(at("work", "app"), places())).toBe(at("work", "app"));
  });

  it("makes no project or root of a folder with secrets in it, also when it may be looked into", () => {
    // The home folder is a place to start from, and has .ssh in it.
    expect(listPcFolders(at("home"), places()).path).toBe(at("home"));
    expect(() => pcProjectFolder(at("home"), places())).toThrow("holds passwords or keys");
    // A root in such a place, however it got there, makes no project of it either.
    const rooted = { ...places(), roots: [at("home", ".ssh"), at("work", "aria-data"), at("work")] };
    for (const folder of rooted.roots) expect(() => pcProjectFolder(folder, rooted), folder).toThrow("holds passwords or keys");
    expect(pcProjectFolder(at("work", "app"), places())).toBe(at("work", "app"));
    for (const folder of [at("home"), at("home", ".ssh"), at("work", "aria-data"), at("work")]) expect(() => pcRootFolder(folder, places()), folder).toThrow("holds passwords or keys");
    expect(pcRootFolder(at("elsewhere"), places())).toBe(at("elsewhere"));
  });

  it("knows a place with secrets by whatever name your home or ARIA's data folder is given", () => {
    // A link stands for a short name here too: both are other names for the same folder.
    symlinkSync(at("home"), at("home-link"), "junction");
    symlinkSync(at("work", "aria-data"), at("data-link"), "junction");
    const linked = { roots: [at("work")], protectedDirs: [at("data-link")], home: at("home-link") };
    for (const folder of [at("home", ".ssh"), at("home-link", ".ssh"), at("work", "aria-data")]) expect(() => pcFolder(folder, linked), folder).toThrow("can't be opened from another device");
    for (const folder of [at("home"), at("home-link")]) expect(() => pcProjectFolder(folder, linked), folder).toThrow("holds passwords or keys");
    expect(listPcFolders(at("home-link"), linked).folders.map((f) => f.name)).toEqual(["Documents"]);
  });

  it.skipIf(process.platform === "win32")("doesn't follow a link out", () => {
    symlinkSync(at("elsewhere"), at("work", "link"));
    expect(listPcFolders(at("work"), places()).folders.map((f) => f.name)).not.toContain("link");
    expect(() => pcFolder(at("work", "link", "secret"), places())).toThrow();
  });
});

it("keeps the inspector going until nobody has it open", async () => {
  const entry = (id: string): TranscriptEntry => ({ kind: "message", id, at: 1, role: "assistant", text: id }) as unknown as TranscriptEntry;
  const emitted: string[] = [];
  const inspector = new ConductorInspector({
    db: () => ({ queueTranscriptEntries: () => undefined, listSentDigests: () => [], storedTranscriptJson: () => new Map(), upsertTranscriptEntries: () => undefined, markTranscriptBackfilled: () => undefined }) as never,
    log: () => undefined,
    emit: (event) => void (event.type === "conductor_transcript" && emitted.push(event.entries[0]!.id)),
    holdTurns: undefined,
  });
  const handle = { sessionId: "s", getTranscript: async () => [] } as unknown as ConductorHandle;
  await inspector.conductorTranscript(handle, { reload: true });
  await inspector.conductorTranscript(handle, {}, "phone-page");
  inspector.release();
  inspector.onTranscript([entry("a")], "s");
  inspector.release("phone-page");
  inspector.onTranscript([entry("b")], "s");
  expect(emitted).toEqual(["a"]);
});
