/**
 * Which projects a message to ARIA is about, read from its text (docs/chat-project-target-plan.md, D127). Two levels: `#billing` is a
 * reference, which says "this project and no other", and a project's name in plain words is only a hint. The window draws
 * both while you type, and the engine holds ARIA to the references, so both read the text with this one function. No model.
 */
import type { Project } from "./index.ts";

export type MatchedProject = Pick<Project, "id" | "name" | "path" | "host" | "owner" | "repo" | "upstream" | "hidden">;

export interface ProjectMatch<P extends MatchedProject = MatchedProject> {
  /** Where it is in the text. */
  start: number;
  end: number;
  kind: "reference" | "words";
  /** A reference is one project's. Words can fit several. */
  projects: P[];
}

/** Words further into a message than this aren't looked at (a pasted log). References are found anywhere. */
const WORDS_SCANNED = 20_000;
/** A run of a project's words is looked up to this many words long. */
const MAX_WORDS = 8;

/** Everyday words: a project called this only matches in plain words next to "repo" or "project". */
const EVERYDAY = new Set(
  (
    "admin api app apps backend blog build chat chats cli client code common config core dashboard data demo design desktop dev docs doc e2e example examples " +
    "frontend home infra lib library main mail mobile new notes old page phone plan playground plugin preview project projects release repo sandbox script scripts " +
    "server service services session shared site task tasks temp template test tests time tmp tool tools tracker ui update utils web website work"
  ).split(" "),
);
/** The assistant's own name: "ARIA, what's running?" isn't about a project of that name. */
const ASSISTANT = "aria";
/** These say nothing about a project: "state of the" doesn't point at `state-of-the-art`. */
const FILLER = new Set("a an and at by for from in is it my of on or our the this to with".split(" "));

const REPO_CUE = "repo|repository|project|codebase";
const CUE_AFTER = new RegExp(`^["'\`]?[ \\t]+(?:${REPO_CUE})(?![\\p{L}\\p{N}_])`, "iu");
const CUE_BEFORE = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${REPO_CUE})[ \\t]+["'\`]?$`, "iu");
const IN_BEFORE = /(?<![\p{L}\p{N}_])(?:in|for|of|on|from|into)[ \t]+(?:the[ \t]+)?["'`]?$/iu;

/** What may stand right before a `#`: nothing, a space, or an opening bracket or quote. */
const BEFORE_REFERENCE = /[\s([{"'`]/;
const WORD_CHAR = /[\p{L}\p{N}\p{M}_-]/u;

const lower = (text: string) => text.toLowerCase();
const words = (text: string) => lower(text).match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
const token = (text: string) => text.trim().replace(/\s+/g, "-");
const onGitHub = (p: MatchedProject) => !p.host || lower(p.host) === "github.com";

interface ProjectIndex<P extends MatchedProject> {
  /** Each project's reference, without the `#`. */
  written: Map<number, string>;
  /** Every way to write a reference that says which project, in lower case, longest first. */
  references: Array<{ key: string; project: P }>;
  /** Projects by their name as one word: "gardencastledefense". */
  names: Map<string, P[]>;
  /** Projects by a run of their name's words, two or more but not all: "castle defense". */
  runs: Map<string, P[]>;
  repos: Map<string, P[]>;
  upstreams: Map<string, P[]>;
}

const push = <P>(map: Map<string, P[]>, key: string, project: P) => {
  const list = map.get(key);
  if (!list) map.set(key, [project]);
  else if (!list.includes(project)) list.push(project);
};

/** The end of a folder's path as a reference, one folder longer each time: `Billing`, `work/Billing`, `src/work/Billing`. */
function* folderTokens(path: string): Generator<string> {
  const parts = path.split(/[\\/]+/).filter(Boolean).map(token);
  for (let from = parts.length - 2; from >= 0; from--) yield parts.slice(from).join("/");
}

function buildIndex<P extends MatchedProject>(all: readonly P[]): ProjectIndex<P> {
  const projects = all.filter((p) => !p.hidden && token(p.name) !== "");
  const names = new Map<string, P[]>();
  const runs = new Map<string, P[]>();
  const repos = new Map<string, P[]>();
  const upstreams = new Map<string, P[]>();
  const tokens = new Map<string, P[]>();
  for (const project of projects) {
    push(tokens, lower(token(project.name)), project);
    const parts = words(project.name);
    if (parts.length > 0) push(names, parts.join(""), project);
    for (let size = 2; size < parts.length && size <= MAX_WORDS; size++) {
      for (let at = 0; at + size <= parts.length; at++) {
        const run = parts.slice(at, at + size);
        const telling = run.filter((w) => !FILLER.has(w));
        if (telling.length >= 2 && !telling.every((w) => EVERYDAY.has(w))) push(runs, run.join(" "), project);
      }
    }
    if (project.owner && project.repo) push(repos, lower(`${project.owner}/${project.repo}`), project);
    if (project.upstream) push(upstreams, lower(project.upstream), project);
  }

  const written = new Map<number, string>();
  const keys = new Map<string, P>();
  // `#123` is an issue or a tracker's task, so a name of only digits isn't a reference.
  for (const [key, list] of tokens) if (list.length === 1 && !/^\d+$/.test(key)) keys.set(key, list[0]!);
  for (const [key, list] of repos) if (list.length === 1 && !keys.has(key)) keys.set(key, list[0]!);
  for (const project of projects) {
    const name = token(project.name);
    const repo = project.owner && project.repo ? `${project.owner}/${project.repo}` : undefined;
    if (keys.get(lower(name)) === project) written.set(project.id, name);
    else if (repo && keys.get(lower(repo)) === project) written.set(project.id, repo);
    else {
      const endsWith = (key: string, p: P) => lower(p.path.split(/[\\/]+/).filter(Boolean).map(token).join("/")).endsWith(`/${key}`) || lower(p.path) === key;
      for (const folder of folderTokens(project.path)) {
        const key = lower(folder);
        if (keys.has(key) || projects.some((p) => p !== project && endsWith(key, p))) continue;
        keys.set(key, project);
        written.set(project.id, folder);
        break;
      }
    }
  }
  const references = [...keys].map(([key, project]) => ({ key, project })).sort((a, b) => b.key.length - a.key.length);
  return { written, references, names, runs, repos, upstreams };
}

const indexes = new WeakMap<readonly MatchedProject[], ProjectIndex<MatchedProject>>();

/** Kept per list: the window asks on every key press, with the same list. */
function indexOf<P extends MatchedProject>(projects: readonly P[]): ProjectIndex<P> {
  let index = indexes.get(projects) as ProjectIndex<P> | undefined;
  if (!index) {
    index = buildIndex(projects);
    indexes.set(projects, index as unknown as ProjectIndex<MatchedProject>);
  }
  return index;
}

/** How you refer to a project: `#billing`, or `#acme/billing` when another project has the name too. */
export function projectReference(project: MatchedProject, projects: readonly MatchedProject[]): string | undefined {
  const written = indexOf(projects).written.get(project.id);
  return written === undefined ? undefined : `#${written}`;
}

/** Whether what's at `end` goes on with the same word, path or address. */
function goesOn(text: string, end: number): boolean {
  const next = text[end];
  if (next === undefined) return false;
  if (/[\p{L}\p{N}\p{M}_]/u.test(next)) return true;
  return /[-./\\@]/.test(next) && /[\p{L}\p{N}_]/u.test(text[end + 1] ?? "");
}

const mayStartReference = (text: string, at: number) => at === 0 || BEFORE_REFERENCE.test(text[at - 1]!);

function findReferences<P extends MatchedProject>(text: string, index: ProjectIndex<P>): ProjectMatch<P>[] {
  const found: ProjectMatch<P>[] = [];
  if (index.references.length === 0) return found;
  for (let at = text.indexOf("#"); at !== -1; at = text.indexOf("#", at + 1)) {
    if (!mayStartReference(text, at)) continue;
    const hit = index.references.find(({ key }) => lower(text.slice(at + 1, at + 1 + key.length)) === key && !goesOn(text, at + 1 + key.length));
    if (hit) found.push({ start: at, end: at + 1 + hit.key.length, kind: "reference", projects: [hit.project] });
  }
  return found;
}

/** `owner/repo` and links to a repository's pages on github.com. A fork counts for its upstream, when that isn't a project itself. */
function findRepos<P extends MatchedProject>(text: string, index: ProjectIndex<P>): ProjectMatch<P>[] {
  const found: ProjectMatch<P>[] = [];
  if (index.repos.size === 0 && index.upstreams.size === 0) return found;
  const look = (match: RegExpExecArray, link: boolean) => {
    const name = match[1]!.replace(/\.+$/, "").replace(/\.git$/i, "");
    const start = match.index + match[0].length - match[1]!.length;
    const end = start + name.length;
    // `acme/billing/src` is a path. In a link, what comes after is a page of the repository.
    if (!link && /[\\/]/.test(text[end] ?? "")) return;
    const gitHub = (list: P[] | undefined) => (link ? list?.filter(onGitHub) : list);
    const own = gitHub(index.repos.get(lower(name)));
    const projects = own?.length ? own : gitHub(index.upstreams.get(lower(name)));
    if (projects?.length) found.push({ start, end, kind: "words", projects });
  };
  for (const match of text.matchAll(/(?<![\w.-])(?:https?:\/\/|git@)?github\.com[/:]([\w-]+\/[\w.-]+)/gi)) look(match, true);
  for (const match of text.matchAll(/(?<![\w.@/\\:-])([\w-]+\/[\w.-]+)/g)) look(match, false);
  return found;
}

/** Whether the word before `start` runs into it: `my-billing`, `src/billing`, `@billing`, `page.html#billing`. */
function runsInto(text: string, start: number): boolean {
  const before = text[start - 1];
  if (before === undefined) return false;
  if (before === "#") return !mayStartReference(text, start - 1);
  if (/[\\/@_-]/.test(before)) return true;
  return before === "." && /[\p{L}\p{N}]/u.test(text[start - 2] ?? "");
}

/** A name that's an everyday word, or the assistant's own, needs a word next to it that says a project is meant. */
function needsCue(name: string): "repo" | "in" | undefined {
  if (name === ASSISTANT) return "in";
  return EVERYDAY.has(name) || name.length < 3 || /^\d+$/.test(name) ? "repo" : undefined;
}

function hasCue(text: string, start: number, end: number, cue: "repo" | "in"): boolean {
  const before = text.slice(Math.max(0, start - 40), start);
  return CUE_AFTER.test(text.slice(end, end + 40)) || CUE_BEFORE.test(before) || (cue === "in" && IN_BEFORE.test(before));
}

function findNames<P extends MatchedProject>(text: string, index: ProjectIndex<P>): ProjectMatch<P>[] {
  const found: ProjectMatch<P>[] = [];
  if (index.names.size === 0) return found;
  const all = [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((m) => ({ text: lower(m[0]), start: m.index, end: m.index + m[0].length }));
  for (let i = 0; i < all.length; i++) {
    const first = all[i]!;
    if (runsInto(text, first.start)) continue;
    let joined = "";
    let spaced = "";
    let whole: ProjectMatch<P> | undefined;
    let part: ProjectMatch<P> | undefined;
    for (let j = i; j < all.length && j < i + MAX_WORDS; j++) {
      const word = all[j]!;
      if (j > i && !/^(?:[ \t_-]+|\.)$/.test(text.slice(all[j - 1]!.end, word.start))) break;
      joined += word.text;
      spaced += j > i ? ` ${word.text}` : word.text;
      if (goesOn(text, word.end)) continue;
      const named = index.names.get(joined);
      const cue = needsCue(joined);
      if (named && (!cue || hasCue(text, first.start, word.end, cue))) whole = { start: first.start, end: word.end, kind: "words", projects: named };
      const some = index.runs.get(spaced);
      if (some) part = { start: first.start, end: word.end, kind: "words", projects: some };
    }
    if (whole) found.push(whole);
    if (part) found.push(part);
  }
  return found;
}

/** The projects a text names, in the order they're in it, never overlapping. */
export function matchProjects<P extends MatchedProject>(text: string, projects: readonly P[]): ProjectMatch<P>[] {
  if (projects.length === 0 || !text) return [];
  const index = indexOf(projects);
  const start = text.slice(0, WORDS_SCANNED);
  const taken: ProjectMatch<P>[] = [];
  const free = (m: ProjectMatch<P>) => taken.every((t) => m.end <= t.start || m.start >= t.end);
  // References first, then a repository's own name, then the longest name.
  const names = findNames(start, index).sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  for (const match of [...findReferences(text, index), ...findRepos(start, index), ...names]) if (free(match)) taken.push(match);
  return taken.sort((a, b) => a.start - b.start);
}

/** The projects of these matches, once each. */
export function matchedProjects<P extends MatchedProject>(matches: readonly ProjectMatch<P>[], kind: ProjectMatch["kind"]): P[] {
  const found = new Map<number, P>();
  for (const match of matches) if (match.kind === kind) for (const project of match.projects) found.set(project.id, project);
  return [...found.values()];
}

/** The `#…` being typed at the cursor, for the list of projects. Only digits is an issue's or a task's number: no list. */
export function referenceAt(text: string, cursor: number): { start: number; end: number; query: string } | undefined {
  if (cursor < 1) return undefined;
  const at = text.lastIndexOf("#", cursor - 1);
  if (at === -1 || cursor - at > 200 || !mayStartReference(text, at)) return undefined;
  const query = text.slice(at + 1, cursor);
  if (/\s/.test(query) || /^\d+$/.test(query)) return undefined;
  let end = cursor;
  while (end < text.length && (WORD_CHAR.test(text[end]!) || text[end] === "/")) end++;
  return { start: at, end, query };
}

/** The projects to offer for what's typed after `#`: those that start with it first, pinned ones before others. */
export function projectCandidates<P extends MatchedProject & Pick<Project, "pinned">>(projects: readonly P[], query: string, max = 8): P[] {
  const { written } = indexOf(projects);
  const asked = lower(query);
  const rank = (p: P) => (lower(written.get(p.id)!).startsWith(asked) || lower(p.name).startsWith(asked) ? 0 : 1);
  return projects
    .filter((p) => written.has(p.id) && [written.get(p.id)!, token(p.name), p.owner && p.repo ? `${p.owner}/${p.repo}` : ""].some((t) => lower(t).includes(asked)))
    .sort((a, b) => rank(a) - rank(b) || Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .slice(0, max);
}
