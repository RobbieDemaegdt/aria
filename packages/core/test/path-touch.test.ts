/**
 * A path a device names is judged by its name before anything looks at it on disk: only looking at `\\other-pc\share` makes
 * Windows sign in to that other PC as you (docs/lan-access-plan.md, "Security"). Every look at the disk is noted here.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const looked: string[] = [];
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const noted = <F extends (...args: never[]) => unknown>(run: F): F => ((...args: Parameters<F>) => (looked.push(String(args[0])), run(...args))) as F;
  const realpathSync = Object.assign(noted(real.realpathSync as never), { native: noted(real.realpathSync.native as never) });
  const own = { realpathSync, existsSync: noted(real.existsSync), statSync: noted(real.statSync as never), lstatSync: noted(real.lstatSync as never), openSync: noted(real.openSync), readdirSync: noted(real.readdirSync as never) };
  return { ...real, ...own, default: { ...real, ...own } };
});

const { AriaEngine, FakeRuntime } = await import("../src/index.ts");
const { listPcFolders, pcFolder, pcProjectFolder, pcRootFolder } = await import("../src/memory/folders.ts");

/** Another PC, as Windows writes it, and somewhere else on this one: neither is in a folder ARIA knows. */
const FOREIGN = ["//192.0.2.1/share/a.png", ...(process.platform === "win32" ? ["\\\\192.0.2.1\\share\\a.png", "\\\\?\\UNC\\192.0.2.1\\share\\a.png", "\\\\.\\UNC\\192.0.2.1\\share\\a.png"] : []), path.resolve("/elsewhere/share/a.png")];
const touched = () => looked.filter((p) => /192\.0\.2\.1|elsewhere/.test(p));

describe("a path from a device", () => {
  let base: string;
  beforeEach(() => {
    base = mkdtempSync(path.join(os.tmpdir(), "aria-touch-"));
    looked.length = 0;
  });
  afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  it("isn't looked at for a preview unless ARIA knows it", async () => {
    const root = path.join(base, "projects");
    mkdirSync(path.join(root, "app", ".git"), { recursive: true });
    const picture = path.join(root, "app", "a.png");
    writeFileSync(picture, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
    const engine = new AriaEngine({ dataDir: path.join(base, "data"), runtime: new FakeRuntime(), projectRoots: [root], worktreeRoot: path.join(base, "wt"), appVersion: "0.0.0" });
    await engine.start();
    try {
      await engine.addProjectFolder(path.join(root, "app"));
      looked.length = 0;
      for (const foreign of [...FOREIGN, `${root}/app/../../../elsewhere/a.png`]) expect(engine.getAttachmentPreview(foreign), foreign).toBeNull();
      expect(touched()).toEqual([]);
      expect(engine.getAttachmentPreview(picture)).toMatch(/^data:image\/png/);
    } finally {
      await engine.stop();
    }
  });

  it("isn't looked at for a folder outside the ones that may be shown", () => {
    const places = { roots: [path.join(base, "work")], protectedDirs: [], home: path.join(base, "home") };
    mkdirSync(path.join(base, "work"));
    mkdirSync(path.join(base, "home"));
    for (const foreign of FOREIGN) {
      for (const open of [pcFolder, pcProjectFolder, listPcFolders]) expect(() => open(foreign, places), foreign).toThrow("can't be opened from another device");
    }
    for (const foreign of FOREIGN.slice(0, -1)) expect(() => pcRootFolder(foreign, places), foreign).toThrow("on the PC itself");
    expect(touched()).toEqual([]);
  });
});
