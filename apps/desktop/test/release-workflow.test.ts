/**
 * A release is built from main only (D97). A release has no pre-release part and builds ARIA, which everyone is offered.
 * When its tag points at a commit that isn't on main, the release workflow refuses it before anything is built. A
 * pre-release builds ARIA Preview and may come from the `preview` branch. This runs the workflow's own check against a
 * repository made here, as GitHub runs it: pwsh, in a shallow checkout of the tag.
 */
import childProcess from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const workflow = readFileSync(path.join(repoRoot, ".github", "workflows", "installer.yml"), "utf8").replace(/\r\n/g, "\n");
const lines = workflow.split("\n");
const indent = (line: string) => line.length - line.trimStart().length;

/** Where the workflow's step with this name starts and ends (its lines), or -1 when it has none. */
function stepLines(name: string): { start: number; end: number } {
  const start = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (start < 0) return { start, end: start };
  const own = indent(lines[start]!);
  let end = start + 1;
  while (end < lines.length && (lines[end]!.trim() === "" || indent(lines[end]!) > own)) end++;
  return { start, end };
}

/** The step's `if:` and the script under its `run: |`, unindented. */
function step(name: string): { condition: string; script: string } {
  const { start, end } = stepLines(name);
  if (start < 0) throw new Error(`installer.yml has no step "${name}"`);
  const body = lines.slice(start, end);
  const condition = body.find((l) => /^\s*if:/.test(l))?.replace(/^\s*if:\s*/, "") ?? "";
  const run = body.findIndex((l) => /^\s*run: \|\s*$/.test(l));
  if (run < 0) throw new Error(`"${name}" has no run: | script`);
  const script = body.slice(run + 1);
  const margin = Math.min(...script.filter((l) => l.trim() !== "").map(indent));
  return { condition, script: script.map((l) => l.slice(margin)).join("\n").trimEnd() };
}

const CHECK = "Check that a release is on main";

describe("the release workflow builds a release from main only (D97)", () => {
  it("checks a release before it's built or published, and lets a pre-release through", () => {
    const check = stepLines(CHECK).start;
    expect(check).toBeGreaterThan(stepLines("Resolve release").start);
    expect(check).toBeLessThan(stepLines("Build Windows installer").start);
    expect(check).toBeLessThan(stepLines("Publish the installers to GitHub Releases").start);
    // Only when publishing (a tag, or a run by hand that publishes), and only a release: a pre-release is ARIA Preview.
    expect(step(CHECK).condition).toBe("steps.release.outputs.publish == 'true' && steps.release.outputs.prerelease == 'false'");
  });

  it("publishes once everything is built, in the one job that may", () => {
    const publish = workflow.slice(workflow.indexOf("\n  publish:\n"));
    expect(publish).toContain("needs: [resolve, build-installer, build-linux]");
    expect(publish).toContain("if: needs.resolve.outputs.publish == 'true'");
    expect(publish).toContain("contents: write");
    expect(workflow.match(/contents: write/g)).toHaveLength(1);
    // The program that installs as root on Linux goes by these (linux/aria-update.sh).
    expect(step("Write the checksums").script).toContain("sha256sum -- *.exe *.deb *.rpm *.AppImage *.tar.gz > SHA256SUMS");
    expect(readFileSync(path.join(repoRoot, "apps", "desktop", "linux", "aria-update.sh"), "utf8")).toContain('"$RELEASES/v$version/SHA256SUMS"');
    expect(readFileSync(path.join(repoRoot, "apps", "server", "install", "aria-update.sh"), "utf8")).toContain('"$RELEASES/v$new/SHA256SUMS"');
  });

  const hasPwsh = childProcess.spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Command", "exit 0"], { windowsHide: true }).status === 0;
  describe.skipIf(!hasPwsh)("its check, run in a checkout of the tag", () => {
    let dir: string;
    let origin: string;
    const git = (cwd: string, ...args: string[]) =>
      childProcess.execFileSync("git", ["-c", "user.name=ARIA test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd, encoding: "utf8", windowsHide: true }).trim();

    beforeAll(() => {
      dir = mkdtempSync(path.join(os.tmpdir(), "aria-release-check-"));
      origin = path.join(dir, "origin.git");
      git(dir, "init", "-q", "--bare", "-b", "main", origin);
      const work = path.join(dir, "work");
      git(dir, "init", "-q", "-b", "main", work);
      // main: one (v1.0.0), then three. preview, off one: two (v1.1.0, wrongly a release; v1.1.0-beta.1).
      git(work, "commit", "-q", "--allow-empty", "-m", "one");
      git(work, "tag", "-a", "v1.0.0", "-m", "ARIA 1.0.0");
      git(work, "switch", "-q", "-c", "preview");
      git(work, "commit", "-q", "--allow-empty", "-m", "two");
      git(work, "tag", "-a", "v1.1.0", "-m", "ARIA 1.1.0");
      git(work, "switch", "-q", "main");
      git(work, "commit", "-q", "--allow-empty", "-m", "three");
      git(work, "push", "-q", origin, "main", "preview", "--tags");
    }, 60_000);

    afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

    /** Checks out the tag as actions/checkout does (one commit, no tags but this one), or all of it, and runs the check. */
    function runCheck(tag: string, shallow = true) {
      const checkout = path.join(dir, `checkout-${tag}-${shallow ? "shallow" : "full"}`);
      mkdirSync(checkout);
      git(checkout, "init", "-q");
      git(checkout, "remote", "add", "origin", pathToFileURL(origin).href);
      git(checkout, "fetch", "-q", "--no-tags", ...(shallow ? ["--depth=1"] : []), "origin", `+refs/tags/${tag}:refs/tags/${tag}`);
      git(checkout, "checkout", "-q", "--force", `refs/tags/${tag}`);
      expect(git(checkout, "rev-parse", "--is-shallow-repository")).toBe(shallow ? "true" : "false");
      // As GitHub runs a pwsh step: stop on errors, and exit with the last native command's code.
      const script = path.join(dir, `check-${tag}-${shallow}.ps1`);
      writeFileSync(script, `$ErrorActionPreference = 'stop'\n${step(CHECK).script}\nif ((Test-Path -LiteralPath variable:\\LASTEXITCODE)) { exit $LASTEXITCODE }\n`);
      const result = childProcess.spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-File", script], { cwd: checkout, env: { ...process.env, TAG: tag }, encoding: "utf8", windowsHide: true });
      return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
    }

    it("builds a release whose commit is on main, also once main has moved on", () => {
      const result = runCheck("v1.0.0");
      expect(result.output).toContain("v1.0.0 builds");
      expect(result.output).toContain("which is on main");
      expect(result.status).toBe(0);
    }, 60_000);

    it("refuses a release whose commit is only on another branch, and says where to tag it", () => {
      const result = runCheck("v1.1.0");
      expect(result.status).not.toBe(0);
      expect(result.output).toContain("v1.1.0 is a release, but");
      expect(result.output).toContain("isn't on main");
      expect(result.output).toContain("preview branch");
    }, 60_000);

    it("does the same in a checkout that has all the history", () => {
      expect(runCheck("v1.0.0", false).status).toBe(0);
      expect(runCheck("v1.1.0", false).status).not.toBe(0);
    }, 60_000);
  });
});
