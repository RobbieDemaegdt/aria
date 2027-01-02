import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { keysCheck } from "../src/doctor/doctor.ts";
import { findGh } from "../src/github/access.ts";
import { defaultProjectRoots } from "../src/memory/repos.ts";
import { findCopilotCli } from "../src/runtime/copilot.ts";
import { howToInstall } from "../src/util/install.ts";

const has = (...files: string[]) => (file: string) => files.includes(file);

describe("how to install what ARIA works with", () => {
  it("is winget on Windows, in the words it had", () => {
    expect(howToInstall("gh", "win32")).toBe("`winget install GitHub.cli`");
    expect(howToInstall("copilot", "win32")).toBe("`winget install GitHub.Copilot` or `npm i -g @github/copilot`");
  });

  it("is this Linux' own package manager", () => {
    expect(howToInstall("gh", "linux", has("/usr/bin/apt"))).toBe("`sudo apt install gh`");
    expect(howToInstall("gh", "linux", has("/usr/bin/dnf"))).toBe("`sudo dnf install gh`");
    expect(howToInstall("gh", "linux", has("/usr/bin/pacman"))).toBe("`sudo pacman -S github-cli`");
    expect(howToInstall("gh", "linux", has())).toBe("see cli.github.com");
    expect(howToInstall("copilot", "linux", has())).toContain("https://gh.io/copilot-install");
  });
});

describe("programs that aren't on PATH, on Linux", () => {
  const env = { PATH: "/usr/games", HOME: "/home/sam" };
  it("are found where their installers put them", () => {
    expect(findCopilotCli(env, has("/home/sam/.local/bin/copilot"), "linux", undefined, "x64")).toBe("/home/sam/.local/bin/copilot");
    expect(findGh(env, has("/home/linuxbrew/.linuxbrew/bin/gh"), "linux")).toEqual(["/home/linuxbrew/.linuxbrew/bin/gh"]);
    expect(findCopilotCli({ ...env, PATH: "/opt/x" }, has("/opt/x/copilot", "/usr/bin/copilot"), "linux", undefined, "x64")).toBe("/opt/x/copilot");
  });
});

describe("where ARIA looks for projects by itself", () => {
  it("GitHub Desktop's folder, and on Linux the usual ones that exist", () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "aria-home-"));
    try {
      expect(defaultProjectRoots(home, "linux")).toEqual([]);
      for (const dir of ["Documents/GitHub", "Projects", "src", "music"]) mkdirSync(path.join(home, dir), { recursive: true });
      expect(defaultProjectRoots(home, "linux")).toEqual(["Documents/GitHub", "Projects", "src"].map((dir) => path.join(home, dir)));
      expect(defaultProjectRoots(home, "win32")).toEqual([path.join(home, "Documents", "GitHub")]);
      expect(defaultProjectRoots(path.join(home, "nope"), "linux")).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("the doctor on your keys", () => {
  it("warns while ARIA can't keep or reach them, and never names the file", () => {
    const check = (state: Parameters<typeof keysCheck>[0]["state"]) => keysCheck({ state, file: "/home/sam/.config/ARIA/secret.key" });
    expect(check("keyring").status).toBe("ok");
    expect(check("file").status).toBe("info");
    for (const state of ["none", "locked", "refused"] as const) expect(check(state)).toMatchObject({ status: "warning", action: "open_keys" });
    for (const state of ["keyring", "file", "none", "locked", "refused"] as const) expect(JSON.stringify(check(state))).not.toContain("sam");
  });
});
