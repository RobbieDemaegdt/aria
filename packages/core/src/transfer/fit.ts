/**
 * What of a file can be here (docs/settings-transfer-plan.md): an entry whose project, folder or model this computer doesn't have, or
 * that Customize would refuse, is left out with the reason, so one bad entry doesn't cost the others. An entry that's here already, as
 * it is, always fits: what this computer has isn't checked again.
 */
import { existsSync } from "node:fs";
import {
  AiRulesSchema,
  GitHubRulesSchema,
  LimitSettingsSchema,
  MailRulesSchema,
  type SettingsGroup,
  type SettingsKind,
  type SettingsOrigin,
  type SettingsRemark,
} from "@aria/protocol";
import path from "node:path";
import { normalizeNtfyServerUrl } from "../attention/phone.ts";
import { conductorSettingsFrom, patchedTimekeeperSettings } from "../conductor/model-settings.ts";
import { DISGUISE_CHARS } from "../integrations/actions.ts";
import { ariaSignInAppProblem } from "../integrations/aria-sign-in.ts";
import { ENTER_AGAIN, splitServerSecrets } from "../integrations/config.ts";
import { memoryProblem } from "../memory/memories.ts";
import { checkRule } from "../policy/breadth.ts";
import { reachesSecrets } from "../policy/sandbox.ts";
import { PROMPT_SPECS, templateProblem } from "../prompts/templates.ts";
import type { SessionKind } from "../runtime/routing.ts";
import { MIN_CUSTOM_CRON_INTERVAL_MINUTES, validateCronExpression } from "../scheduler/scheduler.ts";
import { DEFAULT_TIMEKEEPER_SETTINGS } from "../timekeeper/session.ts";
import { parseTrackerConfig } from "../trackers/config/load.ts";
import { samePath } from "../util/paths.ts";
import { normalizeVoiceCloudEndpoint } from "../voice/voice.ts";
import { DESKTOP_FIELDS, homeOf, ONE_SYSTEM, type Here } from "./collect.ts";
import type { TransferDeps } from "./deps.ts";
import type { Groups } from "./format.ts";
import { BUILTIN_NAMES, folder, lists } from "./keys.ts";
import { alike, byKey } from "./merge-lists.ts";
import { hasProgram, isNetwork, placeIn, type Projects } from "./places.ts";
import { serverWith, type Keys } from "./secrets.ts";

export interface Fitted {
  groups: Partial<Groups>;
  leftOut: SettingsRemark[];
  /** It comes along, but needs something from you. */
  todo: SettingsRemark[];
}

const NOT_HERE = "that project isn't here";
const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Why something throws, or undefined when it doesn't. */
function refusal(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return why(error);
  }
}

/**
 * Why a folder or file a settings file names can't be used here. `given`: tasks get to read it, or it holds projects. One of another
 * computer isn't even looked at: on Windows a look is enough to sign in there.
 */
export function placeProblem(place: string, given: boolean, deps: Pick<TransferDeps, "home" | "dataDir">): string | undefined {
  const home = homeOf(deps);
  if (isNetwork(place)) return "it's on another computer: add it here yourself";
  const target = placeIn(place, home);
  if (target === undefined) return "it's a folder of another system";
  if (given && reachesSecrets(target, [deps.dataDir], home)) return "it holds passwords or keys, or ARIA's own data";
  return existsSync(target) ? undefined : "it isn't on this computer";
}

/** `projects`: the ones here, and the ones that will be once the file's project folders are added. `keys`: the file's, once they're open. */
export function fit(file: Partial<Groups>, origin: SettingsOrigin, here: Here, projects: Projects, deps: TransferDeps, keys?: Keys): Fitted {
  const leftOut: SettingsRemark[] = [];
  const todo: SettingsRemark[] = [];
  const mine = here.groups;
  const home = homeOf(deps);
  const places = folder(home);

  /** The entries without a problem, or here already. `once`: ARIA keeps one of a name, so the first in the file counts. */
  const sift = <T>(
    group: SettingsGroup,
    what: SettingsKind,
    list: readonly T[],
    own: readonly T[],
    { key, name }: { key: (entry: T) => string; name: (entry: T) => string },
    problem: (entry: T) => string | undefined,
    once = false,
  ): T[] => {
    const known = byKey(own, key);
    const had = new Set<string>();
    return list.filter((entry) => {
      const twice = once && had.has(key(entry));
      had.add(key(entry));
      const before = known.get(key(entry));
      if (!twice && before !== undefined && alike(before, entry)) return true;
      const reason = twice ? "it's in the file twice" : problem(entry);
      if (reason !== undefined) leftOut.push({ group, what, name: name(entry), why: reason });
      return reason === undefined;
    });
  };
  const without = (group: SettingsGroup, what: SettingsKind, name: string, reason: string) => void leftOut.push({ group, what, name, why: reason });

  const folderProblem = (place: string, given: boolean) => placeProblem(place, given, deps);

  const general = file.general && fitGeneral(file.general);
  const models = file.models && fitModels(file.models);
  const permissions = file.permissions && fitPermissions(file.permissions);
  const proactive = file.proactive && fitProactive(file.proactive);
  const integrations = file.integrations && fitIntegrations(file.integrations);
  const prompts = file.prompts && fitPrompts(file.prompts);
  const notes = file.notes && {
    notes: sift("notes", "note", file.notes.notes, mine.notes.notes, lists.note, (note) =>
      note.project !== undefined && !projects.find(note.project, { hidden: true }) ? `the project ${note.project} isn't here` : memoryProblem(note.text),
    ),
  };
  const time = file.time && fitTime(file.time);
  return {
    groups: {
      ...(general ? { general } : {}),
      ...(models ? { models } : {}),
      ...(permissions ? { permissions } : {}),
      ...(proactive ? { proactive } : {}),
      ...(integrations ? { integrations } : {}),
      ...(prompts ? { prompts } : {}),
      ...(notes ? { notes } : {}),
      ...(time ? { time } : {}),
    },
    leftOut,
    todo,
  };

  /** Both computers have this system. */
  function bothOn(system: string): boolean {
    return origin.platform === system && (deps.platform ?? process.platform) === system;
  }

  function fitGeneral(given: Groups["general"]): Groups["general"] {
    const own = (mine.general.attention ?? {}) as Record<string, unknown>;
    const next = { ...given.attention } as NonNullable<Groups["general"]["attention"]> & Record<string, unknown>;
    // A desktop's settings mean nothing on a server, and a server has none to give: then this computer's stay.
    const server = deps.host === "service" || origin.host === "service";
    for (const field of DESKTOP_FIELDS) {
      if (!server && (field !== "closeWithoutTray" || bothOn(ONE_SYSTEM[field]))) continue;
      delete next[field];
      if (own[field] !== undefined) next[field] = own[field] as never;
    }
    for (const field of ["whisperExecutablePath", "whisperModelPath"] as const) {
      if (!next[field] || alike(next[field], own[field])) continue;
      const problem = folderProblem(next[field], false);
      if (problem === undefined) continue;
      without("general", "setting", `attention.${field}`, problem);
      delete next[field];
    }
    const addresses = { voiceCloudEndpoint: normalizeVoiceCloudEndpoint, ntfyServerUrl: normalizeNtfyServerUrl } as const;
    for (const field of ["voiceCloudEndpoint", "ntfyServerUrl"] as const) {
      if (!next[field]) continue;
      const problem = refusal(() => (next[field] = addresses[field](next[field])));
      if (problem === undefined) continue;
      without("general", "setting", `attention.${field}`, problem);
      delete next[field];
    }
    return { ...given, ...(Object.keys(next).length > 0 ? { attention: next } : {}) };
  }

  /** The model as it's called on the runtime this runs on here, with an effort it takes; undefined when it isn't available. */
  function modelHere<T extends { model?: string | undefined; reasoningEffort?: string | undefined }>(kind: SessionKind, wanted: T): T | undefined {
    const available = deps.modelsFor(kind);
    // Copilot isn't signed in yet: it's checked once it is, as every saved model.
    if (!wanted.model || available.length === 0) return wanted;
    const model = available.find((m) => m.id === wanted.model && m.enabled)?.id ?? deps.modelHere(kind, wanted.model);
    if (!model) return undefined;
    const { model: _model, reasoningEffort: _effort, ...rest } = wanted;
    return { ...rest, ...conductorSettingsFrom({ model, ...(wanted.reasoningEffort ? { reasoningEffort: wanted.reasoningEffort } : {}) }, available, undefined) } as unknown as T;
  }

  function fitModels(given: Groups["models"]): Groups["models"] {
    const next = { ...given, profiles: sift("models", "profile", given.profiles, mine.models.profiles, lists.profile, () => undefined, true) };
    const unavailable = (what: string, model: string | undefined) => without("models", "setting", what, `the model ${model} isn't available here`);
    if (given.chat && !alike(given.chat, mine.models.chat)) {
      const chat = modelHere("conductor", given.chat);
      if (!chat) {
        unavailable("chat.model", given.chat.model);
        delete next.chat;
      } else next.chat = chat;
    }
    for (const [slot, kind] of [["timekeeper", "timekeeper"], ["utility", "utility"]] as const) {
      const wanted = given[slot];
      if (!wanted || alike(wanted, mine.models[slot])) continue;
      const fitted = modelHere(kind, wanted);
      if (fitted) (next as Record<string, unknown>)[slot] = fitted;
      else {
        unavailable(`${slot}.model`, wanted.model);
        const { model: _model, reasoningEffort: _effort, ...rest } = wanted;
        (next as Record<string, unknown>)[slot] = rest;
      }
    }
    if (next.timekeeper) {
      const { model: _model, reasoningEffort: _effort, ...hours } = next.timekeeper;
      const problem = refusal(() => patchedTimekeeperSettings({ ...DEFAULT_TIMEKEEPER_SETTINGS }, hours, []));
      if (problem !== undefined) {
        without("models", "setting", "timekeeper", problem);
        delete next.timekeeper;
      }
    }
    const available = deps.modelsFor("worker");
    for (const profile of next.profiles) {
      // It comes along all the same: a stored profile isn't changed for you, and ARIA says which ones can't start (D91).
      if (available.length > 0 && !available.some((m) => m.id === profile.model && m.enabled)) {
        todo.push({ group: "models", what: "profile", name: profile.name, why: `its model ${profile.model} isn't available here: pick another one` });
      }
    }
    if (deps.engine.appEdition() !== "preview") delete next.own;
    return next;
  }

  function fitPermissions(given: Groups["permissions"]): Groups["permissions"] {
    const own = mine.permissions;
    const service = deps.host === "service";
    const outside = "tasks run on a server only in the sandbox";
    if (service && given.sandbox.enabled === false) without("permissions", "setting", "sandbox.enabled", outside);
    const logins = deps.githubLogins().map((login) => login.toLowerCase());
    const folders = (list: readonly string[], here: readonly string[], what: SettingsKind, problem: (place: string) => string | undefined) => sift("permissions", what, list, here, places, problem);
    return {
      rules: given.rules && sift("permissions", "commandRule", given.rules, own.rules ?? [], lists.commandRule, (rule) => (DISGUISE_CHARS.test(rule.match) ? "it has a character in it that you can't see" : checkRule(rule).problems[0]), true),
      sandbox: service ? {} : given.sandbox,
      hosts: given.hosts,
      folders: folders(given.folders, own.folders, "sandboxFolder", (place) => folderProblem(place, true)),
      rollout: given.rollout,
      projectFolders:
        given.projectFolders &&
        folders(given.projectFolders, own.projectFolders ?? [], "projectFolder", (place) =>
          deps.excludePaths.some((x) => samePath(x, placeIn(place, home) ?? "")) ? "that's ARIA's own repository" : folderProblem(place, true),
        ),
      projects: sift("permissions", "project", given.projects, own.projects, lists.project, (p) => (projects.find(p.project) ? undefined : NOT_HERE), true).map((wanted) => {
        const before = own.projects.find((p) => lists.project.key(p) === lists.project.key(wanted));
        if (alike(before, wanted)) return wanted;
        const { githubAccount, profile, ...rest } = wanted;
        const signedIn = !githubAccount || logins.length === 0 || logins.includes(githubAccount.toLowerCase());
        if (!signedIn) without("permissions", "project", wanted.project, `sign in to GitHub CLI as ${githubAccount} first`);
        const allowed = !(service && profile === "off");
        if (!allowed) without("permissions", "project", wanted.project, outside);
        return {
          ...rest,
          folders: folders(wanted.folders, before?.folders ?? [], "sandboxFolder", (place) => folderProblem(place, true)),
          ...(profile && allowed ? { profile } : {}),
          ...(githubAccount && signedIn ? { githubAccount } : {}),
        };
      }),
    };
  }

  function fitProactive(given: Groups["proactive"]): Groups["proactive"] {
    const own = mine.proactive;
    const first = (result: { success: boolean; error?: { issues: Array<{ message: string }> } | undefined }) => (result.success ? undefined : (result.error?.issues[0]?.message ?? "ARIA can't use it"));
    const mail = (rule: object) => first(MailRulesSchema.safeParse([{ ...rule, id: "new" }]));
    const github = (rule: object) => first(GitHubRulesSchema.safeParse([{ ...rule, id: "new" }]));
    const ai = (rule: object) => first(AiRulesSchema.safeParse([{ ...rule, id: "new" }]));
    const limits = { ...given.limits };
    if (!alike(limits, own.limits)) {
      const problem = first(LimitSettingsSchema.safeParse(limits));
      if (problem !== undefined) {
        without("proactive", "setting", "limits.hours", problem);
        delete limits.hours;
      }
    }
    const outlook = { ...given.outlook };
    if (!bothOn(ONE_SYSTEM.outlookOpenIn)) {
      delete outlook.outlookOpenIn;
      if (own.outlook.outlookOpenIn !== undefined) outlook.outlookOpenIn = own.outlook.outlookOpenIn;
    }
    return {
      ...given,
      outlook,
      mailRules: sift("proactive", "mailRule", given.mailRules, own.mailRules, lists.mailRule, mail),
      mailAiRules: sift("proactive", "mailAiRule", given.mailAiRules, own.mailAiRules, lists.aiRule, ai),
      githubRules: given.githubRules && sift("proactive", "githubRule", given.githubRules, own.githubRules ?? [], lists.githubRule, github),
      githubAiRules: sift("proactive", "githubAiRule", given.githubAiRules, own.githubAiRules, lists.aiRule, ai),
      planProjects: sift("proactive", "planProject", given.planProjects, own.planProjects, lists.planProject, (p) => (p.project === null || projects.find(p.project) ? undefined : `the project ${p.project} isn't here`), true),
      limits,
    };
  }

  function fitIntegrations(given: Groups["integrations"]): Groups["integrations"] {
    const own = mine.integrations;
    const folders = (list: readonly string[], here: readonly string[], what: SettingsKind) => sift("integrations", what, list, here, places, (place) => folderProblem(place, false));
    const keysFor = (server: { name: string }) => keys?.servers.find((s) => s.name === server.name);
    const servers = sift("integrations", "server", given.servers, own.servers, lists.server, (server) => {
      if (server.transport !== "stdio" && !server.url && !keysFor(server)?.url) return "its address holds a key: add it here yourself";
      return refusal(() => splitServerSecrets(serverWith(server, keysFor(server), home)));
    }, true).map((server) => {
      if (own.servers.some((s) => alike(s, server))) return server;
      const note = (reason: string) => todo.push({ group: "integrations", what: "server", name: server.name, why: reason });
      const command = server.command === undefined ? undefined : (placeIn(server.command, home) ?? server.command);
      if (command !== undefined && !hasProgram(command)) note(`it starts ${command}, which isn't on this computer`);
      if (server.cwd !== undefined && folderProblem(server.cwd, false) !== undefined) note(`its folder ${server.cwd} isn't on this computer`);
      // With the same arguments here, the key is here too, unless it's still the stand-in of an earlier import.
      const before = own.servers.find((s) => s.name === server.name);
      const entered = !deps.integrations.mcpConfigStore?.getServer(server.name)?.args?.includes(ENTER_AGAIN);
      if (!server.args?.includes(ENTER_AGAIN) || keysFor(server)?.args || (entered && alike(before?.args, server.args))) return server;
      // Started with a stand-in for its key, it could only fail, or do something else.
      note("one of its arguments is a key: it's off until you enter it again");
      return { ...server, enabled: false };
    });
    const configs = sift("integrations", "trackerConfig", given.trackerConfigs, own.trackerConfigs, lists.trackerConfig, (config) => {
      const parsed = parseTrackerConfig(config.text, config.id);
      return parsed.ok ? undefined : parsed.errors[0];
    }, true);
    const next = {
      ...given,
      servers,
      toolRules: sift("integrations", "toolRule", given.toolRules, own.toolRules, lists.toolRule, () => undefined, true),
      pluginFolders: folders(given.pluginFolders, own.pluginFolders, "pluginFolder"),
      skillFolders: folders(given.skillFolders, own.skillFolders, "skillFolder"),
      agentFolders: folders(given.agentFolders, own.agentFolders, "agentFolder"),
      trackerConfigs: configs,
      signInApps: sift("integrations", "signInApp", given.signInApps, own.signInApps, lists.signInApp, (app) => {
        const known = [...servers, ...own.servers].find((s) => s.name === app.server);
        return !known || known.transport === "stdio" ? "that server isn't here" : ariaSignInAppProblem(app);
      }, true),
    };
    const chosen = given.tracker?.config;
    if (chosen && ![...configs, ...own.trackerConfigs].some((config) => config.id === chosen)) {
      without("integrations", "setting", "tracker", `its config ${chosen}.json isn't here`);
      delete next.tracker;
    }
    return next;
  }

  function fitPrompts(given: Groups["prompts"]): Groups["prompts"] {
    // Of a profile that comes with the file, or is here. Whether it's there for real is seen when it's applied.
    const profiles = new Set([...mine.models.profiles, ...(file.models?.profiles ?? [])].map(lists.profile.key));
    return {
      texts: sift("prompts", "prompt", given.texts, mine.prompts.texts, lists.prompt, (entry) =>
        "prompt" in entry ? templateProblem(entry.text, PROMPT_SPECS[entry.prompt]) : profiles.has(entry.profile.trim().toLowerCase()) ? undefined : "that profile isn't here",
        true,
      ),
    };
  }

  function fitTime(given: Groups["time"]): Groups["time"] {
    const own = mine.time;
    const cron = (expression: string, least?: number) => refusal(() => validateCronExpression(expression, least ? { minIntervalMinutes: least } : {}));
    return {
      rules: sift("time", "timeRule", given.rules, own.rules, lists.timeRule, (rule) => {
        if (rule.project !== undefined && !projects.find(rule.project, { hidden: true })) return `the project ${rule.project} isn't here`;
        if (rule.task === "" && rule.minutes === undefined) return "it names no task and no minutes";
        return rule.task !== "" && rule.tracker === undefined ? "it doesn't say which tracker its task is of" : undefined;
      }),
      routines: sift("time", "routine", given.routines, own.routines, lists.routine, (routine) => cron(routine.cron, MIN_CUSTOM_CRON_INTERVAL_MINUTES)),
      builtin: given.builtin.filter((routine) => {
        const name = BUILTIN_NAMES[routine.id];
        if (name === undefined) return false;
        if (own.builtin.some((r) => alike(r, routine))) return true;
        const problem = cron(routine.cron, MIN_CUSTOM_CRON_INTERVAL_MINUTES);
        if (problem !== undefined) without("time", "routine", name, problem);
        return problem === undefined;
      }),
    };
  }
}

/** A server's own folders and files, on this computer. */
export function serverIn(server: Groups["integrations"]["servers"][number], home: string): Groups["integrations"]["servers"][number] {
  const place = (text: string) => (text === "~" || text.startsWith("~/") ? (placeIn(text, home) ?? text) : text);
  return {
    ...server,
    ...(server.command !== undefined ? { command: place(server.command) } : {}),
    ...(server.args ? { args: server.args.map(place) } : {}),
    ...(server.cwd !== undefined ? { cwd: placeIn(server.cwd, home) ?? path.normalize(server.cwd) } : {}),
  };
}
