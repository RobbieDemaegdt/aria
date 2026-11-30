/**
 * From link… (D84): which links ARIA reads (https only, a GitHub file page as its raw file), how it reads one (redirects
 * checked by hand, no credentials, at most 256 KB, not a web page, a timeout), and the engine's check and Import (nothing
 * written before Import, which writes the text that was checked). No request leaves the test: every fetch is a stub.
 * Fictional trackers only: Acme Tracker (the fixture).
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { FetchLike } from "../src/github/fetch.ts";
import { AriaEngine, FakeRuntime } from "../src/index.ts";
import { configHash, MAX_CONFIG_BYTES } from "../src/trackers/config/load.ts";
import { linkUrl, MAX_LINK_REDIRECTS, readConfigLink } from "../src/trackers/link.ts";
import "./no-network.ts";

const ACME_TEXT = readFileSync(fileURLToPath(new URL("./fixtures/trackers/acme.json", import.meta.url)), "utf8");
const LINK = "https://configs.example.com/trackers/acme.json";

type Answer = { status?: number; body?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string> };
/** A fetch that answers from `answers` by URL (404 otherwise), and records each request. */
function stub(answers: Record<string, Answer>) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const answer = answers[url];
    if (!answer) return new Response("Not found", { status: 404 });
    return new Response(answer.body ?? null, { status: answer.status ?? 200, headers: answer.headers ?? {} });
  };
  return { fetch, calls };
}

describe("which links ARIA reads", () => {
  it("reads an https link as it is, without its fragment", () => {
    const read = linkUrl(`  ${LINK}#top `);
    expect(read.ok && read.url.toString()).toBe(LINK);
  });

  it("reads a github.com file page as its raw file", () => {
    const read = linkUrl("https://github.com/acme-team/configs/blob/main/trackers/acme.json?plain=1");
    expect(read.ok && read.url.toString()).toBe("https://raw.githubusercontent.com/acme-team/configs/main/trackers/acme.json");
    // Another page of github.com, or another host's /blob/, stays as it is.
    expect(linkUrl("https://github.com/acme-team/configs/raw/main/acme.json")).toMatchObject({ ok: true });
    const other = linkUrl("https://git.example.com/acme/configs/blob/main/acme.json");
    expect(other.ok && other.url.hostname).toBe("git.example.com");
  });

  it("refuses what isn't a link, a link that isn't https, and a user name or password in it", () => {
    expect(linkUrl("acme.json")).toEqual({ ok: false, error: "That isn't a link. Paste the config file's https:// link." });
    expect(linkUrl("http://configs.example.com/acme.json")).toEqual({ ok: false, error: "ARIA imports a config only from an https:// link." });
    expect(linkUrl("file:///C:/acme.json")).toMatchObject({ ok: false, error: expect.stringContaining("https://") });
    expect(linkUrl("https://me:secret@configs.example.com/acme.json")).toMatchObject({ ok: false, error: expect.stringContaining("user name or password") });
  });
});

describe("reading a link", () => {
  it("reads the file with no cookies, no credentials and no redirect followed by the fetch itself", async () => {
    const { fetch, calls } = stub({ [LINK]: { body: ACME_TEXT, headers: { "content-type": "application/json" } } });
    expect(await readConfigLink(LINK, fetch)).toEqual({ ok: true, link: LINK, url: LINK, text: ACME_TEXT });
    expect(calls).toHaveLength(1);
    const init = calls[0]!.init!;
    expect(init).toMatchObject({ method: "GET", redirect: "manual", credentials: "omit", cache: "no-store" });
    const headers = new Headers(init.headers);
    expect([...headers.keys()].sort()).toEqual(["accept", "user-agent"]);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("follows https redirects, at most 5, and says where the file came from", async () => {
    const final = "https://cdn.example.net/acme.json";
    const { fetch, calls } = stub({
      [LINK]: { status: 302, headers: { location: "/trackers/v2/acme.json" } },
      "https://configs.example.com/trackers/v2/acme.json": { status: 301, headers: { location: final } },
      [final]: { body: ACME_TEXT },
    });
    expect(await readConfigLink(LINK, fetch)).toEqual({ ok: true, link: LINK, url: final, text: ACME_TEXT });
    expect(calls.map((c) => c.url)).toEqual([LINK, "https://configs.example.com/trackers/v2/acme.json", final]);

    const loop: Record<string, Answer> = {};
    for (let i = 0; i <= MAX_LINK_REDIRECTS + 1; i++) loop[`https://configs.example.com/${i}`] = { status: 307, headers: { location: `/${i + 1}` } };
    const looped = stub(loop);
    expect(await readConfigLink("https://configs.example.com/0", looped.fetch)).toEqual({ ok: false, error: "The link redirected more than 5 times, so ARIA stopped." });
    expect(looped.calls).toHaveLength(MAX_LINK_REDIRECTS + 1);
  });

  it("refuses a redirect to a link that isn't https, or one that doesn't say where to", async () => {
    const plain = stub({ [LINK]: { status: 302, headers: { location: "http://configs.example.com/acme.json" } } });
    expect(await readConfigLink(LINK, plain.fetch)).toEqual({
      ok: false,
      error: "configs.example.com redirected elsewhere. ARIA imports a config only from an https:// link.",
    });
    expect(plain.calls).toHaveLength(1);
    expect(await readConfigLink(LINK, stub({ [LINK]: { status: 302 } }).fetch)).toEqual({ ok: false, error: "configs.example.com redirected without saying where to." });
  });

  it("says what the server answered, and what to do for a file behind a sign-in", async () => {
    expect(await readConfigLink(LINK, stub({}).fetch)).toEqual({
      ok: false,
      error: "configs.example.com answered 404. A file that needs a sign-in can't be read from its link: download the file and use Import config….",
    });
    expect(await readConfigLink(LINK, stub({ [LINK]: { status: 500, body: "oops" } }).fetch)).toEqual({ ok: false, error: "configs.example.com answered 500." });
  });

  it("refuses a web page, a file larger than 256 KB, text that isn't UTF-8, and an empty file", async () => {
    const page = await readConfigLink(LINK, stub({ [LINK]: { body: "<html></html>", headers: { "content-type": "text/html; charset=utf-8" } } }).fetch);
    expect(page).toMatchObject({ ok: false, error: expect.stringContaining("sent a web page, not a config file") });
    // Without a content type: the text itself says so.
    expect(await readConfigLink(LINK, stub({ [LINK]: { body: "\n  <!DOCTYPE html><html>" } }).fetch)).toMatchObject({ ok: false, error: expect.stringContaining("web page") });
    const big = " ".repeat(MAX_CONFIG_BYTES + 1);
    expect(await readConfigLink(LINK, stub({ [LINK]: { body: big, headers: { "content-length": String(big.length) } } }).fetch)).toEqual({
      ok: false,
      error: "The file is larger than 256 KB, the most a config may be.",
    });
    // A body larger than it says (or that says nothing) is cut off as it arrives.
    expect(await readConfigLink(LINK, stub({ [LINK]: { body: new TextEncoder().encode(big) } }).fetch)).toMatchObject({ ok: false, error: expect.stringContaining("larger than 256 KB") });
    expect(await readConfigLink(LINK, stub({ [LINK]: { body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]) } }).fetch)).toEqual({ ok: false, error: "The file isn't UTF-8 text, so it isn't a config." });
    expect(await readConfigLink(LINK, stub({ [LINK]: { body: "  \n" } }).fetch)).toEqual({ ok: false, error: "configs.example.com sent an empty file." });
  });

  it("gives up on a server that doesn't answer in time, and says when the network fails", async () => {
    const silent: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
    expect(await readConfigLink(LINK, silent, { timeoutMs: 20 })).toMatchObject({ ok: false, error: expect.stringContaining("configs.example.com didn't send the file within") });
    const down: FetchLike = async () => {
      throw new TypeError("getaddrinfo ENOTFOUND configs.example.com");
    };
    expect(await readConfigLink(LINK, down)).toEqual({ ok: false, error: "ARIA couldn't read the link from configs.example.com: getaddrinfo ENOTFOUND configs.example.com" });
  });
});

describe("the engine's check and Import", () => {
  const dirs: string[] = [];
  const engines: AriaEngine[] = [];
  afterEach(async () => {
    while (engines.length > 0) await engines.pop()!.stop();
    while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function started(answers: Record<string, Answer>) {
    const base = mkdtempSync(path.join(os.tmpdir(), "aria-tracker-link-"));
    dirs.push(base);
    const dataDir = path.join(base, "data");
    const folder = path.join(dataDir, "trackers");
    mkdirSync(folder, { recursive: true });
    const { fetch, calls } = stub(answers);
    const engine = new AriaEngine({ dataDir, runtime: new FakeRuntime(), projectRoots: [], watchJitter: 0, trackerLinkFetch: fetch });
    engines.push(engine);
    await engine.start();
    return { engine, folder, calls };
  }

  it("checks the link's file and writes nothing; Import writes the text that was checked, once", async () => {
    const { engine, folder, calls } = await started({ [LINK]: { body: ACME_TEXT } });
    const check = await engine.checkTrackerLink({ url: LINK });
    if (check.status !== "ready") throw new Error(JSON.stringify(check));
    expect(check).toMatchObject({
      link: LINK,
      url: LINK,
      id: "acme",
      label: "Acme Tracker",
      file: "acme.json",
      hash: configHash(ACME_TEXT),
      reads: ["list_my_issues", "get_issues", "list_worklogs", "get_current_user"],
      reserved: ["add_worklogs", "update_worklog", "delete_worklogs"],
      text: ACME_TEXT,
    });
    expect(check.token).toMatch(/^[0-9a-f]{24}$/);
    expect(check).not.toHaveProperty("exists");
    expect(readdirSync(folder)).toEqual([]);

    expect(engine.importTrackerLink({ token: check.token })).toMatchObject({ status: "imported", id: "acme", file: "acme.json", hash: check.hash, replaced: false });
    expect(readFileSync(path.join(folder, "acme.json"), "utf8")).toBe(ACME_TEXT);
    // Import didn't read the link again, and its token is spent.
    expect(calls).toHaveLength(1);
    expect(engine.importTrackerLink({ token: check.token })).toEqual({ status: "failed", error: "That check is too old, or ARIA restarted since. Check the link again." });
    expect(engine.getState().integrations.tracker?.configs.map((c) => c.file)).toEqual(["acme.json"]);
  });

  it("names the file already there, and replaces it only when told to", async () => {
    const { engine, folder } = await started({ [LINK]: { body: ACME_TEXT.replace('"Acme Tracker"', '"Acme Tracker 2"') } });
    writeFileSync(path.join(folder, "acme.json"), ACME_TEXT);
    const check = await engine.checkTrackerLink({ url: LINK });
    if (check.status !== "ready") throw new Error(JSON.stringify(check));
    expect(check.exists).toEqual({ existingHash: configHash(ACME_TEXT), active: false });
    expect(engine.importTrackerLink({ token: check.token })).toEqual({ status: "failed", error: "acme.json is in the trackers folder now. Check the link again to replace it." });
    expect(readFileSync(path.join(folder, "acme.json"), "utf8")).toBe(ACME_TEXT);
    expect(engine.importTrackerLink({ token: check.token, replace: true })).toMatchObject({ status: "imported", replaced: true, label: "Acme Tracker 2" });
    expect(readFileSync(path.join(folder, "acme.json"), "utf8")).toBe(check.text);
  });

  it("says why a file isn't a config, or why the link couldn't be read, and keeps nothing", async () => {
    const { engine, folder } = await started({ [LINK]: { body: '{ "schema": 1, "id": "acme" }' } });
    const invalid = await engine.checkTrackerLink({ url: LINK });
    expect(invalid).toMatchObject({ status: "invalid", link: LINK, url: LINK });
    expect(invalid.status === "invalid" && invalid.errors.length).toBeGreaterThan(0);
    expect(await engine.checkTrackerLink({ url: "http://configs.example.com/acme.json" })).toEqual({ status: "failed", error: "ARIA imports a config only from an https:// link." });
    expect(await engine.checkTrackerLink({ url: "https://configs.example.com/missing.json" })).toMatchObject({ status: "failed", error: expect.stringContaining("answered 404") });
    expect(engine.importTrackerLink({ token: "0".repeat(24) })).toMatchObject({ status: "failed" });
    expect(readdirSync(folder)).toEqual([]);
  });

  it("keeps the last 5 checks", async () => {
    const { engine } = await started({ [LINK]: { body: ACME_TEXT } });
    const tokens: string[] = [];
    for (let i = 0; i < 6; i++) {
      const check = await engine.checkTrackerLink({ url: LINK });
      if (check.status !== "ready") throw new Error(JSON.stringify(check));
      tokens.push(check.token);
    }
    expect(engine.importTrackerLink({ token: tokens[0]! })).toMatchObject({ status: "failed" });
    expect(engine.importTrackerLink({ token: tokens[5]! })).toMatchObject({ status: "imported" });
  });

  describe("Check link again (D85)", () => {
    const configs = (engine: AriaEngine) => engine.getState().integrations.tracker?.configs ?? [];
    const comet = (label = "Comet Board") => ACME_TEXT.replace('"id": "acme"', '"id": "comet"').replace('"Acme Tracker"', `"${label}"`);

    it("keeps the link a config was imported from, and its hash then, over a restart", async () => {
      const { engine, folder } = await started({ [LINK]: { body: comet() } });
      const check = await engine.checkTrackerLink({ url: `  ${LINK}  ` });
      if (check.status !== "ready") throw new Error(JSON.stringify(check));
      engine.importTrackerLink({ token: check.token });
      expect(configs(engine).find((c) => c.file === "comet.json")?.link).toEqual({ url: LINK, hash: check.hash });
      // A file put there another way has none.
      writeFileSync(path.join(folder, "acme.json"), ACME_TEXT);
      await engine.refreshIntegrations().catch(() => undefined);
      expect(configs(engine).find((c) => c.file === "acme.json")).not.toHaveProperty("link");

      const dataDir = path.dirname(folder);
      await engines.pop()!.stop();
      const again = new AriaEngine({ dataDir, runtime: new FakeRuntime(), projectRoots: [], watchJitter: 0 });
      engines.push(again);
      await again.start();
      expect(configs(again).find((c) => c.file === "comet.json")?.link).toEqual({ url: LINK, hash: check.hash });
    });

    it("says when the file changed here since, keeps the link when the link's newer file replaces it, and forgets it when another file does", async () => {
      const answers: Record<string, Answer> = { [LINK]: { body: comet() } };
      const { engine, folder } = await started(answers);
      const first = await engine.checkTrackerLink({ url: LINK });
      if (first.status !== "ready") throw new Error(JSON.stringify(first));
      engine.importTrackerLink({ token: first.token });

      // Changed by hand: the listing's hash is the file's, the link's is the one imported.
      writeFileSync(path.join(folder, "comet.json"), comet("Comet Board (mine)"));
      await engine.refreshIntegrations().catch(() => undefined);
      const edited = configs(engine).find((c) => c.file === "comet.json")!;
      expect(edited.hash).not.toBe(first.hash);
      expect(edited.link).toEqual({ url: LINK, hash: first.hash });

      // A newer version at the link: the check says the file is there, and Replace keeps the link with the new hash.
      answers[LINK] = { body: comet("Comet Board 2") };
      const newer = await engine.checkTrackerLink({ url: LINK });
      if (newer.status !== "ready") throw new Error(JSON.stringify(newer));
      expect(newer.exists).toEqual({ existingHash: edited.hash, active: false });
      expect(engine.importTrackerLink({ token: newer.token, replace: true })).toMatchObject({ status: "imported", replaced: true, label: "Comet Board 2" });
      expect(configs(engine).find((c) => c.file === "comet.json")?.link).toEqual({ url: LINK, hash: newer.hash });

      // Import config… of another file into it: the link isn't that file's any more.
      expect(engine.importTrackerConfig(comet("Comet Board (picked)"), { replace: true })).toMatchObject({ status: "imported" });
      expect(configs(engine).find((c) => c.file === "comet.json")).not.toHaveProperty("link");
    });

    it("forgets the link of a file that left the folder", async () => {
      const { engine, folder } = await started({ [LINK]: { body: comet() } });
      const check = await engine.checkTrackerLink({ url: LINK });
      if (check.status !== "ready") throw new Error(JSON.stringify(check));
      engine.importTrackerLink({ token: check.token });
      rmSync(path.join(folder, "comet.json"));
      await engine.refreshIntegrations().catch(() => undefined);
      // Put back by hand: a file of that name, but not the one imported from the link.
      writeFileSync(path.join(folder, "comet.json"), comet());
      await engine.refreshIntegrations().catch(() => undefined);
      expect(configs(engine).find((c) => c.file === "comet.json")).not.toHaveProperty("link");
    });
  });
});
