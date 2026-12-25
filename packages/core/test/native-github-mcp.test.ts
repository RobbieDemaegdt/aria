/**
 * GitHub's own MCP server on ARIA's own runtime (docs/standalone-harness-plan.md, Phase 3). Copilot's runtime has it
 * built in; ARIA's reaches GitHub's hosted one itself, read-only, with gh's token, and only for a scope that names its
 * tools. gh's token goes to that address only, and never into what's said. Offline: GitHub's server is a stand-in
 * behind a `fetch`, and so is gh.
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { ManualClock } from "../src/attention/clock.ts";
import { GitHubAccess, type TokenResult } from "../src/github/access.ts";
import { GITHUB_MCP_HEADERS, GITHUB_MCP_SERVER, GITHUB_MCP_URL, openMcpTools } from "../src/runtime/native/mcp.ts";
import { NativeRuntime } from "../src/runtime/native/runtime.ts";
import { ScriptedProvider } from "../src/runtime/native/scripted.ts";
import type { RuntimeEvent } from "../src/runtime/types.ts";
import "./no-network.ts";

const TOKEN = "gho_ghTokenForNativeTests000000000000000";
const OTHER_TOKEN = "gho_ghTokenAfterAccountSwitch0000000000";
const ACME = "https://acme.example.invalid/mcp";

/** GitHub's read-only tools, and one it lists only when it's asked for everything. */
const READS = [
  { name: "get_me", description: "Gets you." },
  { name: "list_issues", description: "Lists a repository's issues." },
  { name: "search_code", description: "Searches code." },
];
const WRITE = { name: "create_issue", description: "Opens an issue." };

interface Seen {
  origin: string;
  method: string;
  authorization: string | null;
  readonly: string | null;
  toolsets: string | null;
}

/**
 * GitHub's hosted MCP server and Acme's, behind one `fetch`: a fresh stateless server for each request, as on
 * own-sign-in-reach.test.ts. GitHub's turns away anything without the token it takes (`accepts`, which a test can
 * change), and lists its write tools only when it isn't asked for read-only ones. Every request is kept.
 */
function hosted() {
  const seen: Seen[] = [];
  const calls: Array<{ server: string; name: string; args: unknown }> = [];
  const state = { accepts: TOKEN };
  const fetch: FetchLike = async (input, init) => {
    const request = new Request(input, init);
    const origin = new URL(request.url).origin;
    seen.push({
      origin,
      method: request.method,
      authorization: request.headers.get("authorization"),
      readonly: request.headers.get("x-mcp-readonly"),
      toolsets: request.headers.get("x-mcp-toolsets"),
    });
    const github = request.url === GITHUB_MCP_URL;
    if (!github && request.url !== ACME) return new Response("not found", { status: 404 });
    if (github && request.headers.get("authorization") !== `Bearer ${state.accepts}`) {
      return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401, headers: { "content-type": "application/json" } });
    }
    const name = github ? "github-mcp-server" : "acme";
    const readOnly = request.headers.get("x-mcp-readonly") === "true";
    const tools = github ? (readOnly ? READS : [...READS, WRITE]) : [{ name: "list_tickets", description: "Lists tickets." }];
    const server = new Server({ name, version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools.map((t) => ({ ...t, inputSchema: { type: "object" as const, properties: {} } })) }));
    server.setRequestHandler(CallToolRequestSchema, async (call) => {
      calls.push({ server: name, name: call.params.name, args: call.params.arguments });
      const answer = call.params.name === "get_me" ? { login: "sam-test" } : { ok: true };
      return { content: [{ type: "text" as const, text: JSON.stringify(answer) }] };
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  };
  return { fetch, seen, calls, state, at: (origin: string) => seen.filter((s) => s.origin === origin) };
}

const GITHUB_ORIGIN = new URL(GITHUB_MCP_URL).origin;

describe("GitHub's own MCP server on ARIA's own runtime", () => {
  it("is GitHub's hosted one, read-only, over https, with the toolsets that hold Copilot's built-in tools", () => {
    expect(GITHUB_MCP_SERVER).toBe("github-mcp-server");
    expect(GITHUB_MCP_URL).toBe("https://api.githubcopilot.com/mcp/");
    expect(GITHUB_MCP_HEADERS).toEqual({ "X-MCP-Readonly": "true", "X-MCP-Toolsets": "default,actions,copilot_spaces,copilot" });
    expect(Object.isFrozen(GITHUB_MCP_HEADERS)).toBe(true);
  });

  it("gives a scope that names its tools those tools, by the names they have on Copilot's runtime, with gh's token on every request to it", async () => {
    const github = hosted();
    let asked = 0;
    const set = await openMcpTools({
      servers: {},
      availableTools: ["custom:*", "mcp:github-mcp-server-get_me", "mcp:github-mcp-server-list_issues", "mcp:github-mcp-server-web_search"],
      disabledMcpServers: [],
      githubToken: async () => {
        asked++;
        return TOKEN;
      },
      fetch: github.fetch,
    });
    expect(set.problems).toEqual([]);
    // web_search is one of Copilot's built-in tools, but not on GitHub's hosted server: the scope can name it, and it isn't there.
    expect(set.tools.map((t) => ({ name: t.name, server: t.server, tool: t.tool }))).toEqual([
      { name: "github-mcp-server-get_me", server: "github-mcp-server", tool: "get_me" },
      { name: "github-mcp-server-list_issues", server: "github-mcp-server", tool: "list_issues" },
    ]);
    expect(await set.tools[0]!.call({})).toMatchObject({ text: '{"login":"sam-test"}', isError: false });
    expect(github.calls).toEqual([{ server: "github-mcp-server", name: "get_me", args: {} }]);

    expect(github.seen.length).toBeGreaterThanOrEqual(3);
    for (const request of github.seen) {
      expect(request).toMatchObject({ origin: GITHUB_ORIGIN, authorization: `Bearer ${TOKEN}`, readonly: "true", toolsets: "default,actions,copilot_spaces,copilot" });
    }
    // Asked once before it's opened, then for each request, so a long session follows gh.
    expect(asked).toBe(github.seen.length + 1);
    await set.close();
  });

  it("lists only GitHub's read-only tools, whatever the scope names", async () => {
    const github = hosted();
    const set = await openMcpTools({ servers: {}, availableTools: ["mcp:github-mcp-server-*"], disabledMcpServers: [], githubToken: async () => TOKEN, fetch: github.fetch });
    expect(set.tools.map((t) => t.tool)).toEqual(["get_me", "list_issues", "search_code"]);
    await set.close();
  });

  it("takes gh's token as it is at each request: after gh switches account, the next call goes as the new one", async () => {
    const github = hosted();
    let token = TOKEN;
    const set = await openMcpTools({ servers: {}, availableTools: ["mcp:github-mcp-server-get_me"], disabledMcpServers: [], githubToken: async () => token, fetch: github.fetch });
    token = OTHER_TOKEN;
    github.state.accepts = OTHER_TOKEN;
    const before = github.seen.length;
    expect(await set.tools[0]!.call({})).toMatchObject({ isError: false });
    expect(github.seen.slice(before).map((s) => s.authorization)).toEqual(github.seen.slice(before).map(() => `Bearer ${OTHER_TOKEN}`));
    await set.close();
  });

  it("sends gh's token nowhere else: another server in the same session goes without it", async () => {
    const github = hosted();
    const set = await openMcpTools({
      servers: { Acme: { type: "http", url: ACME } },
      availableTools: ["mcp:github-mcp-server-get_me", "mcp:Acme-list_tickets"],
      disabledMcpServers: [],
      githubToken: async () => TOKEN,
      fetch: github.fetch,
    });
    // The session's own servers first, then GitHub's.
    expect(set.tools.map((t) => t.name)).toEqual(["Acme-list_tickets", "github-mcp-server-get_me"]);
    await set.tools[0]!.call({});
    const acme = github.at("https://acme.example.invalid");
    expect(acme.length).toBeGreaterThan(0);
    expect(acme.every((s) => s.authorization === null && s.readonly === null && s.toolsets === null)).toBe(true);
    expect(github.seen.filter((s) => s.authorization?.includes(TOKEN)).every((s) => s.origin === GITHUB_ORIGIN)).toBe(true);
    await set.close();
  });

  it("a server of that name in the session's own config wins, and gets none of gh's token", async () => {
    const github = hosted();
    let asked = 0;
    const set = await openMcpTools({
      servers: { [GITHUB_MCP_SERVER]: { type: "http", url: ACME } },
      availableTools: ["mcp:github-mcp-server-list_tickets", "mcp:github-mcp-server-get_me"],
      disabledMcpServers: [],
      githubToken: async () => {
        asked++;
        return TOKEN;
      },
      fetch: github.fetch,
    });
    expect(set.tools.map((t) => t.tool)).toEqual(["list_tickets"]);
    expect(asked).toBe(0);
    expect(github.at(GITHUB_ORIGIN)).toEqual([]);
    expect(github.seen.every((s) => s.authorization === null)).toBe(true);
    await set.close();
  });

  it("isn't opened, nor gh asked, when the scope names none of its tools or GitHub's server is off for the session", async () => {
    const github = hosted();
    let asked = 0;
    const githubToken = async () => {
      asked++;
      return TOKEN;
    };
    const none = await openMcpTools({ servers: {}, availableTools: ["custom:*", "builtin:view"], disabledMcpServers: [], githubToken, fetch: github.fetch });
    const off = await openMcpTools({ servers: {}, availableTools: ["mcp:github-mcp-server-get_me"], disabledMcpServers: [GITHUB_MCP_SERVER], githubToken, fetch: github.fetch });
    expect([...none.tools, ...off.tools]).toEqual([]);
    expect([...none.problems, ...off.problems]).toEqual([]);
    expect(asked).toBe(0);
    expect(github.seen).toEqual([]);
  });

  it("without a token from gh, is left out and says so, and nothing goes to GitHub", async () => {
    const github = hosted();
    for (const githubToken of [async () => undefined, async () => Promise.reject(new Error(`gh failed: ${TOKEN}`))]) {
      const set = await openMcpTools({ servers: {}, availableTools: ["mcp:github-mcp-server-get_me"], disabledMcpServers: [], githubToken, fetch: github.fetch });
      expect(set.tools).toEqual([]);
      expect(set.problems).toEqual(["ARIA couldn't reach github-mcp-server, so its tools are left out: ARIA has no GitHub token from GitHub CLI just now: check GitHub's status in ARIA, or sign in with gh auth login."]);
    }
    expect(github.seen).toEqual([]);
  });

  it("a token GitHub refuses: left out, said as needing signing in, never with the token", async () => {
    const github = hosted();
    github.state.accepts = OTHER_TOKEN;
    const set = await openMcpTools({ servers: {}, availableTools: ["mcp:github-mcp-server-get_me"], disabledMcpServers: [], githubToken: async () => TOKEN, fetch: github.fetch });
    expect(set.tools).toEqual([]);
    expect(set.problems).toHaveLength(1);
    expect(set.problems[0]).toContain("ARIA couldn't reach github-mcp-server");
    expect(set.problems[0]).not.toContain(TOKEN);
  });
});

describe("a conversation on ARIA's own runtime with GitHub's tools", () => {
  it("calls GitHub's server for a GitHub tool its scope names, with none in its config, and the model gets the answer", async () => {
    const github = hosted();
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10, githubToken: async () => TOKEN, mcpFetch: github.fetch });
    const events: RuntimeEvent[] = [];
    let idle!: () => void;
    const turnEnded = new Promise<void>((resolve) => (idle = resolve));
    const handle = await native.openConductor({
      sessionId: "conductor-github",
      name: "ARIA",
      workingDirectory: ".",
      model: "anthropic/fake-light",
      systemPrompt: "You are ARIA.",
      tools: [],
      availableTools: ["custom:*", "mcp:github-mcp-server-get_me"],
      disabledMcpServers: [],
      policy: { decide: () => ({ approve: true }) },
      onEvent: (event) => {
        events.push(event);
        if (event.type === "idle") idle();
      },
    });
    provider.script({ toolCalls: [{ name: "github-mcp-server-get_me", input: {} }] }, { text: "You're sam-test." });
    await handle.send("Who am I on GitHub?");
    await turnEnded;
    expect(events.filter((e) => e.type === "warning")).toEqual([]);
    expect(provider.requests[0]!.tools.map((t) => t.name)).toContain("github-mcp-server-get_me");
    expect(github.calls).toEqual([{ server: "github-mcp-server", name: "get_me", args: {} }]);
    expect(provider.requests[1]!.messages.at(-1)!.parts).toEqual([{ type: "tool_result", callId: expect.any(String), content: '{"login":"sam-test"}' }]);
    await handle.disconnect();
  });

  it("with no token from gh, says so as a warning and goes on without GitHub's tools", async () => {
    const github = hosted();
    const provider = new ScriptedProvider();
    const native = new NativeRuntime({ providers: [provider], creditsPerUsd: 10, githubToken: async () => undefined, mcpFetch: github.fetch });
    const events: RuntimeEvent[] = [];
    let idle!: () => void;
    const turnEnded = new Promise<void>((resolve) => (idle = resolve));
    const handle = await native.openConductor({
      sessionId: "conductor-no-gh",
      name: "ARIA",
      workingDirectory: ".",
      model: "anthropic/fake-light",
      systemPrompt: "You are ARIA.",
      tools: [],
      availableTools: ["custom:*", "mcp:github-mcp-server-get_me"],
      disabledMcpServers: [],
      policy: { decide: () => ({ approve: true }) },
      onEvent: (event) => {
        events.push(event);
        if (event.type === "idle") idle();
      },
    });
    provider.script({ text: "I can't see GitHub just now." });
    await handle.send("Who am I on GitHub?");
    await turnEnded;
    expect(events).toContainEqual({ type: "warning", warningType: "mcp", message: expect.stringContaining("ARIA has no GitHub token from GitHub CLI just now") });
    expect(provider.requests[0]!.tools.map((t) => t.name)).not.toContain("github-mcp-server-get_me");
    expect(github.seen).toEqual([]);
    await handle.disconnect();
  });
});

describe("gh's token for GitHub's MCP server (GitHubAccess.mcpToken)", () => {
  const ok = (token = TOKEN): TokenResult => ({ ok: true, token, source: "test" });
  const deps = { clock: new ManualClock(Date.now()), log: () => {}, changed: () => {}, loginChanged: () => {}, storedLogin: () => undefined, throttle: false };
  /** github.com's API as a `fetch` that never networks: GET /user answers as `answer` says. */
  const api = (answer: () => Response) => {
    const asked: string[] = [];
    const fetch = async (url: string) => {
      asked.push(new URL(url).origin);
      return answer();
    };
    return { fetch, asked };
  };
  const user = () => new Response(JSON.stringify({ login: "sam-test", id: 1 }), { status: 200, headers: { "content-type": "application/json" } });

  it("gives gh's token once github.com takes it, having asked only api.github.com", async () => {
    const github = api(user);
    const access = new GitHubAccess({ kind: "github.com", token: async () => ok(), fetch: github.fetch }, deps);
    expect(await access.mcpToken()).toBe(TOKEN);
    expect(new Set(github.asked)).toEqual(new Set(["https://api.github.com"]));
    access.stop();
    expect(await access.mcpToken()).toBeUndefined();
  });

  it("gives none when gh has no token, or GitHub refuses it", async () => {
    const signedOut = new GitHubAccess({ kind: "github.com", token: async () => ({ ok: false, reason: "signed_out", message: "Signed out." }), fetch: api(user).fetch }, deps);
    expect(await signedOut.mcpToken()).toBeUndefined();
    const refused = new GitHubAccess({ kind: "github.com", token: async () => ok(), fetch: api(() => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401, headers: { "content-type": "application/json" } })).fetch }, deps);
    expect(await refused.mcpToken()).toBeUndefined();
  });

  it("gives none with a test's GitHub, whatever its token", async () => {
    const access = new GitHubAccess({ kind: "test", baseUrl: "http://127.0.0.1:9", token: async () => ok(), fetch: api(user).fetch }, deps);
    expect(await access.mcpToken()).toBeUndefined();
  });
});
