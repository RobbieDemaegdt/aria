/**
 * Multi-account GitHub resolution and fallback prompt helpers.
 *
 * Resolution hierarchy for any github.com repository:
 *   1. Explicit project binding (`project.githubAccount`) -> source: "project"
 *   2. Unambiguous same-owner sibling binding (`otherProject.githubAccount`) -> source: "org"
 *   3. Repository owner matches a signed-in GitHub login (`owner === login`) -> source: "owner"
 *   4. Active/default GitHub CLI account -> source: "default"
 */
import type { GitHubAccountPrompt, GitHubAccountSource, Project } from "@aria/protocol";
import { GitHubFailure } from "./client.ts";
import { PushRefused } from "../tasks/push.ts";

export interface ResolvedAccount {
  login: string | undefined;
  source: GitHubAccountSource;
}

export interface ResolveAccountInput {
  project?: { id?: number; owner?: string; upstream?: string; githubAccount?: string } | undefined;
  owner?: string | undefined;
  allProjects?: readonly { id?: number; host?: string; owner?: string; upstream?: string; hidden?: boolean; githubAccount?: string }[] | undefined;
  availableLogins: readonly string[];
  defaultLogin?: string | undefined;
}

function canonical(login: string, availableLogins: readonly string[]): string {
  const key = login.trim().toLowerCase();
  return availableLogins.find((candidate) => candidate.toLowerCase() === key) ?? login.trim();
}

function ownersOf(project: Pick<Project, "owner" | "upstream">): string[] {
  const out: string[] = [];
  if (project.owner) out.push(project.owner.toLowerCase());
  const upstreamOwner = project.upstream?.split("/")[0]?.trim().toLowerCase();
  if (upstreamOwner && !out.includes(upstreamOwner)) out.push(upstreamOwner);
  return out;
}

/**
 * Resolves which GitHub account to use for a repository without mutating global `gh` CLI state.
 */
export function resolveAccountForRepo(input: ResolveAccountInput): ResolvedAccount {
  const { project, allProjects = [], availableLogins, defaultLogin } = input;
  if (project?.githubAccount?.trim()) {
    return { login: canonical(project.githubAccount, availableLogins), source: "project" };
  }

  const targetOwner = (input.owner ?? project?.owner)?.trim().toLowerCase();
  const upstreamOwner = project?.upstream?.split("/")[0]?.trim().toLowerCase();
  const candidateOwners = [targetOwner, upstreamOwner].filter((o): o is string => Boolean(o));

  if (candidateOwners.length > 0 && allProjects.length > 0) {
    const siblingLogins = new Map<string, string>();
    for (const other of allProjects) {
      if (other.hidden || !other.githubAccount?.trim()) continue;
      if (other.host && other.host !== "github.com") continue;
      const otherOwners = ownersOf(other);
      if (!candidateOwners.some((owner) => otherOwners.includes(owner))) continue;
      const login = canonical(other.githubAccount, availableLogins);
      if (availableLogins.length > 0 && !availableLogins.some((a) => a.toLowerCase() === login.toLowerCase())) continue;
      siblingLogins.set(login.toLowerCase(), login);
    }
    if (siblingLogins.size === 1) {
      const [login] = siblingLogins.values();
      return { login, source: "org" };
    }
  }

  for (const owner of candidateOwners) {
    const matched = availableLogins.find((login) => login.toLowerCase() === owner);
    if (matched) return { login: matched, source: "owner" };
  }

  return { login: defaultLogin ?? availableLogins[0], source: "default" };
}

/** Signed-in GitHub accounts other than `tried`, preserving discovery order (active first). */
export function otherAccounts(tried: string | undefined, availableLogins: readonly string[]): string[] {
  const skip = tried?.trim().toLowerCase();
  return availableLogins.filter((login) => !skip || login.toLowerCase() !== skip);
}

/** Maps a push or GitHub API failure to an account-switch prompt reason when switching accounts can help. */
export function promptReasonFromFailure(error: unknown): GitHubAccountPrompt["reason"] | undefined {
  if (error instanceof PushRefused) {
    if (error.reason === "no_permission") return "no_permission";
    if (error.reason === "auth") return "auth";
    if (error.reason === "sso") return "sso";
    return undefined;
  }
  if (error instanceof GitHubFailure) {
    if (error.type === "not_found") return "not_found";
    if (error.type === "forbidden") return "no_permission";
    if (error.type === "auth") return "auth";
    if (error.type === "sso") return "sso";
  }
  return undefined;
}

/** Whether git's complaint means the account can't see or sign in to a repository on github.com: another one may. */
export function deniedByGitHub(error: unknown): boolean {
  const text = (error as { stderr?: unknown } | undefined)?.stderr;
  const said = typeof text === "string" && text ? text : error instanceof Error ? error.message : "";
  return /repository (?:'[^']*' )?not found|authentication failed|could not read (?:username|password)|returned error: 40[13]|permission to .* denied|single sign-on|\bSAML\b/i.test(said);
}

/**
 * Runs a git command as each account in turn until one isn't denied. When all are, the first one's error counts: it's
 * the account the repository was thought to be read as.
 */
export async function asFirstAllowed<T>(accounts: readonly (string | undefined)[], run: (account: string | undefined) => Promise<T>): Promise<T> {
  let first: unknown;
  for (const [i, account] of (accounts.length ? accounts : [undefined]).entries()) {
    try {
      return await run(account);
    } catch (error) {
      if (i === 0) first = error;
      if (!deniedByGitHub(error)) throw i === 0 ? error : first;
    }
  }
  throw first;
}
