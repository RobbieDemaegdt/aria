/** ARIA's own part in an update on a server (src/update.ts, src/cli/update.ts). What `root` does with it is tried in test-server/. */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppState, AriaApi, UpdateStatus } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import type { Cli } from "../src/cli/main.ts";
import { update } from "../src/cli/update.ts";
import { askForUpdate, takeAnswer, updateOptions, whyNot } from "../src/update.ts";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
const folder = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-update-"));
  temps.push(dir);
  return dir;
};
const quick = { command: "aria", everyMs: 5, seenMs: 40 };
const fetch = async () => new Response();

describe("asking for an update", () => {
  it("leaves the version in a note, and hears why it isn't installed", async () => {
    const dir = folder();
    // Of the last time.
    writeFileSync(path.join(dir, "result"), "0.7.0 22\n");
    const asked = askForUpdate({ dir, ...quick, seenMs: 5_000 }, "0.8.0");
    const note = path.join(dir, "request");
    expect(readFileSync(note, "utf8")).toBe("0.8.0");
    if (process.platform !== "win32") expect(statSync(note).mode & 0o777).toBe(0o600);
    rmSync(note);
    writeFileSync(path.join(dir, "result"), "0.8.0 12\n");
    await expect(asked).rejects.toThrow("couldn't read GitHub's checksums");
    expect(existsSync(path.join(dir, "result"))).toBe(false);
  });

  it("says so when nothing on the server takes it up, and takes the note back", async () => {
    const dir = folder();
    await expect(askForUpdate({ dir, ...quick }, "0.8.0")).rejects.toThrow("sudo systemctl restart aria-update.path");
    expect(existsSync(path.join(dir, "request"))).toBe(false);
  });

  it("is only for a service that install.sh put there", () => {
    const dir = path.join(folder(), "update");
    const unit = path.join(folder(), "aria-update.path");
    expect(updateOptions({ dir, ...quick, fetch, arch: "x64", unit })).toEqual({ updateCheckFetch: fetch, updatePackage: "server-x64" });
    expect(existsSync(dir)).toBe(false);
    writeFileSync(unit, "");
    expect(updateOptions({ dir, ...quick, fetch, arch: "arm64", unit })).toMatchObject({ updatePackage: "server-arm64", updateInstaller: { dir } });
    // The server went back to this version: it says why as it starts, once.
    writeFileSync(path.join(dir, "result"), "0.8.0 22\nARIA couldn't start: no such table\n");
    expect(updateOptions({ dir, ...quick, fetch, arch: "x64", unit }).updateFailed).toEqual({ version: "0.8.0", reason: whyNot(22, "ARIA couldn't start: no such table", "aria") });
    expect(updateOptions({ dir, ...quick, fetch, arch: "x64", unit })).not.toHaveProperty("updateFailed");
    // A kind of machine no release has.
    expect(updateOptions({ dir, ...quick, fetch, arch: "riscv64", unit })).toEqual({ updateCheckFetch: fetch, updatePackage: null });
  });

  it("has words for each reason, and what a program said is only text", () => {
    const missing = "Missing, and needed: bubblewrap\n  sudo apt-get install bubblewrap\nThen run this again. Nothing was changed.";
    expect(whyNot(16, missing, "aria")).toBe("This version needs something the server doesn't have yet. Missing, and needed: bubblewrap sudo apt-get install bubblewrap");
    expect(whyNot(22, "ARIA couldn't start: \u001b[31mno\u202e key", "aria-preview")).toMatch(/^It didn't keep running, so the server went back .* What it said: ARIA couldn't start: [^\u001b\u202e]*\. sudo aria-preview logs/);
    expect(whyNot(22, "", "aria")).not.toContain("What it said");
    expect(whyNot(99, "", "aria")).toContain("(99)");
    const dir = folder();
    for (const note of ["", "0.8.0", "0.8.0 x", `${"9".repeat(200)} 12`]) {
      writeFileSync(path.join(dir, "result"), note);
      expect(takeAnswer(dir, "aria"), note).toBeUndefined();
    }
  });
});

describe("aria update", () => {
  /** A service that goes through these, one at each look. Undefined: nobody answers, since it's being replaced. */
  function server(steps: Array<{ version?: string; status?: UpdateStatus; underway?: boolean } | undefined>, { found = "0.8.0", answer = "", can = true } = {}) {
    const said: string[] = [];
    const asked: string[] = [];
    let installed = false;
    let at = 0;
    const now = () => (installed ? steps[Math.min(at, steps.length - 1)] : {});
    const api = {
      checkForUpdates: async () => (found ? { status: "available", update: { version: found } } : { status: "latest" }),
      installUpdate: async () => void (installed = true),
      getState: async () => ({ canInstallUpdates: can, updateStatus: now()?.status ?? { phase: "idle" } }) as AppState,
    } as unknown as AriaApi;
    const cli = {
      command: "aria",
      productName: "ARIA",
      api,
      about: async () => {
        const step = now();
        if (!step) throw new Error("ECONNREFUSED");
        return { version: step.version ?? "0.7.0", ready: true };
      },
      io: { interactive: true, say: (text = "") => void said.push(text), ask: async (question: string) => (asked.push(question), answer) },
      wait: { moment: async () => void at++ },
      underway: () => now()?.underway === true,
    } as unknown as Cli;
    return { run: (working = 0) => update(cli, working), said, asked, installed: () => installed };
  }
  const downloading = (received: number) => ({ status: { phase: "downloading", version: "0.8.0", received, total: 100 } as const });

  it("follows it to the end, which is when it can't be taken back anymore", async () => {
    const { run, said, asked } = server([downloading(5), downloading(12), downloading(18), downloading(100), { status: { phase: "installing", version: "0.8.0" } }, undefined, undefined, { version: "0.8.0", underway: true }, { version: "0.8.0" }]);
    await run();
    expect(asked).toEqual([expect.stringContaining("ARIA 0.8.0 is there, and this is 0.7.0. Update?")]);
    expect(said).toEqual(["Downloading it: 0%", "Downloading it: 10%", "Downloading it: 100%", "Installing it. ARIA stops, and starts again.", "ARIA 0.8.0 runs."]);
  });

  it("says why when the server went back", async () => {
    const { run } = server([undefined, { version: "0.8.0", underway: true }, undefined, { status: { phase: "failed", version: "0.8.0", reason: "It didn't keep running." } }]);
    await expect(run()).rejects.toThrow("Not updated to 0.8.0. It didn't keep running.");
  });

  it("asks before it interrupts tasks, and does nothing without a yes", async () => {
    const { run, asked, installed } = server([{}]);
    await run(2);
    expect(asked[0]).toContain("2 tasks are at work and would be interrupted.");
    expect(installed()).toBe(false);
  });

  it("knows when there's nothing to do, or nothing it can do", async () => {
    const newest = server([{}], { found: "" });
    await newest.run();
    expect(newest.said).toEqual(["ARIA 0.7.0 is the newest."]);
    await expect(server([{}], { can: false }).run()).rejects.toThrow("run its install.sh");
  });
});
