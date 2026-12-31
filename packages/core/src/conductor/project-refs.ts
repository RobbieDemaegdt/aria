import { matchedProjects, matchProjects, projectReference, type Project } from "@aria/protocol";

/**
 * The projects your message to ARIA is about (docs/chat-project-target-plan.md, D127): what ARIA is told of them with the message, and
 * the rule a `#project` in it sets: a session for that message starts in that project, and in no other.
 */
export interface MessageProjects {
  /** The projects your message refers to with `#`. None: ARIA picks the project itself, as ever. */
  only: Project[];
  /** The `<projects>` block that goes along in front of your words, when the message names a project. */
  note?: string;
}

/** On one line, and without what could close the block. */
const plain = (text: string) => text.replace(/[\s<>]+/g, " ").trim();
const describe = (p: Project) => `"${plain(p.name)}" (folder: ${plain(p.path)})`;

export function messageProjects(text: string, projects: readonly Project[]): MessageProjects {
  const matches = matchProjects(text, projects);
  const only = matchedProjects(matches, "reference");
  const lines = only.map((p) => `- ${projectReference(p, projects)} is the user's project ${describe(p)}.`);
  if (only.length > 0) lines.push(`- A session for this message starts in ${only.length === 1 ? "that project" : "those projects"} only: the user chose with #.`);
  const said = new Set<string>();
  for (const match of matches) {
    if (match.kind !== "words" || match.projects.every((p) => only.includes(p))) continue;
    const quoted = plain(text.slice(match.start, match.end));
    if (said.has(quoted.toLowerCase())) continue;
    said.add(quoted.toLowerCase());
    const fits = match.projects.slice(0, 5).map(describe);
    lines.push(`- "${quoted}" may mean the user's project ${fits.join(" or ")}${match.projects.length > fits.length ? " or another one" : ""}.`);
    if (said.size === 10) break;
  }
  return { only, ...(lines.length > 0 ? { note: ["<projects>", ...lines, "</projects>"].join("\n") } : {}) };
}

/** Why a session doesn't start in this project: your message refers to others. Said to ARIA, with what to pass instead. */
export function elsewhereRefusal(project: Project, only: readonly Project[]): string | undefined {
  if (only.length === 0 || only.some((p) => p.id === project.id)) return undefined;
  const allowed = only.map((p) => `repo: "${p.path}"`).join(" or ");
  return `Not started: the user's message refers to ${only.map((p) => `"${p.name}"`).join(" and ")} with #, so a session for it doesn't start in "${project.name}". Start it there (${allowed}). If it does belong in "${project.name}", ask the user to refer to that project with #.`;
}
