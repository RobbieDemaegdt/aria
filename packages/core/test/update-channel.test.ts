/**
 * The preview channel (D93): semver's order with pre-releases, the newest release from GitHub's list, the channel in
 * the check (and a switch while one runs), Update now for a pre-release, the setting in the engine, and What's New
 * across previews. Nothing reaches the network: every fetch here is a fake.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { compareVersions, isPrereleaseVersion, parseVersion, type EngineEvent, type ReleaseNoteEntry } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  AppUpdates,
  ARIA_LATEST_RELEASE_URL,
  ARIA_RELEASES_URL,
  AriaEngine,
  compareSemver,
  installProblem,
  ManualClock,
  parseLatestGitHubRelease,
  parseNewestGitHubRelease,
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
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-channel-"));
  temps.push(dir);
  return dir;
};

const BYTES = new TextEncoder().encode("not a real installer\n".repeat(3000));
const SHA = createHash("sha256").update(BYTES).digest("hex");
const CDN = "https://release-assets.githubusercontent.com/github-production-release-asset/1/";
const assetUrl = (version: string) =>
  `https://github.com/RobbieDemaegdt/aria/releases/download/v${encodeURIComponent(version)}/ARIA-Setup-${encodeURIComponent(version)}.exe`;

/** A release as GitHub's API states it, with its installer. */
const release = (version: string, over: Record<string, unknown> = {}) => ({
  tag_name: `v${version}`,
  name: `ARIA v${version}`,
  html_url: `https://github.com/RobbieDemaegdt/aria/releases/tag/v${version}`,
  draft: false,
  prerelease: isPrereleaseVersion(version),
  assets: [{ name: `ARIA-Setup-${version}.exe`, browser_download_url: assetUrl(version), size: BYTES.byteLength, digest: `sha256:${SHA}` }],
  ...over,
});

/** GitHub with these releases: its latest (never a pre-release), its list, and each installer behind a redirect. */
function github(versions: string[]) {
  const asked: string[] = [];
  let list = versions.map((v) => release(v));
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
  return {
    fetch,
    asked,
    set(next: string[]) {
      list = next.map((v) => release(v));
    },
  };
}

const latestReads = (asked: string[]) => asked.filter((u) => u === ARIA_LATEST_RELEASE_URL).length;
const listReads = (asked: string[]) => asked.filter((u) => u === ARIA_RELEASES_URL).length;
const flush = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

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

describe("the newest release, pre-releases included (D93)", () => {
  it("never takes a pre-release as the latest release", () => {
    expect(parseLatestGitHubRelease(release("0.5.0-beta.1"), "0.4.0")).toBeNull();
    expect(parseLatestGitHubRelease(release("0.5.0"), "0.4.0")).toMatchObject({ version: "0.5.0" });
    expect(parseLatestGitHubRelease(release("0.5.0"), "0.4.0")).not.toHaveProperty("prerelease");
  });

  it("takes the highest version on the list, a pre-release or not, with its installer", () => {
    // GitHub lists by date: a hotfix of the last release can come after a preview.
    const list = [release("0.4.1"), release("0.5.0-beta.2"), release("0.5.0-beta.10"), release("0.4.0")];
    expect(parseNewestGitHubRelease(list, "0.4.0")).toMatchObject({
      version: "0.5.0-beta.10",
      tagName: "v0.5.0-beta.10",
      prerelease: true,
      installerName: "ARIA-Setup-0.5.0-beta.10.exe",
      installerUrl: assetUrl("0.5.0-beta.10"),
      installerSize: BYTES.byteLength,
      installerSha256: SHA,
    });
    // Its release is newer than all its previews.
    const released = parseNewestGitHubRelease([release("0.5.0-beta.10"), release("0.5.0")], "0.4.0");
    expect(released).toMatchObject({ version: "0.5.0" });
    expect(released).not.toHaveProperty("prerelease");
  });

  it("leaves out drafts, tags that aren't semver and what isn't newer, and reads only a list", () => {
    const list = [
      release("0.6.0", { draft: true }),
      release("0.6.0-beta.1", { tag_name: "nightly" }),
      release("0.6.0-beta.1", { tag_name: "v0.6.0-beta.1+build.3" }),
      release("0.6.0-beta.1", { tag_name: "v0.6.0-beta..1" }),
      release("0.5.0-beta.1"),
    ];
    expect(parseNewestGitHubRelease(list, "0.4.0")?.version).toBe("0.5.0-beta.1");
    expect(parseNewestGitHubRelease(list, "0.5.0-beta.1")).toBeNull();
    expect(parseNewestGitHubRelease(list, "0.5.0")).toBeNull();
    expect(parseNewestGitHubRelease(release("0.5.0-beta.1"), "0.4.0")).toBeNull();
    expect(parseNewestGitHubRelease({ message: "rate limited" }, "0.4.0")).toBeNull();
  });

  it("installs a pre-release as it installs a release, and never one that isn't newer", () => {
    const update = parseNewestGitHubRelease([release("0.5.0-beta.2")], "0.5.0-beta.1")!;
    expect(installProblem(update, "0.5.0-beta.1")).toBeUndefined();
    expect(installProblem(update, "0.5.0-beta.2")).toBe("ARIA v0.5.0-beta.2 isn't newer than this version.");
    expect(installProblem(update, "0.5.0")).toBe("ARIA v0.5.0-beta.2 isn't newer than this version.");
  });
});

describe("AppUpdates on a channel (D93)", () => {
  function make(options: { versions: string[]; appVersion?: string; channel?: () => "stable" | "preview"; autoCheck?: () => boolean }) {
    const clock = new ManualClock(1_000_000);
    const events: EngineEvent[] = [];
    const gh = github(options.versions);
    const launched: string[] = [];
    const updates = new AppUpdates({
      appVersion: options.appVersion ?? "0.4.0",
      clock,
      checkFetch: gh.fetch,
      installer: { fetch: gh.fetch, dir: path.join(tempDir(), "ARIA-update"), launch: (file) => launched.push(file) },
      jitter: 0,
      ...(options.channel ? { channel: options.channel } : {}),
      ...(options.autoCheck ? { autoCheck: options.autoCheck } : {}),
      emit: (event) => events.push(event),
      logFailure: () => () => undefined,
    });
    const found = () => events.flatMap((e) => (e.type === "available_update" ? [e.availableUpdate?.version ?? null] : []));
    return { updates, clock, events, gh, launched, found };
  }

  it("reads GitHub's latest release on Stable, and its newest releases on Preview", async () => {
    let channel: "stable" | "preview" = "stable";
    const { updates, gh } = make({ versions: ["0.4.1", "0.5.0-beta.1"], channel: () => channel });
    expect(await updates.checkNow()).toMatchObject({ status: "available", update: { version: "0.4.1" } });
    expect([latestReads(gh.asked), listReads(gh.asked)]).toEqual([1, 0]);

    channel = "preview";
    expect(await updates.checkNow()).toMatchObject({ status: "available", update: { version: "0.5.0-beta.1", prerelease: true } });
    expect([latestReads(gh.asked), listReads(gh.asked)]).toEqual([1, 1]);
    updates.stop();
  });

  it("downloads and hands over a pre-release's installer", async () => {
    const { updates, launched, events } = make({ versions: ["0.5.0-beta.1"], channel: () => "preview" });
    await updates.checkNow();
    updates.install();
    for (let i = 0; i < 200 && launched.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(launched.map((file) => path.basename(file))).toEqual(["ARIA-Setup-0.5.0-beta.1.exe"]);
    expect(events.filter((e) => e.type === "update_status").at(-1)).toEqual({
      type: "update_status",
      updateStatus: { phase: "installing", version: "0.5.0-beta.1" },
    });
  });

  it("switched to Preview, checks at once; back on Stable, drops the pre-release at once and reads the latest release", async () => {
    let channel: "stable" | "preview" = "stable";
    const { updates, gh, found } = make({ versions: ["0.4.0", "0.5.0-beta.1"], channel: () => channel });
    updates.start();
    await flush();
    expect(updates.availableUpdate()).toBeUndefined();

    channel = "preview";
    updates.channelChanged();
    await flush();
    expect(listReads(gh.asked)).toBe(1);
    expect(updates.availableUpdate()?.version).toBe("0.5.0-beta.1");

    channel = "stable";
    updates.channelChanged();
    // Before GitHub answers: Stable doesn't offer it.
    expect(updates.availableUpdate()).toBeUndefined();
    await flush();
    expect(latestReads(gh.asked)).toBe(2);
    expect(found()).toEqual(["0.5.0-beta.1", null]);
    updates.stop();
  });

  it("with the automatic check off, a switch reads nothing, but Stable still drops a pre-release", async () => {
    let channel: "stable" | "preview" = "preview";
    const { updates, gh } = make({ versions: ["0.5.0-beta.1"], channel: () => channel, autoCheck: () => false });
    updates.start();
    await updates.checkNow();
    expect(updates.availableUpdate()?.version).toBe("0.5.0-beta.1");
    const reads = gh.asked.length;

    channel = "stable";
    updates.channelChanged();
    await flush();
    expect(gh.asked.length).toBe(reads);
    expect(updates.availableUpdate()).toBeUndefined();

    channel = "preview";
    updates.channelChanged();
    await flush();
    expect(gh.asked.length).toBe(reads);
    updates.stop();
  });

  it("leaves a pre-release you've started installing as it is when you switch back to Stable, and reads nothing", async () => {
    let channel: "stable" | "preview" = "preview";
    const { updates, gh } = make({ versions: ["0.4.1", "0.5.0-beta.1"], channel: () => channel });
    updates.start();
    await flush();
    expect(updates.availableUpdate()?.version).toBe("0.5.0-beta.1");
    updates.install();
    expect(updates.updateStatus()).toMatchObject({ phase: "downloading", version: "0.5.0-beta.1" });
    const reads = latestReads(gh.asked) + listReads(gh.asked);
    channel = "stable";
    updates.channelChanged();
    await flush();
    expect(updates.availableUpdate()?.version).toBe("0.5.0-beta.1");
    expect(latestReads(gh.asked) + listReads(gh.asked)).toBe(reads);
    updates.stop();
  });

  it("a check that runs while the channel changes runs again, so its answer is the new channel's", async () => {
    let channel: "stable" | "preview" = "stable";
    const gh = github(["0.4.1", "0.5.0-beta.1"]);
    let release: (() => void) | undefined;
    const slow: FetchLike = async (input, init) => {
      if (input === ARIA_LATEST_RELEASE_URL && !release) await new Promise<void>((resolve) => (release = resolve));
      return gh.fetch(input, init);
    };
    const updates = new AppUpdates({
      appVersion: "0.4.0",
      clock: new ManualClock(1_000_000),
      checkFetch: slow,
      jitter: 0,
      channel: () => channel,
      emit: () => undefined,
      logFailure: () => () => undefined,
    });
    updates.start();
    const checking = updates.checkNow();
    await flush();
    channel = "preview";
    updates.channelChanged();
    release!();
    expect(await checking).toMatchObject({ status: "available", update: { version: "0.5.0-beta.1" } });
    expect(updates.availableUpdate()?.version).toBe("0.5.0-beta.1");
    expect(gh.asked).toEqual([ARIA_LATEST_RELEASE_URL, ARIA_RELEASES_URL]);
    updates.stop();
  });

  it("on Stable, a preview build is offered the release that follows it, and nothing older", async () => {
    const { updates, gh } = make({ versions: ["0.4.0"], appVersion: "0.5.0-beta.2" });
    expect(await updates.checkNow()).toEqual({ status: "latest" });
    gh.set(["0.4.0", "0.5.0"]);
    expect(await updates.checkNow()).toMatchObject({ status: "available", update: { version: "0.5.0" } });
    updates.stop();
  });
});

describe("AriaEngine: the update channel setting (D93)", () => {
  it("is Stable by default, and Preview finds a pre-release at once and stays on after a restart", async () => {
    const base = tempDir();
    const projects = path.join(base, "GitHub");
    commitFile(makeRepo(projects, "Moonrise"), "README.md", "# Moonrise\n", "Initial commit");
    const gh = github(["0.4.0", "0.5.0-beta.1"]);
    const make = () => {
      const engine = new AriaEngine({
        dataDir: path.join(base, "data"),
        runtime: new FakeRuntime(),
        projectRoots: [projects],
        resumeSettleMs: 10,
        worktreeRoot: path.join(base, "wt"),
        appVersion: "0.4.0",
        attentionClock: new ManualClock(5_000_000),
        watchJitter: 0,
        updateCheckFetch: gh.fetch,
      });
      engines.push(engine);
      return engine;
    };
    const first = make();
    expect(first.attentionSettings().updateChannel).toBe("stable");
    await first.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(first.getState().availableUpdate).toBeUndefined();

    expect(first.setAttention({ updateChannel: "preview" }).updateChannel).toBe("preview");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(first.getState().availableUpdate).toMatchObject({ version: "0.5.0-beta.1", prerelease: true });
    // Setting it again changes nothing, so it reads nothing.
    const reads = gh.asked.length;
    first.setAttention({ updateChannel: "preview" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gh.asked.length).toBe(reads);
    await first.stop();

    const second = make();
    await second.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(second.getState().availableUpdate?.version).toBe("0.5.0-beta.1");
    expect(await second.checkForAppUpdate()).toMatchObject({ status: "available", update: { version: "0.5.0-beta.1" } });
  });
});

describe("What's New across previews (D93)", () => {
  const notes: ReleaseNoteEntry[] = [
    { version: "0.5.0", date: "2026-12-10", headline: "The release", features: [], fixes: [] },
    { version: "0.5.0-beta.2", date: "2026-12-05", headline: "The second preview", features: [], fixes: [] },
    { version: "0.4.0", date: "2026-11-30", headline: "The last release", features: [], fixes: [] },
  ];

  it("counts a newer preview, and the release after a preview, as an update", () => {
    const stored = { lastSeenVersion: "0.5.0-beta.1", setupCompleted: true, tourCompleted: true, updatedAt: 1 };
    const toBeta2 = resolveOnboardingStartup(stored, "0.5.0-beta.2", 2, notes);
    expect(toBeta2.changed).toBe(true);
    expect(toBeta2.whatsNewReleases.map((r) => r.version)).toEqual(["0.5.0-beta.2"]);

    const toRelease = resolveOnboardingStartup({ ...stored, lastSeenVersion: "0.5.0-beta.2" }, "0.5.0", 3, notes);
    expect(toRelease.state.lastSeenVersion).toBe("0.5.0");
    expect(toRelease.whatsNewReleases.map((r) => r.version)).toEqual(["0.5.0"]);
  });

  it("doesn't show a release's notes in its own preview", () => {
    expect(releasesSince("0.4.0", "0.5.0-beta.2", notes).map((r) => r.version)).toEqual(["0.5.0-beta.2"]);
    expect(releasesSince("0.4.0", "0.5.0-beta.1", notes)).toEqual([]);
  });
});
