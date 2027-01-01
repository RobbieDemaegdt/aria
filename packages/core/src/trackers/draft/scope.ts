/**
 * What the tracker drafter's session may call (D83): the read tools of one server that ARIA may call on its own (read
 * class, named like a read, Auto for ARIA), without the generic request tools such as `api_get`, and its own
 * `propose_tracker_config`. No write tool, no built-in tool, no other server. The policy is the second line behind
 * `availableTools`, and it stops the reads after `MAX_DRAFTER_READS`, once the draft is done, or when time is nearly
 * up with nothing proposed. The session's pre-tool hook asks it too: the runtime asks no permission for a read-only tool.
 */
import type { McpConfigState } from "../../integrations/config.ts";
import { duplicates, isSeen, viewTools, type Catalog, type CatalogTool, type StoredRule } from "../../integrations/rules.ts";
import { classifyTool, serverWirePrefix } from "../../integrations/scope.ts";
import type { PermissionAsk, PermissionVerdict, PolicyDecider } from "../../runtime/types.ts";

export const PROPOSE_TOOL = "propose_tracker_config";
/** The reads a drafting session may make. */
export const MAX_DRAFTER_READS = 30;
/** The whole drafting session's time, Try it included. */
export const DRAFTER_TIMEOUT_MS = 10 * 60_000;
/** With nothing proposed after this long, no more reads: what is left is for proposing (D98). */
export const DRAFTER_READ_MS = 5 * 60_000;

/** A tool that sends any request it is given (`api_get`, `http_request`, `graphql`): the drafter reads with the server's own reads. */
export function isGenericRequestTool(tool: string): boolean {
  const name = tool.trim().toLowerCase();
  return (
    /^(?:api|http|https|rest|graphql|raw|odata)(?:_(?:get|request|call|query|fetch|read))?$/.test(name) ||
    /^(?:fetch|request|call_api|graphql_query|run_query|execute_query|raw_request|send_request)$/.test(name)
  );
}

export interface DrafterScope {
  availableTools: string[];
  disabledMcpServers: string[];
  /** The wire names of the reads it may call. */
  readWires: ReadonlySet<string>;
  /** The server's tools it may call, and the others, with their descriptions and input schemas, for its prompt. */
  reads: CatalogTool[];
  others: CatalogTool[];
  /** Every tool name of the server, without its prefix. */
  toolNames: ReadonlySet<string>;
}

export type DrafterScopeResult = { ok: true; scope: DrafterScope } | { ok: false; error: string };

/** The drafting session's tools for `server`, or why it can't draft from it. */
export function drafterScope(server: string, catalog: Catalog, storedRules: readonly StoredRule[], mcpConfig?: McpConfigState): DrafterScopeResult {
  const listed = catalog.servers.find((s) => s.name === server && isSeen(catalog, s));
  if (!listed) return { ok: false, error: `${server} isn't a server of your setup. Check it in Customize › Integrations first.` };
  const keeps = duplicates(catalog).get(server);
  if (keeps) return { ok: false, error: `${server} has the same address as ${keeps}, so ARIA leaves it out. Draft from ${keeps}.` };
  if (mcpConfig?.servers.some((s) => s.name === server && !s.enabled) || listed.status === "disabled") {
    return { ok: false, error: `${server} is turned off. Turn it on in Customize › Integrations first.` };
  }
  const views = viewTools(catalog, storedRules).filter((v) => v.entry.server === server && v.seen);
  const readViews = views.filter((v) => v.cls === "read" && classifyTool(v.entry.tool) === "read" && v.rules.aria.effect === "auto" && !isGenericRequestTool(v.entry.tool));
  if (readViews.length === 0) {
    return { ok: false, error: `${server} has no read tool ARIA may call on its own, so there is nothing to draft from. Check its tools in Customize › Integrations.` };
  }
  const readWires = new Set(readViews.map((v) => v.entry.wireName));
  const seenServers = [...new Set([...catalog.servers.filter((s) => isSeen(catalog, s)).map((s) => s.name), ...(mcpConfig?.servers ?? []).map((s) => s.name)])];
  return {
    ok: true,
    scope: {
      availableTools: ["custom:*", ...readViews.map((v) => `mcp:${v.entry.wireName}`)],
      disabledMcpServers: seenServers.filter((name) => name !== server),
      readWires,
      reads: readViews.map((v) => v.entry),
      others: views.filter((v) => !readWires.has(v.entry.wireName)).map((v) => v.entry),
      toolNames: new Set(views.map((v) => v.entry.tool)),
    },
  };
}

/** The drafting session's permission handler: its own tool, and its scoped reads until the limit or the end. */
export class DrafterPolicy implements PolicyDecider {
  private reads = 0;

  constructor(
    private readonly readWires: ReadonlySet<string>,
    private readonly done: () => boolean,
    private readonly maxReads = MAX_DRAFTER_READS,
    private readonly timeUp: () => boolean = () => false,
  ) {}

  /** The reads it approved. */
  get readCount(): number {
    return this.reads;
  }

  decide(ask: PermissionAsk): PermissionVerdict {
    if (ask.kind === "custom-tool") {
      return ask.tool === PROPOSE_TOOL ? { approve: true } : { approve: false, reason: `The drafter may only call ${PROPOSE_TOOL}.` };
    }
    if (ask.kind === "mcp") {
      const prefix = serverWirePrefix(ask.server);
      const tool = ask.tool.startsWith(prefix) ? ask.tool.slice(prefix.length) : ask.tool;
      if (classifyTool(tool) !== "read" || isGenericRequestTool(tool)) return { approve: false, reason: "The drafter only reads, with the server's own read tools." };
      if (!this.readWires.has(ask.tool)) return { approve: false, reason: `${ask.tool} isn't one of the drafter's read tools.` };
      if (this.done()) return { approve: false, reason: "The draft is done: no more reads." };
      if (this.reads >= this.maxReads) return { approve: false, reason: `The drafter has made its ${this.maxReads} reads. Propose the config with what you have.` };
      if (this.timeUp()) return { approve: false, reason: "Time is nearly up: propose the config with what you have." };
      this.reads++;
      return { approve: true };
    }
    return { approve: false, reason: `The drafter may only call its server's read tools and ${PROPOSE_TOOL}.` };
  }
}
