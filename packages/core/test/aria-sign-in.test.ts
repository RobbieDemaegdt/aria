/**
 * ARIA's own sign-in to a remote MCP server (aria-sign-in.ts; docs/standalone-harness-plan.md, Phase 2): as an app your
 * organization registered, in the browser (PKCE, back to a real loopback server on this PC) or with a code; tokens
 * bound to the server's address and refreshed before they expire. The MCP server and Microsoft Entra ID are a scripted
 * `fetch`: nothing leaves this PC.
 */
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ariaSignInAppProblem, AriaSignIns, memoryAriaSignInStore, type AriaSignInStart } from "../src/integrations/aria-sign-in.ts";
import { NativeMcpClient } from "../src/integrations/mcp-client.ts";
import { urlKey } from "../src/integrations/rules.ts";
import { withAccessToken } from "../src/runtime/native/mcp.ts";
import { acmeTracker } from "./helpers/acme.ts";
import "./no-network.ts";

const SERVER = "Work IQ Calendar";
const MCP_URL = "https://agent365.example.invalid/agents/tenants/t1/servers/mcp_CalendarTools";
const PRM_URL = "https://agent365.example.invalid/.well-known/oauth-protected-resource/agents/tenants/t1/servers/mcp_CalendarTools";
const ENTRA = "https://login.microsoftonline.com";
const SCOPE = `${MCP_URL}/.default`;

type Form = Record<string, string>;

/**
 * The MCP server (401 and its protected resource metadata) and Entra ID (OpenID metadata at the issuer's own path; a
 * token endpoint that answers with `token(form)`), with every request kept.
 */
function world(options: { token?: (form: Form) => { status?: number; body: unknown }; device?: boolean; serverAnswers?: number } = {}) {
  const requests: { url: string; method: string; form?: Form }[] = [];
  let issued = 0;
  const token: (form: Form) => { status?: number; body: unknown } =
    options.token ?? (() => ({ body: { token_type: "Bearer", access_token: `access-${++issued}`, refresh_token: `refresh-${issued}`, expires_in: 3600 } }));
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const fetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const form = typeof init?.body === "string" && !init.body.startsWith("{") ? Object.fromEntries(new URLSearchParams(init.body)) : undefined;
    requests.push({ url, method, ...(form ? { form } : {}) });
    if (url === MCP_URL) {
      if (options.serverAnswers) return json({}, options.serverAnswers);
      return json({ error: "unauthorized" }, 401, { "www-authenticate": `Bearer realm="", resource_metadata="${PRM_URL}"` });
    }
    if (url === PRM_URL) return json({ resource: MCP_URL, authorization_servers: [`${ENTRA}/organizations/v2.0`], scopes_supported: [SCOPE] });
    const issuer = /^https:\/\/login\.microsoftonline\.com\/([^/]+)\/v2\.0\/\.well-known\/openid-configuration$/.exec(url);
    if (issuer) {
      const tenant = issuer[1];
      return json({
        issuer: `${ENTRA}/${tenant}/v2.0`,
        authorization_endpoint: `${ENTRA}/${tenant}/oauth2/v2.0/authorize`,
        token_endpoint: `${ENTRA}/${tenant}/oauth2/v2.0/token`,
        ...(options.device === false ? {} : { device_authorization_endpoint: `${ENTRA}/${tenant}/oauth2/v2.0/devicecode` }),
        scopes_supported: ["openid", "profile", "email", "offline_access"],
      });
    }
    if (url.endsWith("/oauth2/v2.0/devicecode")) return json({ device_code: "device-1", user_code: "ABCD-EFGH", verification_uri: "https://microsoft.com/devicelogin", interval: 0, expires_in: 900 });
    if (url.endsWith("/oauth2/v2.0/token")) {
      const answer = token(form ?? {});
      return json(answer.body, answer.status ?? 200);
    }
    return json({ error: "not_found" }, 404);
  };
  const forms = (grant: string) => requests.filter((r) => r.form?.grant_type === grant).map((r) => r.form!);
  return { fetch, requests, forms };
}

const starts: AriaSignInStart[] = [];
afterEach(async () => {
  await Promise.all(starts.splice(0).map((start) => start.cancel()));
});

async function begin(signIns: AriaSignIns, url = MCP_URL, options: { timeoutMs?: number } = {}): Promise<AriaSignInStart> {
  const start = await signIns.begin(SERVER, url, options);
  starts.push(start);
  return start;
}

/** The browser coming back to ARIA's loopback (through 127.0.0.1, which `localhost` reaches too). */
function comeBack(page: URL, query: Record<string, string>): Promise<Response> {
  const port = new URL(page.searchParams.get("redirect_uri")!).port;
  return fetch(`http://127.0.0.1:${port}/?${new URLSearchParams(query).toString()}`);
}

describe("ARIA's own sign-in", () => {
  it("signs in in the browser as your organization's app, at its directory, with PKCE and a refresh token", async () => {
    const w = world();
    const store = memoryAriaSignInStore();
    const signIns = new AriaSignIns({ store, fetch: w.fetch });
    signIns.setApp(SERVER, MCP_URL, { clientId: "app-1", tenant: "contoso.example" });
    expect(signIns.status(SERVER, MCP_URL)).toEqual({ app: { clientId: "app-1", tenant: "contoso.example" }, signedIn: false });

    const start = await begin(signIns);
    const page = new URL(start.url);
    // An app of one organization signs in at that organization's authority, not the shared one.
    expect(`${page.origin}${page.pathname}`).toBe(`${ENTRA}/contoso.example/oauth2/v2.0/authorize`);
    expect(Object.fromEntries(page.searchParams)).toMatchObject({ response_type: "code", client_id: "app-1", scope: `${SCOPE} offline_access`, code_challenge_method: "S256" });
    // Entra's v2.0 endpoints take the resource from the scopes.
    expect(page.searchParams.has("resource")).toBe(false);
    expect(page.searchParams.get("redirect_uri")).toMatch(/^http:\/\/localhost:\d+$/);

    // A request without the sign-in's state is turned away, and doesn't end it.
    expect((await comeBack(page, { code: "stolen", state: "other" })).status).toBe(400);
    expect((await comeBack(page, { code: "the-code", state: page.searchParams.get("state")! })).status).toBe(200);
    expect(await start.done).toEqual({ status: "connected" });

    const [exchange] = w.forms("authorization_code");
    expect(exchange).toMatchObject({ client_id: "app-1", code: "the-code", redirect_uri: page.searchParams.get("redirect_uri"), scope: `${SCOPE} offline_access` });
    expect(createHash("sha256").update(exchange!.code_verifier!).digest("base64url")).toBe(page.searchParams.get("code_challenge"));
    expect(signIns.holds(SERVER, MCP_URL)).toBe(true);
    expect(await signIns.tokenFor(SERVER, MCP_URL)).toBe("access-1");
    // Bound to the address: the same name somewhere else holds nothing.
    expect(signIns.holds(SERVER, "https://elsewhere.example.invalid/mcp")).toBe(false);
    expect(await signIns.tokenFor(SERVER, "https://elsewhere.example.invalid/mcp")).toBeUndefined();
    // Only the token endpoint got the code; nothing went anywhere but the server, its metadata and Entra.
    expect(new Set(w.requests.map((r) => new URL(r.url).host))).toEqual(new Set(["agent365.example.invalid", "login.microsoftonline.com"]));
  });

  it("signs in with a code on the provider's page, waiting while it's pending", async () => {
    let polls = 0;
    const w = world({ token: () => (++polls < 2 ? { status: 400, body: { error: "authorization_pending" } } : { body: { token_type: "Bearer", access_token: "access-code", refresh_token: "refresh-code", expires_in: 3600 } }) });
    const signIns = new AriaSignIns({ store: memoryAriaSignInStore(), fetch: w.fetch });
    signIns.setApp(SERVER, MCP_URL, { clientId: "app-1", useCode: true });

    const start = await begin(signIns);
    expect(start).toMatchObject({ url: "https://microsoft.com/devicelogin", userCode: "ABCD-EFGH" });
    expect(await start.done).toEqual({ status: "connected" });
    expect(w.requests.find((r) => r.url.endsWith("/devicecode"))!).toMatchObject({ url: `${ENTRA}/organizations/oauth2/v2.0/devicecode`, form: { client_id: "app-1", scope: `${SCOPE} offline_access` } });
    expect(w.forms("urn:ietf:params:oauth:grant-type:device_code")).toEqual([
      { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: "app-1", device_code: "device-1" },
      { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: "app-1", device_code: "device-1" },
    ]);
    expect(await signIns.tokenFor(SERVER, MCP_URL)).toBe("access-code");
  });

  it("says what the provider said when the sign-in fails, and when a code sign-in isn't offered", async () => {
    const signIns = new AriaSignIns({ store: memoryAriaSignInStore(), fetch: world().fetch });
    signIns.setApp(SERVER, MCP_URL, { clientId: "app-1" });
    const start = await begin(signIns);
    const page = new URL(start.url);
    await comeBack(page, { error: "access_denied", error_description: "AADSTS65004: User declined to consent.\r\nTrace ID: 123", state: page.searchParams.get("state")! });
    expect(await start.done).toEqual({ status: "failed", error: "access_denied: AADSTS65004: User declined to consent." });
    expect(signIns.holds(SERVER, MCP_URL)).toBe(false);

    const noCode = new AriaSignIns({ store: memoryAriaSignInStore(), fetch: world({ device: false }).fetch });
    noCode.setApp(SERVER, MCP_URL, { clientId: "app-1", useCode: true });
    await expect(noCode.begin(SERVER, MCP_URL)).rejects.toThrow(/doesn't offer signing in with a code/);

    const open = new AriaSignIns({ store: memoryAriaSignInStore(), fetch: world({ serverAnswers: 200 }).fetch });
    open.setApp(SERVER, MCP_URL, { clientId: "app-1" });
    await expect(open.begin(SERVER, MCP_URL)).rejects.toThrow(`${SERVER} answered without a sign-in: it doesn't need one.`);
    await expect(open.begin(SERVER, "http://127.0.0.1:9/mcp")).rejects.toThrow("isn't a remote https:// server");
  });

  it("ends a sign-in that's cancelled or takes too long", async () => {
    const signIns = new AriaSignIns({ store: memoryAriaSignInStore(), fetch: world().fetch });
    signIns.setApp(SERVER, MCP_URL, { clientId: "app-1" });
    const cancelled = await begin(signIns);
    await cancelled.cancel();
    expect(await cancelled.done).toEqual({ status: "cancelled" });
    const slow = await begin(signIns, MCP_URL, { timeoutMs: 20 });
    expect(await slow.done).toEqual({ status: "timed_out" });
    expect(signIns.holds(SERVER, MCP_URL)).toBe(false);
  });

  it("refreshes a token before it expires, once for callers at the same time, and signs out when the provider refuses", async () => {
    let now = 1_000_000;
    let refuse = false;
    const w = world({
      token: (form) =>
        refuse
          ? { status: 400, body: { error: "invalid_grant", error_description: "AADSTS70043: The refresh token has expired.\r\nTrace ID: 1" } }
          : { body: { token_type: "Bearer", access_token: `fresh-${form.refresh_token}`, expires_in: 3600 } },
    });
    const tokenEndpoint = `${ENTRA}/organizations/oauth2/v2.0/token`;
    const store = memoryAriaSignInStore({
      [SERVER]: { app: { clientId: "app-1" }, urlKey: urlKey(MCP_URL), tokens: { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: now + 3_600_000, tokenEndpoint, scope: `${SCOPE} offline_access` } },
    });
    const lines: string[] = [];
    const signIns = new AriaSignIns({ store, fetch: w.fetch, now: () => now, log: (line) => lines.push(line) });

    expect(await signIns.tokenFor(SERVER, MCP_URL)).toBe("access-1");
    now += 3_600_000 - 60_000;
    expect(await Promise.all([signIns.tokenFor(SERVER, MCP_URL), signIns.tokenFor(SERVER, MCP_URL)])).toEqual(["fresh-refresh-1", "fresh-refresh-1"]);
    expect(w.forms("refresh_token")).toEqual([{ grant_type: "refresh_token", client_id: "app-1", refresh_token: "refresh-1", scope: `${SCOPE} offline_access` }]);
    // The provider gave no new refresh token: the old one stays.
    expect(store.read()[SERVER]!.tokens).toMatchObject({ accessToken: "fresh-refresh-1", refreshToken: "refresh-1", expiresAt: now + 3_600_000 });

    now += 3_600_000;
    refuse = true;
    expect(await signIns.tokenFor(SERVER, MCP_URL)).toBeUndefined();
    expect(signIns.status(SERVER, MCP_URL)).toEqual({ app: { clientId: "app-1" }, signedIn: false });
    expect(lines.join("\n")).toContain("invalid_grant: AADSTS70043: The refresh token has expired.");
    expect(lines.join("\n")).not.toContain("refresh-1");
  });

  it("keeps the tokens when only how you sign in changes, and drops them for another app or when forgotten", () => {
    const tokens = { accessToken: "a", refreshToken: "r", tokenEndpoint: "https://login.example.invalid/token", scope: "s" };
    const store = memoryAriaSignInStore({ [SERVER]: { app: { clientId: "app-1" }, urlKey: urlKey(MCP_URL), tokens } });
    const signIns = new AriaSignIns({ store });
    signIns.setApp(SERVER, MCP_URL, { clientId: "app-1", useCode: true });
    expect(store.read()[SERVER]).toEqual({ app: { clientId: "app-1", useCode: true }, urlKey: urlKey(MCP_URL), tokens });
    signIns.setApp(SERVER, MCP_URL, { clientId: "app-2" });
    expect(store.read()[SERVER]).toEqual({ app: { clientId: "app-2" }, urlKey: urlKey(MCP_URL) });
    signIns.setApp(SERVER, MCP_URL, null);
    expect(store.read()).toEqual({});

    expect(ariaSignInAppProblem({ clientId: "has a space" })).toMatch(/client ID/);
    expect(ariaSignInAppProblem({ clientId: "app-1", tenant: "contoso.onmicrosoft.com" })).toBeUndefined();
    expect(ariaSignInAppProblem({ clientId: "app-1", tenant: "../evil" })).toMatch(/directory/);
    expect(() => signIns.setApp(SERVER, MCP_URL, { clientId: "" })).toThrow(/client ID/);
  });
});

describe("ARIA's own token where ARIA calls a server itself", () => {
  it("puts the token on requests to the server's own origin only, and never over one the config sets", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const base = async (input: string | URL, init?: RequestInit) => {
      seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
      return new Response("{}");
    };
    const signed = withAccessToken(base, "https://agent365.example.invalid", async () => "tok");
    await signed(MCP_URL, {});
    await signed("https://elsewhere.example.invalid/x", {});
    await signed(MCP_URL, { headers: { authorization: "Bearer configured" } });
    expect(seen).toEqual([
      { url: MCP_URL, auth: "Bearer tok" },
      { url: "https://elsewhere.example.invalid/x", auth: null },
      { url: MCP_URL, auth: "Bearer configured" },
    ]);
  });

  it("lets ARIA's MCP client call a server signed in only through Copilot once ARIA signed in itself, with its token", async () => {
    const config = { name: SERVER, transport: "http" as const, enabled: true, source: "cli" as const, url: MCP_URL, updatedAt: 1 };
    const auth: (string | null)[] = [];
    let holds = false;
    const client = new NativeMcpClient({
      tracker: () => acmeTracker,
      getServerConfig: () => config,
      holdsSignIn: () => holds,
      accessToken: async () => (holds ? "aria-token" : undefined),
      fetch: async (_input, init) => {
        auth.push(new Headers(init?.headers).get("authorization"));
        return new Response("down", { status: 503 });
      },
    });
    expect(client.canCallDirectly(SERVER)).toBe(false);
    holds = true;
    expect(client.canCallDirectly(SERVER)).toBe(true);
    const result = await client.testServer(SERVER, { timeoutMs: 2_000 });
    expect(result.ok).toBe(false);
    expect(auth[0]).toBe("Bearer aria-token");
    await client.stop();
  });
});
