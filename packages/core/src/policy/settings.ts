/** Your worker permission rules and sandbox settings (Customize › Permissions; PLAN.md §4.8, D20, D26, D27). */
import { randomUUID } from "node:crypto";
import type { PolicyRule, ProjectSandbox, RuleEffect, RuleScope, SandboxProfile, SandboxRollout } from "@aria/protocol";
import type { Store } from "../store/store.ts";
import { checkRule } from "./breadth.ts";
import { ruleShape } from "./command.ts";
import { DEFAULT_ALLOWED_HOSTS, DEFAULT_RULES, GITHUB_HOSTS } from "./defaults.ts";

const RULES_KEY = "policy.rules";
const SANDBOX_KEY = "sandbox.settings";
/** Each project's own sandbox setting and exceptions (docs/sandbox-access-plan.md, C1, C2), by project id. */
const PROJECT_SANDBOX_KEY = "sandbox.projects";
/** docs/sandbox-access-plan.md's rollout switches (Phase D): only the ones turned off are stored as false. */
const ROLLOUT_KEY = "sandbox.rollout";
const PROFILES: readonly SandboxProfile[] = ["strict", "workspace", "off"];
/**
 * Host lists ARIA shipped as its defaults: a stored list that is still one of them is the defaults, and follows them.
 * The first had only the package registries; the second added GitHub's hosts, which B5 took out again
 * (docs/sandbox-access-plan.md). A list you changed keeps what you saved.
 */
const SHIPPED_HOST_LISTS: readonly (readonly string[])[] = [DEFAULT_ALLOWED_HOSTS, [...DEFAULT_ALLOWED_HOSTS, ...GITHUB_HOSTS]];

function isShippedHosts(hosts: readonly string[] | undefined): boolean {
  if (!hosts) return false;
  const stored = new Set(hosts.map((h) => h.trim().toLowerCase()));
  return SHIPPED_HOST_LISTS.some((list) => list.length === stored.size && list.every((h) => stored.has(h)));
}

export interface SandboxSettings {
  /** Run tasks in the runtime's sandbox when the PC can. */
  enabled: boolean;
  /** Hosts sandboxed tasks may reach. */
  allowedHosts: string[];
  /** Local directories or files sandboxed tasks may read outside their worktrees. */
  allowedPaths: string[];
}

export interface RuleInput {
  id?: string | undefined;
  match: string;
  effect: RuleEffect;
  note?: string | undefined;
  exact?: boolean | undefined;
  scope?: RuleScope | undefined;
}

/** A project's change: `profile: null` follows the switch again. */
export interface ProjectSandboxPatch {
  profile?: SandboxProfile | null | undefined;
  allowedHosts?: string[] | undefined;
  allowedPaths?: string[] | undefined;
}

type StoredProjects = Record<string, { profile?: string; allowedHosts?: string[]; allowedPaths?: string[] }>;

const cleanHosts = (hosts: readonly string[]) => [...new Set(hosts.map((h) => h.trim().toLowerCase()).filter(Boolean))];
const cleanPaths = (paths: readonly string[]) => [...new Set(paths.map((p) => p.trim()).filter(Boolean))];

const collapse = (match: string) => match.trim().replace(/\s+/g, " ");

/**
 * Two rules with the same key are the same rule: the same words (an exact rule's letter case counts, as it does when
 * it matches), the same exactness and the same scope.
 */
export const ruleKey = (rule: { match: string; exact?: boolean | undefined; scope?: RuleScope | undefined }) =>
  `${rule.scope ?? "everywhere"}|${rule.exact ? `exact|${collapse(rule.match)}` : collapse(rule.match).toLowerCase()}`;

/** The same rule as saved before: nothing about what it allows changed (its note may have). */
const unchanged = (a: PolicyRule, b: PolicyRule) =>
  a.id === b.id && a.match === b.match && a.effect === b.effect && (a.exact === true) === (b.exact === true) && (a.scope ?? "everywhere") === (b.scope ?? "everywhere");

export class PolicyStore {
  constructor(private readonly deps: { db: () => Store }) {}

  /** Yours, or the defaults until you change them (so new defaults reach you until then). */
  rules(): PolicyRule[] {
    return this.deps.db().getSetting<PolicyRule[]>(RULES_KEY) ?? DEFAULT_RULES.map((rule) => ({ ...rule }));
  }

  /** Whether your rules are still the defaults (saving any rule makes the list yours). */
  usesDefaults(): boolean {
    return this.deps.db().getSetting<PolicyRule[] | null>(RULES_KEY) == null;
  }

  /**
   * Saves the whole list. A new or changed Auto rule has to pass the save checks (D26: breadth, destructive commands);
   * one saved before and unchanged is kept as it is, so an old rule never blocks an unrelated save.
   */
  saveRules(input: readonly RuleInput[]): PolicyRule[] {
    const stored = this.rules();
    const seen = new Set<string>();
    const rules = input.map((rule): PolicyRule => {
      const match = collapse(rule.match);
      const shape = ruleShape(match, false, "powershell");
      if (!shape || /^[<-]/.test(shape.program) || shape.program.startsWith("/")) throw new Error(`\`${match}\` doesn't start with a command.`);
      const key = ruleKey({ match, exact: rule.exact, scope: rule.scope });
      if (seen.has(key)) throw new Error(`There are two rules for \`${match}\`.`);
      seen.add(key);
      const next: PolicyRule = {
        id: rule.id ?? randomUUID(),
        match,
        effect: rule.effect,
        ...(rule.note?.trim() ? { note: rule.note.trim() } : {}),
        ...(rule.exact ? { exact: true } : {}),
        ...(rule.scope ? { scope: rule.scope } : {}),
      };
      if (next.effect === "auto" && !stored.some((s) => unchanged(s, next))) {
        const { problems } = checkRule(next);
        if (problems.length > 0) throw new Error(`\`${match}\`: ${problems[0]}`);
      }
      return next;
    });
    this.deps.db().setSetting(RULES_KEY, rules);
    return rules;
  }

  resetRules(): PolicyRule[] {
    this.deps.db().setSetting(RULES_KEY, null);
    return this.rules();
  }

  sandbox(): SandboxSettings {
    const stored = this.deps.db().getSetting<Partial<SandboxSettings>>(SANDBOX_KEY) ?? {};
    const allowedHosts = !stored.allowedHosts || isShippedHosts(stored.allowedHosts) ? [...DEFAULT_ALLOWED_HOSTS] : stored.allowedHosts;
    const allowedPaths = Array.isArray(stored.allowedPaths) ? stored.allowedPaths.map((p) => p.trim()).filter(Boolean) : [];
    return { enabled: stored.enabled ?? true, allowedHosts, allowedPaths };
  }

  setSandbox(patch: Partial<SandboxSettings>): SandboxSettings {
    const hosts = patch.allowedHosts ? [...new Set(patch.allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean))] : undefined;
    const paths = patch.allowedPaths ? [...new Set(patch.allowedPaths.map((p) => p.trim()).filter(Boolean))] : undefined;
    const next: SandboxSettings = {
      ...this.sandbox(),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(hosts ? { allowedHosts: hosts } : {}),
      ...(paths ? { allowedPaths: paths } : {}),
    };
    this.deps.db().setSetting(SANDBOX_KEY, next);
    return next;
  }

  /** Projects with a sandbox setting or exceptions of their own; a stored `"local"` value migrates to `"workspace"`. */
  projectSandboxes(): ProjectSandbox[] {
    const stored = this.deps.db().getSetting<StoredProjects>(PROJECT_SANDBOX_KEY) ?? {};
    return Object.entries(stored).flatMap(([key, value]): ProjectSandbox[] => {
      const repoId = Number(key);
      if (!Number.isInteger(repoId) || repoId <= 0 || !value || typeof value !== "object") return [];
      const mapped = value.profile === "local" ? "workspace" : value.profile;
      const profile = PROFILES.find((p) => p === mapped);
      const allowedHosts = Array.isArray(value.allowedHosts) ? cleanHosts(value.allowedHosts) : [];
      const allowedPaths = Array.isArray(value.allowedPaths) ? cleanPaths(value.allowedPaths) : [];
      if (!profile && !allowedHosts.length && !allowedPaths.length) return [];
      return [{ repoId, ...(profile ? { profile } : {}), allowedHosts, allowedPaths }];
    });
  }

  projectSandbox(repoId: number): ProjectSandbox | undefined {
    return this.projectSandboxes().find((p) => p.repoId === repoId);
  }

  /**
   * The sandbox a project's tasks get: its own setting, else the switch's (Workspace when it's on, Off when it's off).
   * Whether this PC can run the sandbox is the engine's to add.
   */
  profileFor(repoId: number | undefined): SandboxProfile {
    const own = repoId !== undefined ? this.projectSandbox(repoId)?.profile : undefined;
    return own ?? (this.sandbox().enabled ? "workspace" : "off");
  }

  setProjectSandbox(repoId: number, patch: ProjectSandboxPatch): ProjectSandbox | undefined {
    const current = this.projectSandbox(repoId) ?? { repoId, allowedHosts: [], allowedPaths: [] };
    const profile = patch.profile === null ? undefined : (patch.profile ?? current.profile);
    const next: ProjectSandbox = {
      repoId,
      ...(profile ? { profile } : {}),
      allowedHosts: patch.allowedHosts ? cleanHosts(patch.allowedHosts) : current.allowedHosts,
      allowedPaths: patch.allowedPaths ? cleanPaths(patch.allowedPaths) : current.allowedPaths,
    };
    const all = this.projectSandboxes().filter((p) => p.repoId !== repoId);
    const keep = next.profile || next.allowedHosts.length || next.allowedPaths.length;
    const stored: StoredProjects = {};
    for (const p of keep ? [...all, next] : all) {
      stored[String(p.repoId)] = { ...(p.profile ? { profile: p.profile } : {}), allowedHosts: p.allowedHosts, allowedPaths: p.allowedPaths };
    }
    this.deps.db().setSetting(PROJECT_SANDBOX_KEY, stored);
    return keep ? next : undefined;
  }

  /** The rollout switches (Phase D): each on unless you turned it off. */
  rollout(): SandboxRollout {
    const stored = this.deps.db().getSetting<Partial<Record<keyof SandboxRollout, unknown>>>(ROLLOUT_KEY) ?? {};
    return { codeLinks: stored.codeLinks !== false, fetchForTasks: stored.fetchForTasks !== false, projectSandbox: stored.projectSandbox !== false };
  }

  setRollout(patch: Partial<SandboxRollout>): SandboxRollout {
    const next: SandboxRollout = { ...this.rollout() };
    for (const key of ["codeLinks", "fetchForTasks", "projectSandbox"] as const) {
      if (typeof patch[key] === "boolean") next[key] = patch[key];
    }
    this.deps.db().setSetting(ROLLOUT_KEY, next);
    return next;
  }

  /** A project's own sandbox as its tasks get it: none while "Sandbox per project" is off (Phase D). */
  activeProjectSandbox(repoId: number | undefined): ProjectSandbox | undefined {
    return repoId !== undefined && this.rollout().projectSandbox ? this.projectSandbox(repoId) : undefined;
  }

  /** The sandbox a project's tasks get: `profileFor`, or the switch's for every project while "Sandbox per project" is off. */
  taskProfile(repoId: number | undefined): SandboxProfile {
    return this.profileFor(this.rollout().projectSandbox ? repoId : undefined);
  }
}
