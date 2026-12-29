/**
 * ARIA Preview (D94): a pre-release builds a separate app, so which versions an app offers follows from its own version.
 * ARIA reads GitHub's latest release, ARIA Preview its newest pre-release, and neither installs the other's. Also semver's
 * order with pre-releases (D93) and What's New across previews. Nothing reaches the network: every fetch here is a fake.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  compareVersions,
  editionForVersion,
  isPrereleaseVersion,
  parseVersion,
  PRODUCT_NAMES,
  type AppEdition,
  type EngineEvent,
  type ReleaseNoteEntry,
} from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  AppUpdates,
  ARIA_LATEST_RELEASE_URL,
  ARIA_RELEASES_URL,
  AriaEngine,
  compareSemver,
  installerNameFor,
  installProblem,
  ManualClock,
  parseLatestGitHubRelease,
  parseNewestPreviewRelease,
  parseSemver,
  releasesSince,
  resolveOnboardingStartup,
  type FetchLike,
} from "../src/index.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import { commitFile, makeRepo } from "./helpers.ts";

const temps: string[] = [];
const engines: AriaEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((e) => e.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-edition-"));
  temps.push(dir);
  return dir;
};

const BYTES = new TextEncoder().encode("not a real installer\n".repeat(3000));
const SHA = createHash("sha256").update(BYTES).digest("hex");
const CDN = "https://release-assets.githubusercontent.com/github-production-release-asset/1/";
const assetUrl = (version: string, name = installerNameFor(version)) =>
  `https://github.com/RobbieDemaegdt/aria/releases/download/v${encodeURIComponent(version)}/${encodeURIComponent(name)}`;

/** A release as GitHub's API states it, with its installer: ARIA's for a release, ARIA Preview's for a pre-release. */
const release = (version: string, over: Record<string, unknown> = {}) => ({
  tag_name: `v${version}`,
  name: `${PRODUCT_NAMES[editionForVersion(version)]} v${version}`,
  html_url: `https://github.com/RobbieDemaegdt/aria/releases/tag/v${version}`,
  draft: false,
  prerelease: isPrereleaseVersion(version),
  assets: [{ name: installerNameFor(version), browser_download_url: assetUrl(version), size: BYTES.byteLength, digest: `sha256:${SHA}` }],
  ...over,
});

/** GitHub with these releases: its latest (never a pre-release), its list, and each installer behind a redirect. */
function github(versions: string[]) {
  const asked: string[] = [];
  const list = versions.map((v) => release(v));
  const fetch: FetchLike = async (input) => {
    asked.push(input);
    if (input === ARIA_LATEST_RELEASE_URL) {
      const latest = list.filter((r) => !r.prerelease).sort((a, b) => compareVersions(b.tag_name, a.tag_name))[0];
      return latest ? Response.json(latest) : Response.json({ message: "Not Found" }, { status: 404 });
    }
    if (input === ARIA_RELEASES_URL) return Response.json(list);
    for (const r of list) {
      const url = r.assets[0]!.browser_download_url;
      if (input === url) return new Response(null, { status: 302, headers: { location: `${CDN}${r.assets[0]!.name}` } });
      if (input === `${CDN}${r.assets[0]!.name}`) {
        return new Response(BYTES, { headers: { "content-length": String(BYTES.byteLength) } });
      }
    }
    return new Response(null, { status: 404 });
  };
  return { fetch, asked };
}

const latestReads = (asked: string[]) => asked.filter((u) => u === ARIA_LATEST_RELEASE_URL).length;
const listReads = (asked: string[]) => asked.filter((u) => u === ARIA_RELEASES_URL).length;

describe("versions, pre-releases included (D93)", () => {
  it("orders them as semver does", () => {
    const ordered = [
      "0.4.0",
      "1.0.0-alpha",
      "1.0.0-alpha.1",
      "1.0.0-alpha.beta",
      "1.0.0-beta",
      "1.0.0-beta.2",
      "1.0.0-beta.11",
      "1.0.0-rc.1",
      "1.0.0",
      "1.0.1-beta.1",
      "1.0.1",
    ];
    for (let i = 0; i < ordered.length; i++) {
      for (let j = 0; j < ordered.length; j++) {
        expect(Math.sign(compareSemver(ordered[i]!, ordered[j]!)), `${ordered[i]} vs ${ordered[j]}`).toBe(Math.sign(i - j));
      }
    }
    expect(compareSemver("v0.5.0-beta.1", "0.5.0-beta.1")).toBe(0);
    expect(compareSemver("0.5.0+build.7", "0.5.0")).toBe(0);
  });

  it("reads a version's numbers and pre-release parts, and refuses what isn't semver", () => {
    expect(parseVersion("v0.5.0-beta.1")).toEqual({ core: [0, 5, 0], prerelease: ["beta", "1"] });
    expect(parseSemver("0.5.0-rc.2")).toEqual([0, 5, 0]);
    expect(isPrereleaseVersion("0.5.0-beta.1")).toBe(true);
    expect(isPrereleaseVersion("0.5.0")).toBe(false);
    for (const bad of ["0.5", "0.5.0-", "0.5.0-beta..1", "0.5.0-beta.01", "01.5.0", "0.5.0-../x", "0.5.0 beta"]) {
      expect(parseVersion(bad), bad).toBeNull();
    }
  });
});

describe("which app a version is (D94)", () => {
  it("is ARIA Preview for a pre-release and ARIA for anything else, with an installer named after it", () => {
    expect(editionForVersion("0.5.0-beta.1")).toBe("preview");
    expect(editionForVersion("0.5.0")).toBe("stable");
    expect(editionForVersion("0.5.0+build.7")).toBe("stable");
    expect(PRODUCT_NAMES).toEqual({ stable: "ARIA", preview: "ARIA Preview" });
    expect(installerNameFor("0.5.0")).toBe("ARIA-Setup-0.5.0.exe");
    expect(installerNameFor("0.5.0-beta.1")).toBe("ARIA-Preview-Setup-0.5.0-beta.1.exe");
  });
});

describe("ARIA's update: the latest release (D94)", () => {
  it("is never a pre-release", () => {
    expect(parseLatestGitHubRelease(release("0.5.0-beta.1"), "0.4.0")).toBeNull();
    expect(parseLatestGitHubRelease(release("0.5.0-beta.1", { prerelease: false }), "0.4.0")).toBeNull();
    const update = parseLatestGitHubRelease(release("0.5.0"), "0.4.0");
    expect(update).toMatchObject({ version: "0.5.0", installerName: "ARIA-Setup-0.5.0.exe" });
    expect(update).not.toHaveProperty("prerelease");
  });
});

describe("ARIA Preview's update: the newest pre-release (D94)", () => {
  it("takes the highest pre-release on the list, with its installer, and never a release", () => {
    // GitHub lists by date: a hotfix of the last release can come after a preview.
    const list = [release("0.4.1"), release("0.5.0-beta.2"), release("0.5.0-beta.10"), release("0.4.0"), release("0.5.0")];
    expect(parseNewestPreviewRelease(list, "0.5.0-beta.1")).toMatchObject({
      version: "0.5.0-beta.10",
      tagName: "v0.5.0-beta.10",
      prerelease: true,
      headline: "ARIA Preview v0.5.0-beta.10",
      installerName: "ARIA-Preview-Setup-0.5.0-beta.10.exe",
      installerUrl: assetUrl("0.5.0-beta.10"),
      installerSize: BYTES.byteLength,
      installerSha256: SHA,
    });
    // Its release is ARIA's: ARIA Preview waits for the next preview.
    expect(parseNewestPreviewRelease([release("0.5.0-beta.10"), release("0.5.0")], "0.5.0-beta.10")).toBeNull();
    expect(parseNewestPreviewRelease([release("0.5.0"), release("0.6.0-beta.1")], "0.5.0-beta.10")?.version).toBe("0.6.0-beta.1");
  });

  it("leaves out drafts, tags that aren't semver, a tag GitHub doesn't mark as it reads, and what isn't newer", () => {
    const list = [
      release("0.6.0-beta.1", { draft: true }),
      release("0.6.0-beta.1", { tag_name: "nightly" }),
      release("0.6.0-beta.1", { tag_name: "v0.6.0-beta.1+build.3" }),
      release("0.6.0-beta.1", { tag_name: "v0.6.0-beta..1" }),
      release("0.6.0-beta.1", { prerelease: false }),
      release("0.5.0-beta.2"),
    ];
    expect(parseNewestPreviewRelease(list, "0.5.0-beta.1")?.version).toBe("0.5.0-beta.2");
    expect(parseNewestPreviewRelease(list, "0.5.0-beta.2")).toBeNull();
    expect(parseNewestPreviewRelease(release("0.5.0-beta.2"), "0.5.0-beta.1")).toBeNull();
    expect(parseNewestPreviewRelease({ message: "rate limited" }, "0.5.0-beta.1")).toBeNull();
  });

  it("finds no installer that is ARIA's under a pre-release", () => {
    const wrong = release("0.5.0-beta.2", {
      assets: [{ name: "ARIA-Setup-0.5.0-beta.2.exe", browser_download_url: assetUrl("0.5.0-beta.2", "ARIA-Setup-0.5.0-beta.2.exe"), size: 1, digest: `sha256:${SHA}` }],
    });
    const update = parseNewestPreviewRelease([wrong], "0.5.0-beta.1")!;
    expect(update.installerUrl).toBeUndefined();
    expect(installProblem(update, "0.5.0-beta.1")).toBe("The release has no installer ARIA can download.");
  });
});

describe("installing: each app installs only its own (D94)", () => {
  it("installs a newer version of the same app", () => {
    expect(installProblem(parseNewestPreviewRelease([release("0.5.0-beta.2")], "0.5.0-beta.1")!, "0.5.0-beta.1")).toBeUndefined();
    expect(installProblem(parseLatestGitHubRelease(release("0.5.0"), "0.4.0")!, "0.4.0")).toBeUndefined();
  });

  it("refuses the other app's, and one that isn't newer", () => {
    const preview = parseNewestPreviewRelease([release("0.5.0-beta.2")], "0.4.0")!;
    expect(installProblem(preview, "0.4.0")).toBe("ARIA v0.5.0-beta.2 is a version of ARIA Preview, another app.");
    const stable = parseLatestGitHubRelease(release("0.5.0"), "0.4.0")!;
    expect(installProblem(stable, "0.5.0-beta.2")).toBe("ARIA v0.5.0 is a version of ARIA, another app.");
    expect(installProblem(preview, "0.5.0-beta.2")).toBe("ARIA v0.5.0-beta.2 isn't newer than this version.");
  });
});

describe("AppUpdates for each app (D94)", () => {
  function make(options: { versions: string[]; appVersion: string; edition?: AppEdition }) {
    const events: EngineEvent[] = [];
    const gh = github(options.versions);
    const launched: string[] = [];
    const updates = new AppUpdates({
      appVersion: options.appVersion,
      clock: new ManualClock(1_000_000),
      checkFetch: gh.fetch,
      installer: { fetch: gh.fetch, dir: path.join(tempDir(), "ARIA-Preview-update"), launch: (file) => void launched.push(file) },
      jitter: 0,
      ...(options.edition ? { edition: options.edition } : {}),
      emit: (event) => events.push(event),
      logFailure: () => () => undefined,
    });
    return { updates, events, gh, launched };
  }

  it("ARIA reads GitHub's latest release only, and is offered no pre-release", async () => {
    const { updates, gh } = make({ versions: ["0.4.1", "0.5.0-beta.1"], appVersion: "0.4.0" });
    expect(await updates.checkNow()).toMatchObject({ status: "available", update: { version: "0.4.1" } });
    expect([latestReads(gh.asked), listReads(gh.asked)]).toEqual([1, 0]);
    updates.stop();
  });

  it("ARIA Preview reads the list only, and is offered the newest pre-release and never a release", async () => {
    const { updates, gh } = make({ versions: ["0.5.0", "0.5.0-beta.2"], appVersion: "0.5.0-beta.1", edition: "preview" });
    expect(await updates.checkNow()).toMatchObject({ status: "available", update: { version: "0.5.0-beta.2", prerelease: true } });
    expect([latestReads(gh.asked), listReads(gh.asked)]).toEqual([0, 1]);
    updates.stop();

    const caughtUp = make({ versions: ["0.5.0", "0.5.0-beta.2"], appVersion: "0.5.0-beta.2", edition: "preview" });
    expect(await caughtUp.updates.checkNow()).toEqual({ status: "latest" });
    caughtUp.updates.stop();
  });

  it("ARIA Preview downloads and hands over its own installer", async () => {
    const { updates, launched, events } = make({ versions: ["0.5.0-beta.2"], appVersion: "0.5.0-beta.1", edition: "preview" });
    await updates.checkNow();
    updates.install();
    for (let i = 0; i < 200 && launched.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(launched.map((file) => path.basename(file))).toEqual(["ARIA-Preview-Setup-0.5.0-beta.2.exe"]);
    expect(events.filter((e) => e.type === "update_status").at(-1)).toEqual({
      type: "update_status",
      updateStatus: { phase: "installing", version: "0.5.0-beta.2" },
    });
  });
});

describe("AriaEngine: which app it is (D94)", () => {
  async function engineAt(appVersion: string) {
    const base = tempDir();
    const projects = path.join(base, "GitHub");
    commitFile(makeRepo(projects, "Moonrise"), "README.md", "# Moonrise\n", "Initial commit");
    const gh = github(["0.4.1", "0.5.0-beta.1", "0.5.0-beta.2"]);
    const engine = new AriaEngine({
      dataDir: path.join(base, "data"),
      runtime: new FakeRuntime(),
      projectRoots: [projects],
      resumeSettleMs: 10,
      worktreeRoot: path.join(base, "wt"),
      appVersion,
      attentionClock: new ManualClock(5_000_000),
      watchJitter: 0,
      updateCheckFetch: gh.fetch,
    });
    engines.push(engine);
    await engine.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { engine, gh };
  }

  it("a release is ARIA, offered the next release", async () => {
    const { engine, gh } = await engineAt("0.4.0");
    expect(engine.getState().appEdition).toBe("stable");
    expect(engine.getState().availableUpdate).toMatchObject({ version: "0.4.1" });
    expect(listReads(gh.asked)).toBe(0);
  });

  it("a pre-release is ARIA Preview, offered the next preview", async () => {
    const { engine, gh } = await engineAt("0.5.0-beta.1");
    expect(engine.getState().appEdition).toBe("preview");
    expect(engine.getState().availableUpdate).toMatchObject({ version: "0.5.0-beta.2", prerelease: true });
    expect(latestReads(gh.asked)).toBe(0);
    expect(await engine.checkForAppUpdate()).toMatchObject({ status: "available", update: { version: "0.5.0-beta.2" } });
  });
});

describe("What's New across previews (D93)", () => {
  const notes: ReleaseNoteEntry[] = [
    { version: "0.5.0", date: "2026-12-10", headline: "The release", features: [], fixes: [] },
    { version: "0.5.0-beta.2", date: "2026-12-05", headline: "The second preview", features: [], fixes: [] },
    { version: "0.4.0", date: "2026-11-30", headline: "The last release", features: [], fixes: [] },
  ];

  it("counts a newer preview as an update", () => {
    const stored = { lastSeenVersion: "0.5.0-beta.1", setupCompleted: true, tourCompleted: true, updatedAt: 1 };
    const toBeta2 = resolveOnboardingStartup(stored, "0.5.0-beta.2", 2, notes);
    expect(toBeta2.changed).toBe(true);
    expect(toBeta2.whatsNewReleases.map((r) => r.version)).toEqual(["0.5.0-beta.2"]);
  });

  it("doesn't show a release's notes in its own preview", () => {
    expect(releasesSince("0.4.0", "0.5.0-beta.2", notes).map((r) => r.version)).toEqual(["0.5.0-beta.2"]);
    expect(releasesSince("0.4.0", "0.5.0-beta.1", notes)).toEqual([]);
  });
});
