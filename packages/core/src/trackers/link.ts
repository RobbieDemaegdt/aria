/**
 * From link… (D84): a tracker config's file read from an https link, for the engine to check as Import config… checks a
 * picked file. Only https, a redirect too (at most 5); no cookies, no credentials and no token go with a request; at most
 * 256 KB, in 20 seconds. A github.com file page's link is read as its raw file. Nothing is written here: the engine keeps
 * what it checked until you click Import.
 */
import type { FetchLike } from "../github/fetch.ts";
import type { Store } from "../store/store.ts";
import { ignoreCleanupFailure } from "../util/ignore.ts";
import { MAX_CONFIG_BYTES } from "./config/load.ts";

export const MAX_LINK_REDIRECTS = 5;
export const LINK_TIMEOUT_MS = 20_000;

export type LinkRead = { ok: true; link: string; url: string; text: string } | { ok: false; error: string };
type Body = { ok: true; text: string } | { ok: false; error: string };

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const DOWNLOAD_INSTEAD = "download the file and use Import config…";
const BOM = "﻿";
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const letGo = (response: Response) => response.body?.cancel().catch(ignoreCleanupFailure);

/** A link ARIA may read: https, with no user name or password in it. */
function httpsProblem(url: URL): string | undefined {
  if (url.protocol !== "https:") return "ARIA imports a config only from an https:// link.";
  if (url.username || url.password) return `ARIA doesn't send a user name or password with a link: ${DOWNLOAD_INSTEAD}.`;
  return undefined;
}

/** What ARIA reads for a pasted link: the link itself, or a github.com file page's raw file. Its fragment is dropped. */
export function linkUrl(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, error: "That isn't a link. Paste the config file's https:// link." };
  }
  const problem = httpsProblem(url);
  if (problem) return { ok: false, error: problem };
  url.hash = "";
  const page = url.hostname === "github.com" && !url.port ? /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(url.pathname) : null;
  if (page) return { ok: true, url: new URL(`https://raw.githubusercontent.com/${page[1]}/${page[2]}/${page[3]}`) };
  return { ok: true, url };
}

/** The answer's text: at most 256 KB of UTF-8, and not a web page. */
async function bodyText(response: Response, host: string): Promise<Body> {
  const tooLarge: Body = { ok: false, error: `The file is larger than ${MAX_CONFIG_BYTES / 1024} KB, the most a config may be.` };
  const webPage: Body = { ok: false, error: `${host} sent a web page, not a config file. Use the link to the file itself (on GitHub, the one Raw opens).` };
  const length = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(length) && length > MAX_CONFIG_BYTES) {
    await letGo(response);
    return tooLarge;
  }
  if (/^\s*text\/html\b/i.test(response.headers.get("content-type") ?? "")) {
    await letGo(response);
    return webPage;
  }
  const chunks: Uint8Array[] = [];
  let received = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_CONFIG_BYTES) {
        await reader.cancel().catch(ignoreCleanupFailure);
        return tooLarge;
      }
      chunks.push(value);
    }
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  } catch {
    return { ok: false, error: "The file isn't UTF-8 text, so it isn't a config." };
  }
  const start = (text.startsWith(BOM) ? text.slice(1) : text).trimStart();
  if (!start) return { ok: false, error: `${host} sent an empty file.` };
  if (start.startsWith("<")) return webPage;
  return { ok: true, text };
}

/**
 * Reads the config file a link names. Each redirect is checked (https, no credentials) and followed here, at most 5;
 * `fetch` follows none itself. An answer that isn't 2xx, a web page, more than 256 KB, or text that isn't UTF-8 is
 * refused with a sentence for the window.
 */
export async function readConfigLink(raw: string, fetch: FetchLike, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<LinkRead> {
  const link = raw.trim();
  const start = linkUrl(link);
  if (!start.ok) return start;
  const timeoutMs = options.timeoutMs ?? LINK_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let url = start.url;
  try {
    for (let hop = 0; ; hop++) {
      const response = await fetch(url.toString(), {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        cache: "no-store",
        headers: { accept: "application/json, text/plain;q=0.9, */*;q=0.1", "user-agent": "ARIA" },
        signal,
      });
      if (REDIRECTS.has(response.status)) {
        await letGo(response);
        if (hop >= MAX_LINK_REDIRECTS) return { ok: false, error: `The link redirected more than ${MAX_LINK_REDIRECTS} times, so ARIA stopped.` };
        const location = response.headers.get("location");
        if (!location) return { ok: false, error: `${url.host} redirected without saying where to.` };
        let next: URL;
        try {
          next = new URL(location, url);
        } catch {
          return { ok: false, error: `${url.host} redirected to something that isn't a link.` };
        }
        const problem = httpsProblem(next);
        if (problem) return { ok: false, error: `${url.host} redirected elsewhere. ${problem}` };
        url = next;
        continue;
      }
      if (!response.ok) {
        await letGo(response);
        const signIn = [401, 403, 404].includes(response.status) ? ` A file that needs a sign-in can't be read from its link: ${DOWNLOAD_INSTEAD}.` : "";
        return { ok: false, error: `${url.host} answered ${response.status}.${signIn}` };
      }
      const body = await bodyText(response, url.host);
      return body.ok ? { ok: true, link, url: url.toString(), text: body.text } : body;
    }
  } catch (error) {
    if (timeout.aborted) return { ok: false, error: `${url.host} didn't send the file within ${Math.round(timeoutMs / 1000)} seconds.` };
    if (options.signal?.aborted) return { ok: false, error: "The check was stopped." };
    return { ok: false, error: `ARIA couldn't read the link from ${url.host}: ${errorText(error)}` };
  }
}

/**
 * Check link again (D85): the link each file of the trackers folder was imported from with From link…, and the hash it
 * had then, kept in ARIA's settings (the config file has no key for it). Import config… or a draft's Import into that
 * file forgets it, and so does the file leaving the folder. Nothing reads a link on its own: only your click.
 */
export const TRACKER_LINKS_SETTING = "integrations.trackerLinks";

export interface ConfigLink {
  /** The link as you pasted it. */
  url: string;
  /** The config's hash when it was imported from the link. */
  hash: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The kept links, by file, as far as they are well formed. */
export function readConfigLinks(db: Store): Record<string, ConfigLink> {
  const raw = db.getSetting<unknown>(TRACKER_LINKS_SETTING);
  if (!isRecord(raw)) return {};
  const links: Record<string, ConfigLink> = {};
  for (const [file, value] of Object.entries(raw)) {
    if (!/^[a-z][a-z0-9-]{1,31}\.json$/.test(file) || !isRecord(value)) continue;
    const { url, hash } = value;
    if (typeof url === "string" && url.startsWith("https://") && typeof hash === "string" && /^[0-9a-f]{8}$/.test(hash)) links[file] = { url, hash };
  }
  return links;
}

/** Keeps `link` for `file`, or forgets the file's link (undefined). */
export function setConfigLink(db: Store, file: string, link: ConfigLink | undefined): void {
  const links = readConfigLinks(db);
  if (link) links[file] = { url: link.url, hash: link.hash };
  else if (file in links) delete links[file];
  else return;
  db.setSetting(TRACKER_LINKS_SETTING, links);
}

/** Forgets the links of files that aren't in the trackers folder any more. */
export function keepConfigLinks(db: Store, files: ReadonlySet<string>): void {
  const links = readConfigLinks(db);
  const kept = Object.fromEntries(Object.entries(links).filter(([file]) => files.has(file)));
  if (Object.keys(kept).length !== Object.keys(links).length) db.setSetting(TRACKER_LINKS_SETTING, kept);
}
