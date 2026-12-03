/**
 * Standalone harness plan, Phase 2 · 18: can ARIA sign in to an MCP server itself, without the Copilot runtime? The
 * question is Work IQ's (docs/standalone-harness-plan.md, Risks): today its sign-in goes through the runtime, which presents
 * the Copilot CLI's Entra client ID. ARIA won't present another client's identity (D92), so its own sign-in needs one of:
 * dynamic client registration offered by the server's authorization server, or a client ID registered for ARIA.
 *
 * No model calls, no Copilot runtime. Tokens stay in this process's memory and are never written or printed.
 *
 *   npx tsx src/18-native-signin.ts --list
 *       The HTTP MCP servers in your Copilot CLI config and installed plugins: names and URLs (read on this PC only).
 *   npx tsx src/18-native-signin.ts --url <server url>
 *       Probe: what the server asks for (no sign-in). Its protected resource metadata, its authorization server, the
 *       scopes, and whether that server offers dynamic client registration, the device code flow, or URL client ids.
 *   npx tsx src/18-native-signin.ts --url <server url> --sign-in [--client-id <id>] [--scope "<scopes>"] [--device]
 *       Sign in as ARIA: dynamic registration when there's no --client-id, else that client. In your browser (a
 *       loopback redirect), or with --device by a code you enter on the provider's page. Then lists the server's tools.
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { auth, discoverOAuthServerInfo, extractResourceMetadataUrl, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { createRunLog } from "./lib/log.ts";
import { argValue, hasFlag } from "./lib/runtime.ts";

const log = createRunLog("18-native-signin");
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

/** Opens a page in your default browser (https only). */
function openPage(url: string): void {
  if (!url.startsWith("https://")) throw new Error(`Not opening a page that isn't https: ${url}`);
  execFile("powershell", ["-NoProfile", "-NonInteractive", "-Command", `Start-Process '${url.replace(/'/g, "''")}'`], { windowsHide: true }, () => {});
}

// ── --list ─────────────────────────────────────────────────────────────────────────────────────────────────────

function httpServers(file: string): Array<{ name: string; url: string; file: string }> {
  try {
    const doc = JSON.parse(readFileSync(file, "utf8")) as { mcpServers?: Record<string, { url?: string }>; servers?: Record<string, { url?: string }> };
    return Object.entries(doc.mcpServers ?? doc.servers ?? {}).flatMap(([name, def]) => (typeof def?.url === "string" ? [{ name, url: def.url, file }] : []));
  } catch {
    return [];
  }
}

/** `.mcp.json` files under a folder, a few levels deep (plugins keep theirs at their root). */
function pluginConfigs(dir: string, depth = 4): string[] {
  if (depth < 0 || !existsSync(dir)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".git")) continue;
    const full = path.join(dir, entry);
    let isDir = false;
    try {
      isDir = statSync(full).isDirectory();
    } catch {
      continue;
    }
    if (isDir) found.push(...pluginConfigs(full, depth - 1));
    else if (entry === ".mcp.json") found.push(full);
  }
  return found;
}

function list(): void {
  const home = process.env.COPILOT_HOME?.trim() || path.join(os.homedir(), ".copilot");
  const servers = [path.join(home, "mcp-config.json"), ...pluginConfigs(home)].flatMap(httpServers);
  log.section("HTTP MCP servers in the Copilot CLI's config and plugins");
  for (const s of servers) log.info(`${s.name}\n  ${s.url}\n  (${path.relative(home, s.file)})`);
  if (servers.length === 0) log.info(`None found under ${home}.`);
}

// ── --url: the probe ───────────────────────────────────────────────────────────────────────────────────────────

interface Probe {
  resourceMetadataUrl?: URL;
  authorizationServerUrl: string;
  scopes: string[];
  registration: boolean;
  device?: string;
}

/**
 * The authorization server's metadata as it publishes it. The SDK's discovery parses it through a schema that drops
 * fields it doesn't know, such as Entra's device_authorization_endpoint, so the probe reads the document itself
 * (RFC 8414 first, then OpenID Connect discovery in both its path forms).
 */
async function publishedMetadata(authorizationServerUrl: string): Promise<Record<string, unknown> | undefined> {
  const url = new URL(authorizationServerUrl);
  const issuerPath = url.pathname.replace(/\/$/, "");
  const candidates = [
    `${url.origin}/.well-known/oauth-authorization-server${issuerPath}`,
    `${url.origin}/.well-known/openid-configuration${issuerPath}`,
    `${url.origin}${issuerPath}/.well-known/openid-configuration`,
  ];
  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate, { headers: { accept: "application/json" } });
      if (res.ok) return (await res.json()) as Record<string, unknown>;
      await res.body?.cancel();
    } catch {
      // Try the next form.
    }
  }
  return undefined;
}

async function probe(serverUrl: string): Promise<Probe> {
  log.section(`What ${serverUrl} asks for`);
  // An initialize without credentials: a server behind OAuth answers 401 and says where its metadata is.
  const res = await fetch(serverUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "aria-spike", version: "0" } } }),
  });
  const resourceMetadataUrl = extractResourceMetadataUrl(res);
  log.info(`Unauthenticated initialize: HTTP ${res.status}${res.headers.get("www-authenticate") ? `; WWW-Authenticate: ${res.headers.get("www-authenticate")}` : ""}`);
  await res.body?.cancel();

  const info = await discoverOAuthServerInfo(serverUrl, resourceMetadataUrl ? { resourceMetadataUrl } : {});
  const meta =
    (await publishedMetadata(String(info.authorizationServerUrl))) ?? (info.authorizationServerMetadata as Record<string, unknown> | undefined);
  const resource = info.resourceMetadata as Record<string, unknown> | undefined;
  log.record("resource-metadata", resource);
  log.record("authorization-server-metadata", meta);
  const scopes = Array.isArray(resource?.scopes_supported) ? (resource!.scopes_supported as string[]) : [];
  const result: Probe = {
    ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
    authorizationServerUrl: String(info.authorizationServerUrl),
    scopes,
    registration: typeof meta?.registration_endpoint === "string",
    ...(typeof meta?.device_authorization_endpoint === "string" ? { device: meta.device_authorization_endpoint } : {}),
  };
  log.info(
    [
      `Resource:                     ${String(resource?.resource ?? "(no protected resource metadata)")}`,
      `Authorization server:         ${result.authorizationServerUrl}`,
      `Scopes the resource lists:    ${scopes.join(" ") || "(none)"}`,
      `Dynamic client registration:  ${result.registration ? `yes (${String(meta!.registration_endpoint)})` : "no"}`,
      `Device code flow:             ${result.device ? `yes (${result.device})` : "no"}`,
      `URL client ids (CIMD):        ${meta?.client_id_metadata_document_supported === true ? "yes" : "no"}`,
      `PKCE methods:                 ${Array.isArray(meta?.code_challenge_methods_supported) ? (meta!.code_challenge_methods_supported as string[]).join(", ") : "(not listed)"}`,
    ].join("\n"),
  );
  log.info(
    result.registration
      ? "ARIA could register itself here: try --sign-in without --client-id."
      : "No dynamic registration: a sign-in of ARIA's own needs a client ID registered for ARIA with this authorization server (--client-id).",
  );
  return result;
}

// ── --sign-in ──────────────────────────────────────────────────────────────────────────────────────────────────

/** An OAuth client for ARIA that keeps everything in memory, with a loopback redirect. */
function memoryProvider(redirectUrl: string, clientId: string | undefined, onPage: (url: URL) => void): OAuthClientProvider & { tokensNow(): OAuthTokens | undefined } {
  let client: OAuthClientInformationMixed | undefined = clientId ? { client_id: clientId } : undefined;
  let tokens: OAuthTokens | undefined;
  let verifier = "";
  return {
    redirectUrl,
    clientMetadata: { client_name: "ARIA", redirect_uris: [redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
    clientInformation: () => client,
    saveClientInformation: (info) => {
      client = info;
      log.info(`Registered as client ${info.client_id}.`);
    },
    tokens: () => tokens,
    saveTokens: (next) => {
      tokens = next;
    },
    redirectToAuthorization: (url) => onPage(url),
    saveCodeVerifier: (v) => {
      verifier = v;
    },
    codeVerifier: () => verifier,
    tokensNow: () => tokens,
  };
}

/** Waits for the authorization code on a loopback port. */
async function loopback(): Promise<{ redirectUrl: string; code: Promise<string>; close(): void }> {
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") {
      res.writeHead(404).end();
      return;
    }
    const error = url.searchParams.get("error");
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(error ? `Sign-in failed: ${error}. You can close this tab.` : "Signed in. You can close this tab and go back to the terminal.");
    if (error) rejectCode(new Error(`${error}: ${url.searchParams.get("error_description") ?? ""}`));
    else if (url.searchParams.get("code")) resolveCode(url.searchParams.get("code")!);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const timer = setTimeout(() => rejectCode(new Error("No sign-in within 5 minutes.")), SIGN_IN_TIMEOUT_MS);
  return {
    redirectUrl: `http://127.0.0.1:${port}/callback`,
    code,
    close: () => {
      clearTimeout(timer);
      server.close();
    },
  };
}

/** The device code flow: a code you enter on the provider's page, then polling its token endpoint. */
async function deviceSignIn(found: Probe, clientId: string, scope: string): Promise<OAuthTokens> {
  const start = await fetch(found.device!, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, scope }) });
  const grant = (await start.json()) as { device_code?: string; user_code?: string; verification_uri?: string; interval?: number; expires_in?: number; error?: string; error_description?: string };
  if (!grant.device_code) throw new Error(`The device code request failed: ${grant.error ?? start.status} ${grant.error_description ?? ""}`);
  log.info(`Open ${grant.verification_uri} and enter the code ${grant.user_code}.`);
  if (grant.verification_uri) openPage(grant.verification_uri);
  const meta = (await discoverOAuthServerInfo(found.authorizationServerUrl)).authorizationServerMetadata as { token_endpoint?: string } | undefined;
  const tokenEndpoint = meta?.token_endpoint;
  if (!tokenEndpoint) throw new Error("The authorization server lists no token endpoint.");
  const deadline = Date.now() + Math.min((grant.expires_in ?? 900) * 1000, SIGN_IN_TIMEOUT_MS);
  let interval = (grant.interval ?? 5) * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, interval));
    const res = await fetch(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: clientId, device_code: grant.device_code }),
    });
    const body = (await res.json()) as OAuthTokens & { error?: string; error_description?: string };
    if (body.access_token) return body;
    if (body.error === "slow_down") interval += 5000;
    else if (body.error !== "authorization_pending") throw new Error(`${body.error}: ${body.error_description ?? ""}`);
  }
  throw new Error("No sign-in within the time the code was valid.");
}

async function signIn(serverUrl: string, found: Probe): Promise<void> {
  const clientId = argValue("--client-id");
  const scope = argValue("--scope") ?? found.scopes.join(" ");
  log.section(`Signing in to ${serverUrl} as ARIA (${clientId ? `client ${clientId}` : "dynamic registration"})`);
  if (!clientId && !found.registration) throw new Error("This server offers no dynamic registration: pass --client-id <a client registered for ARIA>.");

  let tokens: OAuthTokens | undefined;
  let provider: ReturnType<typeof memoryProvider> | undefined;
  if (hasFlag("--device")) {
    if (!found.device) throw new Error("The authorization server offers no device code flow.");
    if (!clientId) throw new Error("The device code flow needs --client-id.");
    tokens = await deviceSignIn(found, clientId, scope);
  } else {
    const redirect = await loopback();
    try {
      provider = memoryProvider(redirect.redirectUrl, clientId, (page) => {
        log.info(`Opening the sign-in page in your browser (${page.origin}).`);
        openPage(page.toString());
      });
      const options = { serverUrl, ...(scope ? { scope } : {}), ...(found.resourceMetadataUrl ? { resourceMetadataUrl: found.resourceMetadataUrl } : {}) };
      const first = await auth(provider, options);
      if (first === "REDIRECT") await auth(provider, { ...options, authorizationCode: await redirect.code });
      tokens = provider.tokensNow();
    } finally {
      redirect.close();
    }
  }
  if (!tokens?.access_token) throw new Error("The sign-in ended without an access token.");
  log.info(`Signed in: an access token${tokens.refresh_token ? " and a refresh token" : ", no refresh token"}${tokens.expires_in ? `, valid ${Math.round(tokens.expires_in / 60)} minutes` : ""}. Scope: ${tokens.scope ?? "(not said)"}.`);

  log.section("The server's tools, with ARIA's own token");
  const transport = new StreamableHTTPClientTransport(new URL(serverUrl), provider ? { authProvider: provider } : { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } });
  const client = new Client({ name: "aria-spike", version: "0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    log.info(`${tools.length} tools: ${tools.map((t) => t.name).join(", ")}`);
    log.info("Result: ARIA's own sign-in works for this server.");
  } finally {
    await client.close().catch(() => undefined);
  }
}

async function main(): Promise<void> {
  if (hasFlag("--list")) return list();
  const serverUrl = argValue("--url");
  if (!serverUrl) {
    console.log("Usage: --list | --url <server url> [--sign-in [--client-id <id>] [--scope \"<scopes>\"] [--device]]");
    return;
  }
  const found = await probe(serverUrl);
  if (hasFlag("--sign-in")) await signIn(serverUrl, found);
}

main()
  .catch((error: unknown) => {
    log.info(`Failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  })
  .finally(() => void log.close());
