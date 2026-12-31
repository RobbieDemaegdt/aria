/**
 * ARIA's own sign-in to a remote MCP server (docs/standalone-harness-plan.md, Phase 2; D92). Copilot's runtime signs in
 * as the Copilot CLI's app, and ARIA won't present another client's identity, so ARIA signs in only as an app registered
 * for it: your organization's, by its client ID. Work IQ's sign-in server (Microsoft Entra ID) offers no
 * self-registration (spike 18), so without such an app its servers stay with Copilot's runtime and the sign-in there.
 *
 * It's in addition to Copilot's sign-in, not instead of it: sessions on Copilot's runtime keep using that one. ARIA's own
 * is for what ARIA does itself: its MCP client (Test, approved writes with no model in between, the tracker's direct
 * reads) and sessions on ARIA's own runtime.
 *
 * Two ways in: the browser (the authorization code flow with PKCE, back to `http://localhost:<port>`), or a code you
 * enter on the provider's page (the device code flow). Tokens are kept encrypted (the desktop app's keychain record),
 * bound to the server's address: when it moves, it needs signing in again. An access token is refreshed shortly before
 * it expires, and a refresh the provider refuses ends the sign-in.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { discoverOAuthProtectedResourceMetadata, extractResourceMetadataUrl } from "@modelcontextprotocol/sdk/client/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { SignInOutcome } from "../runtime/types.ts";
import { ignoreCleanupFailure } from "../util/ignore.ts";
import { isLoopbackHost } from "./config.ts";
import { untrusted, urlKey } from "./rules.ts";

export const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** An access token is refreshed this long before it expires. */
const REFRESH_EARLY_MS = 2 * 60_000;
const CLIENT_ID_MAX = 200;
const DEVICE_SCOPE = "urn:ietf:params:oauth:grant-type:device_code";
/** Microsoft Entra ID: its sign-in server, and the shared authorities an app of one organization can't use. */
const ENTRA_HOST = "login.microsoftonline.com";
const ENTRA_SHARED = new Set(["organizations", "common"]);

/** The app ARIA signs in as, for one server. */
export interface AriaSignInApp {
  /** The app's client ID, as its provider registered it. */
  clientId: string;
  /** Microsoft Entra ID only: the directory (tenant ID or domain) of an app registered for one organization. */
  tenant?: string;
  /** A code entered on the provider's page instead of a browser redirect. */
  useCode?: boolean;
}

interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms. */
  expiresAt?: number;
  tokenEndpoint: string;
  scope: string;
  resource?: string;
}

/** One server's sign-in as kept: the app, the address it's for, and the tokens once signed in. */
export interface StoredAriaSignIn {
  app: AriaSignInApp;
  /** The server's address it's for (`urlKey`). */
  urlKey: string;
  tokens?: StoredTokens;
}

/** Where the sign-ins are kept: the desktop app's keychain record (`secretRecord`), or memory. */
export interface AriaSignInStore {
  read(): Record<string, StoredAriaSignIn>;
  update(change: (current: Record<string, StoredAriaSignIn>) => Record<string, StoredAriaSignIn>): void;
}

export function memoryAriaSignInStore(initial: Record<string, StoredAriaSignIn> = {}): AriaSignInStore {
  let all = structuredClone(initial);
  return {
    read: () => structuredClone(all),
    update: (change) => {
      all = structuredClone(change(structuredClone(all)));
    },
  };
}

export interface AriaSignInStatus {
  app: AriaSignInApp;
  /** ARIA holds tokens for the server at its current address. */
  signedIn: boolean;
}

export interface AriaSignInStart {
  /** The page to open: the provider's sign-in page, or where the code is entered. */
  url: string;
  /** The code to enter on that page (the device code flow). */
  userCode?: string;
  done: Promise<SignInOutcome>;
  cancel(): Promise<void>;
}

/** Where a browser sign-in comes back to. */
export interface SignInLoopback {
  redirectUri: string;
  /** The query of the request that carries `state`; other requests are turned away. */
  answer(state: string, signal: AbortSignal): Promise<URLSearchParams>;
  close(): void;
}

export interface AriaSignInsOptions {
  store: AriaSignInStore;
  /** For the sign-in server and the MCP server's first answer; tests pass their own. */
  fetch?: FetchLike;
  now?: () => number;
  /** Where a browser sign-in comes back to (a test's own); a loopback server on this PC by default. */
  loopback?: () => Promise<SignInLoopback>;
  log?: (line: string) => void;
}

const base64url = (bytes: Buffer) => bytes.toString("base64url");

/** What's wrong with an app's settings, or undefined. */
export function ariaSignInAppProblem(app: AriaSignInApp): string | undefined {
  const id = app.clientId.trim();
  if (!id || id.length > CLIENT_ID_MAX || !/^[\x21-\x7e]+$/.test(id)) return "Enter the app's client ID, as your organization registered it (no spaces).";
  if (app.tenant !== undefined && app.tenant.trim() !== "" && !/^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/.test(app.tenant.trim())) {
    return "The directory is a tenant ID or a domain (such as contoso.onmicrosoft.com).";
  }
  return undefined;
}

/** An `https://` address with no user name in it, from what a server published; else why not. */
function httpsEndpoint(raw: unknown, what: string): URL {
  if (typeof raw !== "string") throw new Error(`The sign-in server doesn't list its ${what}.`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`The sign-in server's ${what} isn't an address.`);
  }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error(`The sign-in server's ${what} isn't an https:// address ARIA uses.`);
  return url;
}

/** The provider's error, first line only (Entra adds trace and correlation ids on the next ones). */
function providerError(answer: { error?: unknown; error_description?: unknown }, status: number): string {
  const code = typeof answer.error === "string" ? answer.error : `HTTP ${status}`;
  const detail = typeof answer.error_description === "string" ? answer.error_description.split(/\r?\n/)[0]!.trim() : "";
  return untrusted(detail ? `${code}: ${detail}` : code, 400);
}

/** An Entra app of one organization signs in at that organization's authority, not the shared one. */
function withTenant(authorizationServer: URL, tenant: string | undefined): URL {
  if (!tenant?.trim() || authorizationServer.hostname !== ENTRA_HOST) return authorizationServer;
  const parts = authorizationServer.pathname.split("/");
  if (!parts[1] || !ENTRA_SHARED.has(parts[1].toLowerCase())) return authorizationServer;
  parts[1] = encodeURIComponent(tenant.trim());
  const next = new URL(authorizationServer);
  next.pathname = parts.join("/");
  return next;
}

/** Waits `ms`, or less when `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/** A loopback server on this PC, on IPv4 and (where there is one) IPv6, at one port: `localhost` reaches it either way. */
export async function openLoopback(): Promise<SignInLoopback> {
  const waiting = new Map<string, (query: URLSearchParams) => void>();
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const query = new URL(req.url ?? "/", "http://localhost").searchParams;
    const deliver = req.method === "GET" ? waiting.get(query.get("state") ?? "") : undefined;
    if (!deliver) {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("This isn't the sign-in ARIA is waiting for.");
      return;
    }
    const failed = query.has("error");
    res
      .writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
      .end(failed ? "The sign-in didn't finish. You can close this tab; ARIA says why." : "ARIA got the sign-in. You can close this tab.");
    deliver(query);
  };
  const listen = (server: Server, port: number, host: string) =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
  const v4 = createServer(handler);
  await listen(v4, 0, "127.0.0.1");
  const port = (v4.address() as AddressInfo).port;
  let v6: Server | undefined = createServer(handler);
  await listen(v6, port, "::1").catch(() => {
    v6 = undefined;
  });
  return {
    redirectUri: `http://localhost:${port}`,
    answer: (state, signal) =>
      new Promise((resolve, reject) => {
        const stop = () => {
          waiting.delete(state);
          reject(new Error("cancelled"));
        };
        if (signal.aborted) return stop();
        signal.addEventListener("abort", stop, { once: true });
        waiting.set(state, (query) => {
          waiting.delete(state);
          signal.removeEventListener("abort", stop);
          resolve(query);
        });
      }),
    close: () => {
      v4.close();
      v6?.close();
    },
  };
}

interface Discovered {
  authorizationEndpoint?: URL;
  tokenEndpoint: URL;
  deviceEndpoint?: URL;
  scope: string;
  /** RFC 8707's `resource`, sent where the provider takes it. */
  resource?: string;
}

/** Sign-ins of ARIA's own, per server (Customize › Integrations). */
export class AriaSignIns {
  private readonly fetch: FetchLike;
  private readonly now: () => number;
  private readonly refreshing = new Map<string, Promise<string | undefined>>();

  constructor(private readonly options: AriaSignInsOptions) {
    this.fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.now = options.now ?? Date.now;
  }

  private all(): Record<string, StoredAriaSignIn> {
    try {
      return this.options.store.read();
    } catch (error) {
      // No keychain today: nothing ARIA can use.
      this.options.log?.(`Couldn't read ARIA's sign-ins: ${error instanceof Error ? error.message : String(error)}`);
      return {};
    }
  }

  private entry(server: string, url: string | undefined): StoredAriaSignIn | undefined {
    const found = this.all()[server];
    return found && url !== undefined && found.urlKey === urlKey(url) ? found : undefined;
  }

  /** The app set for `server`, whatever its address. */
  app(server: string): AriaSignInApp | undefined {
    return this.all()[server]?.app;
  }

  /** The app set for `server` and whether ARIA holds tokens for its address `url`. */
  status(server: string, url: string | undefined): AriaSignInStatus | undefined {
    const found = this.all()[server];
    if (!found) return undefined;
    const tokens = url !== undefined && found.urlKey === urlKey(url) ? found.tokens : undefined;
    return { app: found.app, signedIn: Boolean(tokens && (tokens.refreshToken || tokens.expiresAt === undefined || tokens.expiresAt > this.now())) };
  }

  /** ARIA holds a sign-in for `server` at `url`. */
  holds(server: string, url: string | undefined): boolean {
    return this.status(server, url)?.signedIn === true;
  }

  /** Sets the app ARIA signs in to `server` as, or (null) forgets it and its tokens. Another app starts signed out. */
  setApp(server: string, url: string, app: AriaSignInApp | null): void {
    if (app) {
      const problem = ariaSignInAppProblem(app);
      if (problem) throw new Error(problem);
    }
    this.options.store.update((all) => {
      const next = { ...all };
      if (!app) {
        delete next[server];
        return next;
      }
      const clean: AriaSignInApp = { clientId: app.clientId.trim(), ...(app.tenant?.trim() ? { tenant: app.tenant.trim() } : {}), ...(app.useCode ? { useCode: true } : {}) };
      const before = all[server];
      const same = before && before.urlKey === urlKey(url) && before.app.clientId === clean.clientId && before.app.tenant === clean.tenant;
      next[server] = { app: clean, urlKey: urlKey(url), ...(same && before.tokens ? { tokens: before.tokens } : {}) };
      return next;
    });
  }

  /**
   * Runs `run`, which puts back what was stored before (undoing an import of settings). A sign-in that's still the same one keeps the
   * tokens it has now: a provider can take back a whole sign-in when an old token is used again.
   */
  putBack(run: () => void): void {
    const now = this.all();
    run();
    try {
      this.options.store.update((old) =>
        Object.fromEntries(
          Object.entries(old).map(([server, was]) => {
            const is = now[server];
            const same = is !== undefined && is.urlKey === was.urlKey && is.app.clientId === was.app.clientId && is.app.tenant === was.app.tenant;
            return [server, same ? { ...was, ...(is.tokens ? { tokens: is.tokens } : {}) } : was];
          }),
        ),
      );
    } catch (error) {
      // No keychain now: what was put back is still sealed, and as good as it was.
      this.options.log?.(`Couldn't look at ARIA's sign-ins after putting them back: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Forgets the server's app and tokens (the server is gone from ARIA's setup). */
  forget(server: string): void {
    if (this.all()[server]) this.options.store.update((all) => Object.fromEntries(Object.entries(all).filter(([name]) => name !== server)));
  }

  /**
   * An access token for `server` at `url`, refreshed first when it's about to expire; undefined when ARIA holds none
   * (or the provider refused the refresh: then it's signed out).
   */
  async tokenFor(server: string, url: string): Promise<string | undefined> {
    const found = this.entry(server, url);
    const tokens = found?.tokens;
    if (!found || !tokens) return undefined;
    const now = this.now();
    if (tokens.expiresAt === undefined || tokens.expiresAt - REFRESH_EARLY_MS > now) return tokens.accessToken;
    if (!tokens.refreshToken) return tokens.expiresAt > now ? tokens.accessToken : undefined;
    let running = this.refreshing.get(server);
    if (!running) {
      running = this.refresh(server, found).finally(() => this.refreshing.delete(server));
      this.refreshing.set(server, running);
    }
    return running;
  }

  private async refresh(server: string, found: StoredAriaSignIn): Promise<string | undefined> {
    const tokens = found.tokens!;
    let res: Response;
    try {
      res = await this.post(tokens.tokenEndpoint, {
        grant_type: "refresh_token",
        client_id: found.app.clientId,
        refresh_token: tokens.refreshToken!,
        scope: tokens.scope,
        ...(tokens.resource ? { resource: tokens.resource } : {}),
      });
    } catch (error) {
      // Offline for now: the token holds until it expires, and the next call tries again.
      this.options.log?.(`Couldn't refresh ARIA's sign-in to ${server}: ${error instanceof Error ? error.message : String(error)}`);
      return tokens.expiresAt !== undefined && tokens.expiresAt > this.now() ? tokens.accessToken : undefined;
    }
    const answer = await this.json(res);
    const next = this.tokensFrom(answer, { tokenEndpoint: tokens.tokenEndpoint, scope: tokens.scope, ...(tokens.resource ? { resource: tokens.resource } : {}) }, tokens.refreshToken);
    if (!next) {
      // Refused (expired, revoked, consent withdrawn): signed out until you sign in again.
      this.options.log?.(`${server} refused ARIA's sign-in (${providerError(answer, res.status)}): sign in again in Customize › Integrations.`);
      this.saveTokens(server, found.urlKey, undefined);
      return undefined;
    }
    this.saveTokens(server, found.urlKey, next);
    return next.accessToken;
  }

  private saveTokens(server: string, key: string, tokens: StoredTokens | undefined): void {
    this.options.store.update((all) => {
      const current = all[server];
      // Its app changed or it moved meanwhile: these tokens aren't its own any more.
      if (!current || current.urlKey !== key) return all;
      const { tokens: _old, ...rest } = current;
      return { ...all, [server]: tokens ? { ...rest, tokens } : rest };
    });
  }

  private post(endpoint: string | URL, form: Record<string, string>): Promise<Response> {
    return this.fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(form).toString(),
    });
  }

  private async json(res: Response): Promise<Record<string, unknown>> {
    try {
      const body = (await res.json()) as unknown;
      return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  /** Tokens from a token endpoint's answer, or undefined when it holds none ARIA can use. */
  private tokensFrom(answer: Record<string, unknown>, where: Pick<StoredTokens, "tokenEndpoint" | "scope" | "resource">, previousRefresh?: string): StoredTokens | undefined {
    const access = answer.access_token;
    if (typeof access !== "string" || !/^[\x21-\x7e]+$/.test(access)) return undefined;
    if (typeof answer.token_type === "string" && answer.token_type.toLowerCase() !== "bearer") return undefined;
    const refresh = typeof answer.refresh_token === "string" && /^[\x21-\x7e]+$/.test(answer.refresh_token) ? answer.refresh_token : previousRefresh;
    const expiresIn = Number(answer.expires_in);
    return {
      accessToken: access,
      ...(refresh ? { refreshToken: refresh } : {}),
      ...(Number.isFinite(expiresIn) && expiresIn > 0 ? { expiresAt: this.now() + expiresIn * 1000 } : {}),
      tokenEndpoint: where.tokenEndpoint,
      scope: where.scope,
      ...(where.resource ? { resource: where.resource } : {}),
    };
  }

  /** What signing in to `serverUrl` takes, from what the server and its sign-in server publish. */
  private async discover(server: string, serverUrl: string, app: AriaSignInApp, signal: AbortSignal): Promise<Discovered> {
    // An initialize without credentials: a server behind OAuth answers 401 and says where its metadata is.
    const first = await this.fetch(serverUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "aria", version: "0" } } }),
      signal,
    });
    await first.body?.cancel().catch(ignoreCleanupFailure);
    if (first.status !== 401) {
      throw new Error(first.ok ? `${server} answered without a sign-in: it doesn't need one.` : `${server} answered HTTP ${first.status} instead of asking for a sign-in.`);
    }
    const resourceMetadataUrl = extractResourceMetadataUrl(first);
    let resource: Awaited<ReturnType<typeof discoverOAuthProtectedResourceMetadata>>;
    try {
      resource = await discoverOAuthProtectedResourceMetadata(serverUrl, resourceMetadataUrl ? { resourceMetadataUrl } : {}, this.fetch);
    } catch (error) {
      throw new Error(`${server} doesn't say where to sign in (${error instanceof Error ? error.message : String(error)}), so ARIA can't sign in to it itself.`, { cause: error });
    }
    const authority = resource.authorization_servers?.[0];
    if (!authority) throw new Error(`${server} doesn't name a sign-in server, so ARIA can't sign in to it itself.`);
    const authorizationServer = withTenant(httpsEndpoint(authority, "address"), app.tenant);
    const meta = await this.publishedMetadata(authorizationServer, signal);
    if (!meta) throw new Error(`The sign-in server ${authorizationServer.hostname} publishes no metadata ARIA can read.`);

    const scopes = [...(resource.scopes_supported ?? [])];
    // A refresh token, where the provider gives one only when asked (Entra: offline_access).
    if (Array.isArray(meta.scopes_supported) && meta.scopes_supported.includes("offline_access") && !scopes.includes("offline_access")) scopes.push("offline_access");
    // Entra's v2.0 endpoints take the resource from the scopes and refuse a `resource` that doesn't match them.
    const sendResource = authorizationServer.hostname !== ENTRA_HOST && typeof resource.resource === "string";
    return {
      ...(app.useCode ? {} : { authorizationEndpoint: httpsEndpoint(meta.authorization_endpoint, "sign-in page") }),
      tokenEndpoint: httpsEndpoint(meta.token_endpoint, "token endpoint"),
      ...(meta.device_authorization_endpoint !== undefined ? { deviceEndpoint: httpsEndpoint(meta.device_authorization_endpoint, "device code endpoint") } : {}),
      scope: scopes.join(" "),
      ...(sendResource ? { resource: resource.resource } : {}),
    };
  }

  /**
   * The sign-in server's metadata as it publishes it: RFC 8414 first, then OpenID Connect discovery in both its forms.
   * Read here rather than through the MCP SDK's discovery, whose schema drops fields it doesn't know (Entra's
   * device_authorization_endpoint among them: spike 18).
   */
  private async publishedMetadata(authorizationServer: URL, signal: AbortSignal): Promise<Record<string, unknown> | undefined> {
    const issuerPath = authorizationServer.pathname.replace(/\/$/, "");
    const candidates = [
      `${authorizationServer.origin}/.well-known/oauth-authorization-server${issuerPath}`,
      `${authorizationServer.origin}/.well-known/openid-configuration${issuerPath}`,
      `${authorizationServer.origin}${issuerPath}/.well-known/openid-configuration`,
    ];
    for (const candidate of candidates) {
      try {
        const res = await this.fetch(candidate, { headers: { accept: "application/json" }, signal });
        if (res.ok) {
          const body = await this.json(res);
          if (Object.keys(body).length) return body;
        } else {
          await res.body?.cancel().catch(ignoreCleanupFailure);
        }
      } catch (error) {
        if (signal.aborted) throw error;
        // Try the next form.
      }
    }
    return undefined;
  }

  /**
   * Starts signing in to `server` at `serverUrl` as the app set for it: the page to open (and, for a code, the code),
   * and how it ends. One that doesn't finish within 5 minutes times out.
   */
  async begin(server: string, serverUrl: string, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<AriaSignInStart> {
    const found = this.all()[server];
    if (!found) throw new Error(`Set the app ARIA signs in to ${server} as first.`);
    const parsed = new URL(serverUrl);
    if (parsed.protocol !== "https:" || isLoopbackHost(parsed.hostname)) throw new Error(`${server} isn't a remote https:// server, so there's nothing to sign in to.`);
    const app = found.app;
    const key = urlKey(serverUrl);

    const abort = new AbortController();
    const onCaller = () => abort.abort();
    options.signal?.addEventListener("abort", onCaller, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, options.timeoutMs ?? SIGN_IN_TIMEOUT_MS);
    const finish = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onCaller);
    };
    const ended = (error: unknown): SignInOutcome =>
      timedOut ? { status: "timed_out" } : abort.signal.aborted ? { status: "cancelled" } : { status: "failed", error: untrusted(error instanceof Error ? error.message : String(error), 400) };
    const save = (tokens: StoredTokens): SignInOutcome => {
      // The app changed or the server moved while you signed in: these tokens aren't for what's set now.
      const now = this.all()[server];
      if (!now || now.app.clientId !== app.clientId || now.app.tenant !== app.tenant) return { status: "failed", error: "The app changed while you signed in. Sign in again." };
      this.options.store.update((all) => ({ ...all, [server]: { app: now.app, urlKey: key, tokens } }));
      return { status: "connected" };
    };

    let discovered: Discovered;
    try {
      discovered = await this.discover(server, serverUrl, app, abort.signal);
    } catch (error) {
      finish();
      throw abort.signal.aborted && !timedOut ? new Error("The sign-in was cancelled.", { cause: error }) : error;
    }
    const where = { tokenEndpoint: discovered.tokenEndpoint.toString(), scope: discovered.scope, ...(discovered.resource ? { resource: discovered.resource } : {}) };

    if (app.useCode) {
      if (!discovered.deviceEndpoint) {
        finish();
        throw new Error(`The sign-in server for ${server} doesn't offer signing in with a code. Turn off "Sign in with a code" and use the browser.`);
      }
      let startRes: Response;
      try {
        startRes = await this.post(discovered.deviceEndpoint, { client_id: app.clientId, scope: discovered.scope, ...(discovered.resource ? { resource: discovered.resource } : {}) });
      } catch (error) {
        finish();
        throw error;
      }
      const grant = await this.json(startRes);
      if (typeof grant.device_code !== "string" || typeof grant.user_code !== "string") {
        finish();
        throw new Error(`The sign-in server didn't start a code sign-in: ${providerError(grant, startRes.status)}`);
      }
      let page: URL;
      try {
        page = httpsEndpoint(grant.verification_uri ?? grant.verification_url, "page for the code");
      } catch (error) {
        finish();
        throw error;
      }
      const userCode = untrusted(grant.user_code, 40);
      const deviceCode = grant.device_code;
      let interval = Math.max(0, Number(grant.interval ?? 5)) * 1000;
      const done = (async (): Promise<SignInOutcome> => {
        try {
          while (!abort.signal.aborted) {
            await pause(interval, abort.signal);
            if (abort.signal.aborted) break;
            const res = await this.post(discovered.tokenEndpoint, { grant_type: DEVICE_SCOPE, client_id: app.clientId, device_code: deviceCode });
            const answer = await this.json(res);
            const tokens = this.tokensFrom(answer, where);
            if (tokens) return save(tokens);
            if (answer.error === "authorization_pending") continue;
            if (answer.error === "slow_down") {
              interval += 5_000;
              continue;
            }
            return { status: "failed", error: providerError(answer, res.status) };
          }
          return ended(new Error("cancelled"));
        } catch (error) {
          return ended(error);
        } finally {
          finish();
        }
      })();
      const cancel = async () => {
        abort.abort();
        await done;
      };
      return { url: page.toString(), userCode, done, cancel };
    }

    // The browser: the sign-in page, then the code back on this PC's loopback, exchanged with the PKCE verifier.
    let loopback: SignInLoopback;
    try {
      loopback = await (this.options.loopback ?? openLoopback)();
    } catch (error) {
      finish();
      throw error;
    }
    const verifier = base64url(randomBytes(32));
    const state = base64url(randomBytes(16));
    const page = new URL(discovered.authorizationEndpoint!);
    page.searchParams.set("response_type", "code");
    page.searchParams.set("client_id", app.clientId);
    page.searchParams.set("redirect_uri", loopback.redirectUri);
    if (discovered.scope) page.searchParams.set("scope", discovered.scope);
    page.searchParams.set("state", state);
    page.searchParams.set("code_challenge", base64url(createHash("sha256").update(verifier).digest()));
    page.searchParams.set("code_challenge_method", "S256");
    if (discovered.resource) page.searchParams.set("resource", discovered.resource);
    const done = (async (): Promise<SignInOutcome> => {
      try {
        const query = await loopback.answer(state, abort.signal);
        if (query.has("error")) return { status: "failed", error: providerError({ error: query.get("error"), error_description: query.get("error_description") }, 400) };
        const code = query.get("code");
        if (!code) return { status: "failed", error: "The sign-in came back without a code." };
        const res = await this.post(discovered.tokenEndpoint, {
          grant_type: "authorization_code",
          client_id: app.clientId,
          code,
          redirect_uri: loopback.redirectUri,
          code_verifier: verifier,
          ...(discovered.scope ? { scope: discovered.scope } : {}),
          ...(discovered.resource ? { resource: discovered.resource } : {}),
        });
        const answer = await this.json(res);
        const tokens = this.tokensFrom(answer, where);
        return tokens ? save(tokens) : { status: "failed", error: providerError(answer, res.status) };
      } catch (error) {
        return ended(error);
      } finally {
        loopback.close();
        finish();
      }
    })();
    const cancel = async () => {
      abort.abort();
      await done;
    };
    return { url: page.toString(), done, cancel };
  }
}
