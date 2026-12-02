/**
 * ARIA's own tools for a task (docs/sandbox-access-plan.md, Phase B). They run in ARIA's process, outside the sandbox:
 * `fetch_ref` fetches a branch or a pull request head into the project's repository (B2), and `request_access` is the
 * one way a task asks for something it can't reach (B4): ARIA fetches a ref itself, and asks you about a path or a host
 * with the sandbox's card. Neither pushes, merges, signs in or changes the task's own branch.
 */
import { z } from "zod";
import type { AnyAriaTool, AriaTool } from "../runtime/types.ts";
import { describeFetched, type FetchedRef } from "./refs.ts";

export const FETCH_REF = "fetch_ref";
export const REQUEST_ACCESS = "request_access";

export interface WorkerToolDeps {
  /** Fetches into the project's repository; undefined for a task without one (Chats, a folder). */
  fetchRef?: (target: string) => Promise<FetchedRef>;
  /** Asks you for read access to a path, or a host, for this task (sandboxed tasks only): what the task is told. */
  requestPath?: (target: string, why: string) => Promise<string>;
  requestHost?: (target: string, why: string) => Promise<string>;
}

const REF_HELP =
  "A github.com link to a branch (…/tree/<branch>) or a pull request (…/pull/<number>), `<remote>/<branch>` for one of this project's remotes (e.g. upstream/main), a branch name (from origin), or `pr:<number>` (a pull request of origin; `pr:upstream/<number>` for upstream's).";

const fetchArgs = z.object({ ref: z.string().min(1).max(500).describe(REF_HELP) });
const accessArgs = z.object({
  kind: z.enum(["ref", "path", "host"]).describe("ref: a branch or pull request (as fetch_ref takes it); path: a local folder or file to read; host: a host to reach over the network"),
  target: z.string().min(1).max(500).describe("The ref, the absolute path, or the host name (e.g. pkgs.example.com)"),
  why: z.string().min(1).max(500).describe("What you need it for, in a sentence: the user reads it on the card"),
});

export function workerTools(deps: WorkerToolDeps): AnyAriaTool[] {
  const tools: AnyAriaTool[] = [];
  if (deps.fetchRef) {
    const fetchRef = deps.fetchRef;
    const tool: AriaTool<z.infer<typeof fetchArgs>> = {
      name: FETCH_REF,
      description: [
        "Fetches a branch or a pull request's head from GitHub into this project's repository, so you can read it with git (log, diff, show).",
        "ARIA runs the fetch, outside your sandbox and with the user's git sign-in, from this project's own remotes only.",
        "Your own branch and files don't change; nothing is pushed or merged. Use it instead of `git fetch` or `gh`.",
      ].join(" "),
      parameters: fetchArgs,
      readOnly: false,
      handler: async ({ ref }) => describeFetched(await fetchRef(ref)),
    };
    tools.push(tool);
  }
  if (deps.requestPath && deps.requestHost) {
    const { requestPath, requestHost } = deps;
    const tool: AriaTool<z.infer<typeof accessArgs>> = {
      name: REQUEST_ACCESS,
      description: [
        "Asks for something outside your sandbox that you need for this task: a branch or pull request (ARIA fetches it),",
        "a local folder or file to read, or a host to reach (the user decides on a card, and once allowed it's open for the rest of this task).",
        "Use it instead of asking the user to paste something, make a checkout or change the sandbox.",
        "Credential folders (gh, git, SSH), ARIA's own data and loopback never open; for GitHub content use the GitHub tools.",
      ].join(" "),
      parameters: accessArgs,
      readOnly: true,
      handler: async ({ kind, target, why }) => {
        if (kind === "ref") {
          if (!deps.fetchRef) return "This task has no repository to fetch into (it isn't in a git project). Read GitHub content with the GitHub tools.";
          return describeFetched(await deps.fetchRef(target));
        }
        return kind === "path" ? requestPath(target, why) : requestHost(target, why);
      },
    };
    tools.push(tool);
  }
  return tools;
}

/** A host as `request_access` takes it: a name, maybe written as a URL; undefined when it isn't one. */
export function hostName(target: string): string | undefined {
  const text = target.trim().toLowerCase();
  let host = text;
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(text)) {
    try {
      host = new URL(text).hostname;
    } catch {
      return undefined;
    }
  }
  host = host.replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host) || host === "localhost" ? host : undefined;
}

/**
 * Hosts a task never gets through `request_access`, and why (B4). Loopback is the project's setting (C1):
 * `localOpen` when it allows local connections.
 */
export function refusedHost(host: string, localOpen = false): string | undefined {
  if (host === "localhost" || /^127\./.test(host) || host === "::1" || host.endsWith(".localhost")) {
    return localOpen
      ? "Local connections are already open for this project: services running on this PC answer at 127.0.0.1 or localhost through the sandbox's proxy. Processes you start in the sandbox can't connect to each other, and no request changes that. Carry on without it, and say in your summary what you couldn't run."
      : "Local connections aren't open to this project's tasks: the user can allow them for the project in Customize › Permissions. Carry on without it, and say in your summary what you couldn't run and that it needs local connections.";
  }
  if (host === "github.com" || host === "api.github.com") {
    return "Opening GitHub to the sandbox wouldn't help: nothing in it is signed in to GitHub. Read pull requests, issues, comments and files with the GitHub tools, and fetch a branch or a pull request with fetch_ref.";
  }
  return undefined;
}
