/**
 * MCP in ARIA's own runtime (docs/standalone-harness-plan.md, Phase 2). A session connects to the servers its config
 * names (`mcpServers`: the ones ARIA reaches itself, a command it starts or an address with the headers it holds) and
 * GitHub's own (with gh's token: Copilot's runtime has that one built in), lists their tools and offers the model the
 * ones its scope names (`availableTools`: `mcp:<server>-<tool>`). The model calls a tool by its wire name, as on
 * Copilot's runtime, so the policies and rules that judge each call don't change.
 *
 * A server that can't be reached is left out, and what went wrong is said; the session goes on with the others. A
 * server's tool names, descriptions, schemas and results are its own text: they go to the model as they come, as they
 * do on Copilot's runtime, and the policy judges every call.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CallToolResultSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import type { JsonSchemaType, JsonSchemaValidator } from "@modelcontextprotocol/sdk/validation";
import { DISGUISE_CHARS } from "../../integrations/actions.ts";
import { DEFAULT_MCP_TIMEOUT_MS, validateMcpUrl, type RuntimeMcpHttpServerConfig, type RuntimeMcpServerConfig } from "../../integrations/config.ts";
import { formatMcpCallToolResult, isMcpAuthError, shouldFallbackToSse } from "../../integrations/mcp-client.ts";
import { untrusted } from "../../integrations/rules.ts";
import { serverWirePrefix } from "../../integrations/scope.ts";
import { ignoreCleanupFailure } from "../../util/ignore.ts";
import { toolBlockTexts } from "../../util/mcp-payloads.ts";
import { runtimeEnv } from "../copilot.ts";
import type { ModelToolSpec } from "./model.ts";

/** A tool's description as the model gets it, at most (a server can describe its tools at any length). */
const MAX_DESCRIPTION = 8_000;
/** A result as the model gets it, at most: a bigger one would fill its context. */
const MAX_RESULT = 100_000;
/** Pages of tools one server may list. */
const MAX_TOOL_PAGES = 20;
/** What a server's stderr may add to why it didn't start. */
const MAX_STDERR = 2_048;
const CLOSE_TIMEOUT_MS = 5_000;
/** The names a model's tools may have (Anthropic's rule, which the others' fit in). */
const MODEL_TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * GitHub's own MCP server (docs/standalone-harness-plan.md, Phase 3). Copilot's runtime has it built in
 * (`githubMcpToolConfig`, D35); ARIA's own runtime reaches GitHub's hosted one itself, read-only, with gh's token
 * (github/access.ts). Its tools keep the names they have on Copilot's runtime (`github-mcp-server-<tool>`), so the
 * scopes, rules and policies that name them don't change.
 */
export const GITHUB_MCP_SERVER = "github-mcp-server";
/** Where it is: gh's token goes to this origin only, over https. */
export const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";
/**
 * What it lists: read-only tools only, from the toolsets that hold Copilot's built-in ones (`default`: repositories,
 * issues, pull requests, users, context; `actions`; `copilot_spaces`; `copilot`).
 */
export const GITHUB_MCP_HEADERS: Readonly<Record<string, string>> = Object.freeze({ "X-MCP-Readonly": "true", "X-MCP-Toolsets": "default,actions,copilot_spaces,copilot" });

const githubMcpServer = (): RuntimeMcpHttpServerConfig => ({ type: "http", url: GITHUB_MCP_URL, headers: { ...GITHUB_MCP_HEADERS } });

/** A transport of its own for a server, instead of the one its config describes (tests: an in-memory server). */
export type McpTransportFactory = (server: string, config: RuntimeMcpServerConfig) => Transport | Promise<Transport>;

export interface McpTool extends ModelToolSpec {
  /** The runtime's name for it, `<server>-<tool>` (what scopes, rules and policies name); `name` is the model's. */
  wireName: string;
  server: string;
  /** Its name on the server. */
  tool: string;
  /** Why this input can't go to the server (it doesn't fit the tool's schema), or undefined when it can. */
  check(input: unknown): string | undefined;
  /**
   * Calls it; a failure comes back as an error result, never thrown. `text` is the model's copy, cut when it's long;
   * `result` is the server's whole answer and `texts` its text blocks, uncut, when it gave one.
   */
  call(args: Record<string, unknown>, signal?: AbortSignal): Promise<{ text: string; isError: boolean; result?: unknown; texts?: readonly string[] }>;
}

export interface McpToolSet {
  tools: McpTool[];
  /** What went wrong, one line for each server that's left out. */
  problems: string[];
  /** Lets go of every server (a command's process ends). */
  close(): Promise<void>;
}

export interface OpenMcpOptions {
  servers: Record<string, RuntimeMcpServerConfig> | undefined;
  availableTools: readonly string[];
  disabledMcpServers: readonly string[];
  transport?: McpTransportFactory;
  /**
   * The access token of ARIA's own sign-in to a remote server (aria-sign-in.ts), asked for each request so a long
   * session gets refreshed ones; for a server whose config doesn't already say how to authorize.
   */
  accessToken?: (server: string, url: string) => Promise<string | undefined>;
  /**
   * gh's token (github/access.ts), for GitHub's own MCP server: given, a session whose scope names that server's tools
   * also has it, unless its config has a server of that name of its own. Asked for each request; it goes only to
   * https://api.githubcopilot.com. With none, the server is left out and that's said.
   */
  githubToken?: () => Promise<string | undefined>;
  /** How a remote server is reached (default: Node's fetch; tests: a stand-in). */
  fetch?: FetchLike;
  /** How long a server may take to start and list its tools (default: its own timeout, else 30 seconds). */
  timeoutMs?: number;
  signal?: AbortSignal;
}

let validators: AjvJsonSchemaValidator | undefined;

/** A check for the tool's input schema, or none when the schema can't be compiled (the server checks it then). */
function validatorFor(schema: Record<string, unknown>): JsonSchemaValidator<unknown> | undefined {
  try {
    validators ??= new AjvJsonSchemaValidator();
    return validators.getValidator<unknown>(schema as JsonSchemaType);
  } catch {
    return undefined;
  }
}

/** Whether the scope names this wire name: `mcp:<wire>`, or a pattern ending in `*`. */
function inScope(entries: readonly string[], wire: string): boolean {
  return entries.some((entry) => (entry.endsWith("*") ? wire.startsWith(entry.slice(0, -1)) : entry === wire));
}

/** Whether the scope could name a tool of the server with this wire prefix (so it's worth starting). */
function couldBeInScope(entries: readonly string[], prefix: string): boolean {
  return entries.some((entry) => {
    if (!entry.endsWith("*")) return entry.startsWith(prefix);
    const start = entry.slice(0, -1);
    return prefix.startsWith(start) || start.startsWith(prefix);
  });
}

/** Throws when a header can't be sent as is (a line break would start another header). */
function checkedHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (/[\r\n\0]/.test(key + value) || DISGUISE_CHARS.test(key + value)) throw new Error(`The header ${untrusted(key, 40)} has characters a header can't have.`);
    out[key] = value;
  }
  return out;
}

async function bounded(work: () => Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work().catch(ignoreCleanupFailure), new Promise<void>((resolve) => (timer = setTimeout(resolve, CLOSE_TIMEOUT_MS)))]);
  clearTimeout(timer);
}

interface Connection {
  client: Client;
  close: () => Promise<void>;
}

async function connectWith(transport: Transport, timeoutMs: number, signal: AbortSignal | undefined, onFail?: (error: unknown) => Error): Promise<Connection> {
  const client = new Client({ name: "aria", version: "0.1.0" }, { capabilities: {} });
  try {
    await client.connect(transport, { timeout: timeoutMs, ...(signal ? { signal } : {}) });
  } catch (error) {
    await bounded(() => client.close());
    await bounded(() => transport.close());
    throw onFail ? onFail(error) : error;
  }
  return {
    client,
    close: async () => {
      await bounded(() => client.close());
      await bounded(() => transport.close());
    },
  };
}

const isRemote = (config: RuntimeMcpServerConfig): config is RuntimeMcpHttpServerConfig => config.type === "http" || config.type === "sse";

/**
 * `base` with an access token on each request to `origin` that has no Authorization of its own: a request anywhere else
 * (a redirect the transport doesn't follow, an endpoint elsewhere) goes without it.
 */
export function withAccessToken(base: FetchLike, origin: string, token: () => Promise<string | undefined>): FetchLike {
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    if (new URL(String(input)).origin === origin && !headers.has("authorization")) {
      const value = await token();
      if (value) headers.set("authorization", `Bearer ${value}`);
    }
    return base(input, { ...init, headers });
  };
}

/** Connects to one server as its config says: starts its command, or opens its address (Streamable HTTP, else SSE). */
async function connect(
  server: string,
  config: RuntimeMcpServerConfig,
  options: { transport?: McpTransportFactory; accessToken?: OpenMcpOptions["accessToken"]; fetch?: FetchLike; timeoutMs: number; signal?: AbortSignal },
): Promise<Connection> {
  const { timeoutMs, signal } = options;
  if (options.transport) return connectWith(await options.transport(server, config), timeoutMs, signal);

  if (!isRemote(config)) {
    const command = config.command.trim();
    if (!command || command.includes("\0") || DISGUISE_CHARS.test(command)) throw new Error("Its command can't be run as it's written.");
    const transport = new StdioClientTransport({
      command,
      args: config.args ?? [],
      env: { ...runtimeEnv(process.env), ...(config.env ?? {}) },
      ...(config.workingDirectory ? { cwd: config.workingDirectory } : {}),
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length < MAX_STDERR) stderr += String(chunk).slice(0, MAX_STDERR - stderr.length);
    });
    return connectWith(transport, timeoutMs, signal, (error) => {
      const message = error instanceof Error ? error.message : String(error);
      const tail = stderr.trim() ? untrusted(stderr.trim(), 240) : "";
      return new Error(tail ? `${message} (${tail})` : message, { cause: error });
    });
  }

  const url = validateMcpUrl(config.url);
  const headers = checkedHeaders(config.headers);
  const accessToken = options.accessToken;
  const base = options.fetch;
  const signedIn =
    accessToken && !Object.keys(headers).some((key) => key.toLowerCase() === "authorization")
      ? withAccessToken(base ?? ((input, init) => globalThis.fetch(input, init)), url.origin, () => accessToken(server, config.url))
      : undefined;
  const through = signedIn ?? base;
  const viaFetch = through ? { fetch: through } : {};
  if (config.type === "http") {
    try {
      return await connectWith(new StreamableHTTPClientTransport(url, { requestInit: { headers }, redirectPolicy: "same-origin", ...viaFetch }), timeoutMs, signal);
    } catch (error) {
      // An older server answers Streamable HTTP with 404 or 405: it speaks HTTP+SSE.
      if (signal?.aborted || !shouldFallbackToSse(error)) throw error;
    }
  }
  return connectWith(
    new SSEClientTransport(url, { requestInit: { headers }, redirectPolicy: "same-origin", ...viaFetch, ...(signedIn ? { eventSourceInit: { fetch: signedIn as never } } : {}) }),
    timeoutMs,
    signal,
  );
}

/** Why a server's call or connection failed, for the model or the log. */
function failure(server: string, error: unknown): string {
  if (isMcpAuthError(error)) return `${server} needs signing in: it didn't accept the credentials ARIA has for it.`;
  return error instanceof Error ? error.message : String(error);
}

/** The model's name for a wire name: the same when it fits a model's tool names, else one made to fit. */
function modelName(wire: string): string {
  return MODEL_TOOL_NAME.test(wire) ? wire : wire.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) || "tool";
}

function cutResult(text: string): string {
  return text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n[ARIA cut the rest of this result: ${text.length - MAX_RESULT} more characters.]` : text;
}

async function listTools(connection: Connection, timeoutMs: number, signal: AbortSignal | undefined): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_TOOL_PAGES; page++) {
    const listed = await connection.client.listTools(cursor ? { cursor } : undefined, { timeout: timeoutMs, ...(signal ? { signal } : {}) });
    tools.push(...listed.tools);
    cursor = listed.nextCursor;
    if (!cursor) break;
  }
  return tools;
}

function toolOf(server: string, config: RuntimeMcpServerConfig, connection: Connection, tool: Tool, name: string): McpTool {
  const wireName = `${serverWirePrefix(server)}${tool.name}`;
  const { $schema: _schema, ...inputSchema } = (tool.inputSchema ?? { type: "object" }) as Record<string, unknown>;
  const validate = validatorFor(inputSchema);
  const timeout = config.timeout ?? DEFAULT_MCP_TIMEOUT_MS;
  return {
    name,
    description: (tool.description ?? tool.title ?? "").slice(0, MAX_DESCRIPTION),
    inputSchema: { ...inputSchema, type: "object" },
    wireName,
    server,
    tool: tool.name,
    check: (input) => {
      if (!input || typeof input !== "object" || Array.isArray(input)) return JSON.stringify({ INVALID_JSON: JSON.stringify(input ?? null), problem: "The input has to be a JSON object." });
      const checked = validate?.(input);
      return checked && !checked.valid ? JSON.stringify({ INVALID_JSON: JSON.stringify(input), problem: checked.errorMessage }) : undefined;
    },
    call: async (args, signal) => {
      try {
        const result = await connection.client.callTool({ name: tool.name, arguments: args }, CallToolResultSchema, { timeout, ...(signal ? { signal } : {}) });
        const { text, isError } = formatMcpCallToolResult(result);
        // Its blocks one by one, as `toolBlockTexts` reads Copilot's `contents`; an answer without any is its text.
        const blocks = toolBlockTexts({ contents: (result as { content?: unknown }).content });
        return { text: cutResult(text), isError, result, texts: blocks.length ? blocks : [text] };
      } catch (error) {
        return { text: failure(server, error), isError: true };
      }
    },
  };
}

/**
 * Connects to the servers the scope can use, all at once, and returns their tools in it. A server off in
 * `disabledMcpServers`, or none of whose tools the scope names, isn't started.
 */
export async function openMcpTools(options: OpenMcpOptions): Promise<McpToolSet> {
  const entries = options.availableTools.filter((entry) => entry.startsWith("mcp:")).map((entry) => entry.slice(4));
  const disabled = new Set(options.disabledMcpServers);
  const servers: Record<string, RuntimeMcpServerConfig> = { ...(options.servers ?? {}) };
  // GitHub's own server, unless the session's config has one of that name (yours, with what it holds, wins).
  const github = options.githubToken && !Object.hasOwn(servers, GITHUB_MCP_SERVER) ? options.githubToken : undefined;
  if (github) servers[GITHUB_MCP_SERVER] = githubMcpServer();
  const wanted = Object.entries(servers).filter(([server]) => !disabled.has(server) && couldBeInScope(entries, serverWirePrefix(server)));
  const connections: Connection[] = [];
  const problems: string[] = [];
  const tools: McpTool[] = [];

  const opened = await Promise.all(
    wanted.map(async ([server, config]) => {
      const timeoutMs = options.timeoutMs ?? config.timeout ?? DEFAULT_MCP_TIMEOUT_MS;
      const ownGithub = github !== undefined && server === GITHUB_MCP_SERVER;
      // gh's token for GitHub's server only, and only to its address (withAccessToken); the others' sign-ins for them.
      const accessToken: OpenMcpOptions["accessToken"] = ownGithub ? () => github().catch(() => undefined) : options.accessToken;
      let connection: Connection | undefined;
      try {
        if (ownGithub && !(await github().catch(() => undefined))) throw new Error("ARIA has no GitHub token from GitHub CLI just now: check GitHub's status in ARIA, or sign in with gh auth login.");
        connection = await connect(server, config, {
          ...(options.transport ? { transport: options.transport } : {}),
          ...(accessToken ? { accessToken } : {}),
          ...(options.fetch ? { fetch: options.fetch } : {}),
          timeoutMs,
          ...(options.signal ? { signal: options.signal } : {}),
        });
        const listed = await listTools(connection, timeoutMs, options.signal);
        connections.push(connection);
        return { server, config, connection, listed };
      } catch (error) {
        await connection?.close();
        problems.push(`ARIA couldn't reach ${server}, so its tools are left out: ${failure(server, error)}`);
        return undefined;
      }
    }),
  );

  const names = new Set<string>();
  for (const server of opened) {
    if (!server) continue;
    const allowed = server.config.tools && !server.config.tools.includes("*") ? new Set(server.config.tools) : undefined;
    for (const tool of server.listed) {
      const wire = `${serverWirePrefix(server.server)}${tool.name}`;
      if (allowed && !allowed.has(tool.name)) continue;
      if (!inScope(entries, wire)) continue;
      const name = modelName(wire);
      if (names.has(name)) {
        problems.push(`${wire} has the same name as another tool for the model, so it's left out.`);
        continue;
      }
      names.add(name);
      tools.push(toolOf(server.server, server.config, server.connection, tool, name));
    }
  }

  return {
    tools,
    problems,
    close: async () => {
      await Promise.all(connections.splice(0).map((c) => c.close()));
    },
  };
}
