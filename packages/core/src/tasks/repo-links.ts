/**
 * Links to a GitHub repository's code in a brief, and the project they name (docs/sandbox-access-plan.md, A3). A task in
 * Chats works in an empty folder of its own: given a link to a repository's code (its front page, a branch, a file),
 * it has nothing of that code to read, so it starts in the project instead, or after the repository is cloned. A link to
 * a pull request, an issue or a comment isn't one of these: a task reads those with its GitHub tools, wherever it runs.
 */
import type { Project } from "@aria/protocol";

/** A link to a repository's code on github.com. */
export interface CodeLink {
  owner: string;
  repo: string;
  /** The branch, tag or commit a `tree/…` or `blob/…` link names (for `blob`, its first part: a ref with a slash in it can't be told from the path). */
  ref?: string;
}

/** github.com's own pages, which look like `<owner>/<repo>` but aren't a repository. */
const NOT_OWNERS = new Set([
  "about", "apps", "collections", "customer-stories", "enterprise", "events", "explore", "features", "issues", "login", "marketplace",
  "new", "notifications", "orgs", "pricing", "pulls", "search", "settings", "sponsors", "topics", "trending", "users",
]);

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
/** A ref as git allows one, roughly; anything else isn't offered as a base. */
const REF = /^[A-Za-z0-9._/-]{1,200}$/;

/**
 * The code links in a text: `https://github.com/<owner>/<repo>`, `…/tree/<ref>` and `…/blob/<ref>/<path>`, once each
 * (owner and repo compared without letter case). Not `www.` or another host's, and not a pull request, issue,
 * commit or any other page of the repository.
 */
export function codeLinks(text: string): CodeLink[] {
  const found = new Map<string, CodeLink>();
  for (const match of text.matchAll(/https?:\/\/github\.com\/([^\s"'`<>()[\]{}]+)/gi)) {
    const parts = match[1]!.replace(/[#?].*$/, "").replace(/[.,;:!]+$/, "").split("/").filter(Boolean);
    const [owner, rawRepo, page, ...rest] = parts;
    if (!owner || !rawRepo || NOT_OWNERS.has(owner.toLowerCase()) || !OWNER.test(owner)) continue;
    const repo = rawRepo.replace(/\.git$/i, "");
    if (!REPO.test(repo) || repo === "." || repo === "..") continue;
    let ref: string | undefined;
    if (page === undefined) ref = undefined;
    else if (page === "tree" && rest.length > 0) ref = rest.join("/");
    else if (page === "blob" && rest.length > 0) ref = rest[0];
    else continue;
    if (ref !== undefined && !REF.test(ref)) ref = undefined;
    const key = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
    const before = found.get(key);
    // The same repository twice: the link with a ref says more.
    if (!before || (before.ref === undefined && ref !== undefined)) found.set(key, { owner, repo, ...(ref ? { ref } : {}) });
  }
  return [...found.values()];
}

/**
 * The project a link names: the one whose GitHub remote is that repository, else the fork whose `upstream` it is.
 * Hidden projects don't count, as they don't for `start_task`.
 */
export function projectForLink(projects: readonly Project[], link: CodeLink): { project: Project; via: "origin" | "upstream" } | undefined {
  const wanted = `${link.owner}/${link.repo}`.toLowerCase();
  const visible = projects.filter((p) => !p.hidden && p.kind !== "folder" && (!p.host || p.host.toLowerCase() === "github.com"));
  const own = visible.find((p) => p.owner && p.repo && `${p.owner}/${p.repo}`.toLowerCase() === wanted);
  if (own) return { project: own, via: "origin" };
  const fork = visible.find((p) => p.upstream?.toLowerCase() === wanted);
  return fork ? { project: fork, via: "upstream" } : undefined;
}

/**
 * Why a task with this brief doesn't start in Chats, and where it should start instead; undefined when nothing in the
 * brief links a repository's code. `who`: ARIA's `start_task` (told what to call next) or you, from New session.
 * `fetches: false`: ARIA doesn't fetch a base for a task (Phase D's switch for B3 is off), so no base is suggested.
 */
export function chatsRefusal(brief: string, projects: readonly Project[], who: "aria" | "you", options: { fetches?: boolean } = {}): string | undefined {
  const found = codeLinks(brief)[0];
  if (!found) return undefined;
  const link: CodeLink = options.fetches === false ? { owner: found.owner, repo: found.repo } : found;
  const name = `github.com/${link.owner}/${link.repo}`;
  const match = projectForLink(projects, link);
  if (who === "aria") {
    if (match?.via === "origin") {
      return `Not started: the brief links ${name}, which is the project "${match.project.name}", and a task in Chats starts in an empty folder without its code. Start it in that project (repo: "${match.project.name}")${link.ref ? `, with base: "${link.ref}"` : ""}.`;
    }
    if (match) {
      // The fork's worktrees start from upstream's branch once ARIA fetches it (B3): base "upstream/<ref>".
      return `Not started: the brief links ${name}, which is the upstream of the project "${match.project.name}" (a fork), and a task in Chats starts in an empty folder without its code. Start it in that project (repo: "${match.project.name}")${link.ref ? `, with base: "upstream/${link.ref}" (ARIA fetches it)` : ""}.`;
    }
    return `Not started: the brief links ${name}, which isn't one of the user's projects, and a task in Chats starts in an empty folder without its code. Clone it with clone_repo (the user's own message has to name it), then start the task in that project${link.ref ? ` with base: "${link.ref}"` : ""}. A task in Chats can still read a pull request, an issue or a comment with its GitHub tools: link that page instead of the code.`;
  }
  if (match) {
    const what = match.via === "origin" ? `your project ${match.project.name}` : `the upstream of your project ${match.project.name}`;
    const base = link.ref ? (match.via === "origin" ? link.ref : `upstream/${link.ref}`) : undefined;
    return `This links ${name}, which is ${what}: start the task there${base ? ` with base ${base}` : ""}. In Chats it would start in an empty folder without the code.`;
  }
  return `This links ${name}, which isn't one of your projects, and a task in Chats starts in an empty folder without its code. Add it first (Add project › Repository URL…), then start the task in that project.`;
}
