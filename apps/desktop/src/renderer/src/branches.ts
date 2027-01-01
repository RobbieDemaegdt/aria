import type { BranchList, BranchOption, TaskLocation } from "@aria/protocol";
import { say } from "./pc";

/** A line of New session's list of branches (docs/branch-picker-plan.md). */
export interface BranchRow {
  name: string;
  /** What picking it puts in the field; "" is the project's default. No two rows have the same. */
  base: string;
  note?: string;
  when?: string;
  /** It's there, but a session can't start from it. */
  disabled?: boolean;
}

export interface BranchGroup {
  /** Nothing for the first row, which stands on its own. */
  label?: string;
  rows: BranchRow[];
  /** How many more match. */
  more: number;
}

/** What a session starts from when you pick nothing: the project's default branch, or for a rerun what that session started from. */
export interface FirstBranch {
  name: string;
  base: string;
  note: string;
}

/** How many of a group are shown; typing finds the others. */
const PER_GROUP = 20;
const ARIA_BRANCH = /^aria\//;

const UNITS: ReadonlyArray<[ms: number, unit: string]> = [
  [365 * 86_400_000, "y"],
  [30 * 86_400_000, "mo"],
  [7 * 86_400_000, "wk"],
  [86_400_000, "d"],
  [3_600_000, "h"],
  [60_000, "min"],
];

export function branchAge(at: number, now: number): string {
  const [ms, unit] = UNITS.find(([size]) => now - at >= size) ?? [];
  return ms ? `${Math.floor((now - at) / ms)} ${unit} ago` : "just now";
}

/** `origin` when it follows the branch of its own name there, else that branch in full. */
const followed = (branch: BranchOption) => (branch.follows?.endsWith(`/${branch.name}`) ? branch.follows.slice(0, -branch.name.length - 1) : branch.follows);

function note(branch: BranchOption, where: TaskLocation): string | undefined {
  if (branch.unusable) return "ARIA can't start from this name";
  if (where === "cloud") return undefined;
  if (branch.changed) return `changed on ${followed(branch)}`;
  if (branch.behind) return `${branch.behind} behind ${followed(branch)}`;
  return undefined;
}

/** Text that names more than a branch: ARIA fetches it when the session starts (refs.ts). */
export const isLinkOrPr = (text: string): boolean => /^(?:https?:\/\/|pr:)/i.test(text.trim());

/**
 * The branches in the order the list shows them: what you get without picking, those on this PC, each remote's, and those of
 * ARIA's own sessions. A cloud session starts from a branch on GitHub, by its plain name, so it gets only origin's.
 */
export function branchGroups(list: BranchList | null, { first, where, query, now }: { first: FirstBranch; where: TaskLocation; query: string; now: number }): BranchGroup[] {
  const wanted = query.trim().toLowerCase();
  const offered = (list?.branches ?? [])
    .filter((b) => (where === "cloud" ? b.remote === "origin" : !b.sameHere))
    .map((branch) => ({ branch, base: where === "cloud" ? branch.name : branch.base }));
  // The first row is this branch already.
  const own = offered.find((o) => o.base === first.name);
  const matching = offered.filter((o) => o !== own && (o.branch.name.toLowerCase().includes(wanted) || o.base.toLowerCase().includes(wanted)));

  const group = (label: string, items: typeof matching, place = false): BranchGroup => ({
    label,
    rows: items.slice(0, PER_GROUP).map(({ branch, base }) => {
      const text = note(branch, where) ?? (place && branch.remote && where !== "cloud" ? `on ${branch.remote}` : undefined);
      return {
        name: branch.name,
        base,
        ...(text ? { note: text } : {}),
        when: branch.committedAt === undefined ? "not fetched yet" : branchAge(branch.committedAt, now),
        ...(branch.unusable ? { disabled: true } : {}),
      };
    }),
    more: Math.max(0, items.length - PER_GROUP),
  });
  const others = matching.filter((o) => !ARIA_BRANCH.test(o.branch.name));
  const remotes = [...new Set(others.flatMap((o) => (o.branch.remote ? [o.branch.remote] : [])))].sort((a, b) => Number(b === "origin") - Number(a === "origin") || a.localeCompare(b));
  const state = own && note(own.branch, where);
  return [
    { rows: first.name.toLowerCase().includes(wanted) ? [{ name: first.name || "Default branch", base: first.base, note: state ? `${first.note} · ${state}` : first.note }] : [], more: 0 },
    group(say("On this PC"), others.filter((o) => !o.branch.remote)),
    ...remotes.map((remote) => group(`On ${remote}`, others.filter((o) => o.branch.remote === remote))),
    group("ARIA's sessions", matching.filter((o) => ARIA_BRANCH.test(o.branch.name)), true),
  ].filter((g) => g.rows.length > 0);
}
