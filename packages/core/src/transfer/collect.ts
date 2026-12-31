/** This ARIA's settings in the form of a file (format.ts): what an export writes, and what an import is compared with. */
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AttentionSettings, ProactiveSettings, SettingsGroup, SettingsKeyRef, SettingsMissing } from "@aria/protocol";
import { z } from "zod";
import { ENTER_AGAIN, type McpServerSecrets, type StoredMcpServerConfig } from "../integrations/config.ts";
import { isSeen } from "../integrations/rules.ts";
import { DEFAULT_ALLOWED_HOSTS } from "../policy/defaults.ts";
import { readProactiveSettings, starterInboxRules } from "../proactive/settings.ts";
import { listTrackerConfigs, trackersDir } from "../trackers/config/load.ts";
import { readConfigLinks } from "../trackers/link.ts";
import { redactText, SECRET_FLAG } from "../util/redact.ts";
import { ATTENTION } from "./coverage.ts";
import type { TransferDeps } from "./deps.ts";
import { GroupSchemas, type Groups } from "./format.ts";
import { alike, ID, withId, type Known } from "./merge-lists.ts";
import { placeOut, Projects } from "./places.ts";
import { soundKeys, type Keys, type ServerKeys } from "./secrets.ts";

export interface Here {
  /** Every group, each entry with the id it has here. */
  groups: Groups;
  projects: Projects;
  missing: SettingsMissing;
  /** Your keys, as far as they can be read now. They leave this computer only sealed. */
  keys: Keys;
}

export const homeOf = (deps: Pick<TransferDeps, "home">): string => deps.home ?? os.homedir();

/** The settings about a desktop: a server has none, so they neither leave one nor arrive there. */
export const DESKTOP_FIELDS = ["startAtLogin", "startMinimized", "quickPromptHotkey", "closeWithoutTray"] as const;

/** The settings that only one system has: another one neither gives them nor takes them. */
export const ONE_SYSTEM = { closeWithoutTray: "linux", outlookOpenIn: "win32" } as const;

/** The entries as the file has them. One that a file couldn't hold (it's from before a limit) is left out, never the export. */
function entries<Schema extends z.ZodType>(schema: Schema, list: readonly unknown[]): z.output<Schema>[] {
  return list.flatMap((entry) => {
    const parsed = schema.safeParse(entry);
    if (!parsed.success) return [];
    const id = typeof entry === "object" && entry !== null ? (entry as Known<object>)[ID] : undefined;
    return [id === undefined ? parsed.data : (withId(parsed.data as object, id) as z.output<Schema>)];
  });
}

/** Single settings, the same way: one that doesn't fit is left out. */
function singles<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>, value: object): z.output<z.ZodObject<Shape>> {
  const kept = Object.entries(schema.shape).flatMap(([key, field]) => {
    const parsed = (field as z.ZodType).safeParse((value as Record<string, unknown>)[key]);
    return parsed.success && parsed.data !== undefined ? [[key, parsed.data]] : [];
  });
  return Object.fromEntries(kept) as z.output<z.ZodObject<Shape>>;
}

const attentionOf = (settings: AttentionSettings, group: SettingsGroup): Partial<AttentionSettings> =>
  Object.fromEntries(Object.entries(settings).filter(([field]) => (ATTENTION as Record<string, unknown>)[field] === group));

export function collect(deps: TransferDeps): Here {
  const db = deps.db();
  const home = homeOf(deps);
  const out = (folder: string) => placeOut(folder, home);
  const projects = new Projects(db.listRepos());
  const attention = db.getSetting<unknown>("attention.settings") ? deps.engine.attentionSettings() : undefined;
  const proactive = readProactiveSettings(db);
  const servers = deps.integrations.mcpConfigStore?.getState().servers ?? [];
  const secretsOf = (server: string) => {
    try {
      return deps.integrations.mcpConfigStore?.getServerSecrets(server);
    } catch {
      // No keychain now: what's sealed can't be named.
      return undefined;
    }
  };
  const parts = servers.map((server) => serverOut(server, secretsOf(server.name), out));

  const groups: Groups = {
    general: general(deps, attention, out),
    models: models(deps, attention),
    permissions: permissions(deps, projects, out),
    proactive: proactivePart(deps, proactive, attention, projects),
    integrations: integrationsPart(deps, parts.map((p) => p.entry), out),
    prompts: prompts(deps),
    notes: notes(deps, projects),
    time: time(deps, projects),
  };
  return { groups, projects, missing: missing(deps, parts.flatMap((p) => p.needs)), keys: soundKeys({ ...ownKeys(deps), servers: parts.flatMap((p) => (p.keys ? [p.keys] : [])) }) };
}

/** The keys that aren't a server's. One that can't be read is left out: `missing` still names it. */
function ownKeys(deps: TransferDeps): Omit<Keys, "servers"> {
  const read = <T>(from: () => T | undefined): T | undefined => {
    try {
      return from() || undefined;
    } catch {
      return undefined;
    }
  };
  const { voice, phone, telegram, anthropic, openai } = deps.keyStores;
  const push = read(() => phone?.getSecrets()) ?? {};
  return definedOnly({
    voice: read(() => voice?.getKey()),
    ntfyTopic: read(() => deps.engine.attentionSettings().ntfyTopic),
    ntfyToken: push.ntfyToken || undefined,
    pushover: push.pushoverAppToken && push.pushoverUserKey ? { app: push.pushoverAppToken, user: push.pushoverUserKey } : undefined,
    telegram: read(() => telegram?.getBotToken()),
    anthropic: read(() => anthropic?.getKey()),
    openai: read(() => openai?.getKey()),
  });
}

const definedOnly = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

function general(deps: TransferDeps, attention: AttentionSettings | undefined, out: (folder: string) => string): Groups["general"] {
  const schema = GroupSchemas.general.shape;
  const platform = deps.platform ?? process.platform;
  let own: Groups["general"]["attention"];
  if (attention) {
    const mine = attentionOf(attention, "general");
    for (const field of ["whisperExecutablePath", "whisperModelPath"] as const) if (mine[field]) mine[field] = out(mine[field]);
    if (deps.host === "service") for (const field of DESKTOP_FIELDS) delete mine[field];
    if (platform !== ONE_SYSTEM.closeWithoutTray) delete mine.closeWithoutTray;
    own = singles(schema.attention.unwrap(), mine);
  }
  const retention = deps.db().getSetting<object>("transcripts.retention");
  return { ...(own ? { attention: own } : {}), ...(retention ? { transcripts: singles(schema.transcripts.unwrap(), retention) } : {}) };
}

function models(deps: TransferDeps, attention: AttentionSettings | undefined): Groups["models"] {
  const db = deps.db();
  const schema = GroupSchemas.models.shape;
  const stored = (key: string) => db.getSetting<object>(key) ?? undefined;
  const chat = schema.chat.safeParse(stored("conductor.settings"));
  const timekeeper = stored("timekeeper.settings");
  const utility = stored("utility.settings");
  const budget = stored("budget.settings");
  const profiles = deps.profiles().list();
  const ciFix = deps.profiles().ciFixId();
  const policy = db.getSetting<unknown>("profiles.policy");
  const preview = deps.engine.appEdition() === "preview";
  return {
    ...(chat.success && chat.data ? { chat: chat.data } : {}),
    ...(timekeeper ? { timekeeper: singles(schema.timekeeper.unwrap(), timekeeper) } : {}),
    ...(utility ? { utility: singles(schema.utility.unwrap(), utility) } : {}),
    ...(budget ? { budget: singles(schema.budget.unwrap(), budget) } : {}),
    profiles: entries(schema.profiles.element, profiles.map(({ id, isDefault: _isDefault, instructions: _instructions, ...profile }) => withId(profile, id))),
    choices: {
      ...(profiles.length > 0
        ? { default: profiles.find((p) => p.isDefault)?.name ?? profiles[0]!.name, ciFix: profiles.find((p) => p.id === ciFix)?.name ?? null }
        : {}),
      ...singles(schema.choices.pick({ policy: true }), { policy }),
    },
    ...(preview
      ? {
          own: singles(schema.own.unwrap(), {
            kinds: attention?.nativeRuntimeKinds,
            creditsPerUsd: db.getSetting<unknown>("native.creditsPerUsd"),
            ollama: db.getSetting<unknown>("native.ollama"),
          }),
        }
      : {}),
  };
}

function permissions(deps: TransferDeps, projects: Projects, out: (folder: string) => string): Groups["permissions"] {
  const db = deps.db();
  const schema = GroupSchemas.permissions.shape;
  const sandbox = deps.policy.sandbox();
  const roots = db.getSetting<unknown>("projects.roots");
  return {
    rules: deps.policy.usesDefaults() ? null : entries(schema.rules.unwrap().element, deps.policy.rules().map(({ id, ...rule }) => withId(rule, id))),
    // On a server it's the sandbox or nothing (D121): there's no switch to take along.
    sandbox: db.getSetting<unknown>("sandbox.settings") && deps.host !== "service" ? { enabled: sandbox.enabled } : {},
    hosts: alike([...sandbox.allowedHosts].sort(), [...DEFAULT_ALLOWED_HOSTS].sort()) ? null : [...sandbox.allowedHosts],
    folders: sandbox.allowedPaths.map(out),
    rollout: db.getSetting<unknown>("sandbox.rollout") ? deps.policy.rollout() : {},
    projectFolders: Array.isArray(roots) ? roots.filter((root): root is string => typeof root === "string" && root.trim() !== "").map(out) : null,
    projects: entries(
      schema.projects.element,
      db.listRepos().flatMap((repo) => {
        const own = deps.policy.projectSandbox(repo.id);
        if (repo.hidden || (!own && !repo.githubAccount)) return [];
        const setting = {
          project: projects.refOf(repo.id),
          ...(own?.profile ? { profile: own.profile } : {}),
          hosts: own?.allowedHosts ?? [],
          folders: (own?.allowedPaths ?? []).map(out),
          ...(repo.githubAccount ? { githubAccount: repo.githubAccount } : {}),
        };
        return [withId(setting, repo.id)];
      }),
    ),
  };
}

type RuleIn = ProactiveSettings["mail"]["rules"][number];
/** Without `live`: a rule that marks notifications as read starts in preview again on another computer (D100). */
const ruleOut = ({ id, live: _live, ...rule }: RuleIn) => withId(rule, id);
const aiRuleOut = ({ id, ...rule }: ProactiveSettings["mail"]["aiRules"][number]) => withId(rule, id);

function proactivePart(deps: TransferDeps, settings: ProactiveSettings, attention: AttentionSettings | undefined, projects: Projects): Groups["proactive"] {
  const schema = GroupSchemas.proactive.shape;
  const inbox = deps.db().getSetting<unknown>("github.inbox");
  const { mail, github, plans, limits } = settings;
  const planProfile = plans.profileId ? deps.profiles().get(plans.profileId)?.name : undefined;
  const githubRules = github.rules.map(ruleOut);
  const outlook = attention ? attentionOf(attention, "proactive") : {};
  if ((deps.platform ?? process.platform) !== ONE_SYSTEM.outlookOpenIn) delete outlook.outlookOpenIn;
  return {
    main: { enabled: settings.enabled, ...(inbox === "on" || inbox === "off" ? { inbox: inbox === "on" } : {}) },
    outlook: singles(schema.outlook, outlook),
    mail: singles(schema.mail, mail),
    addresses: entries(schema.addresses.element, mail.addresses),
    mailRules: entries(schema.mailRules.element, mail.rules.map(ruleOut)),
    mailAiRules: entries(schema.mailAiRules.element, mail.aiRules.map(aiRuleOut)),
    github: { sort: github.sort },
    githubRules: alike(githubRules, starterInboxRules().map(ruleOut)) ? null : entries(schema.githubRules.unwrap().element, githubRules),
    githubAiRules: entries(schema.githubAiRules.element, github.aiRules.map(aiRuleOut)),
    plans: singles(schema.plans, { ...plans, ...(planProfile ? { profile: planProfile } : {}) }),
    planProjects: entries(
      schema.planProjects.element,
      plans.projects.map(({ trackerProject, repoId }) => ({ trackerProject, project: repoId === 0 ? null : projects.refOf(repoId) })),
    ),
    limits: singles(schema.limits, { creditsPerDay: limits.creditsPerDay, hours: limits.hours ?? null }),
  };
}

/** Whether this value holds a key, by its look: then it isn't written in a file. */
const looksSecret = (value: string): boolean => redactText(value) !== value;

/** A server as a file has it, without its keys; the names of the ones it has; and the keys themselves, for the sealed part. */
export function serverOut(server: StoredMcpServerConfig, secrets: McpServerSecrets | undefined, out: (folder: string) => string): { entry: Known<object>; needs: SettingsKeyRef[]; keys?: ServerKeys } {
  const withheld: Required<Pick<ServerKeys, "env" | "headers" | "args">> = { env: { ...secrets?.env }, headers: { ...secrets?.headers }, args: {} };
  const needs = new Set<string>([...(server.secretEnvKeys ?? []), ...(server.secretHeaderKeys ?? []), ...Object.keys(secrets?.env ?? {}), ...Object.keys(secrets?.headers ?? {})]);
  const plain = (values: Record<string, string> | undefined, kept: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(values ?? {}).filter(([key, value]) => {
        const secret = looksSecret(value);
        if (secret) {
          needs.add(key);
          kept[key] ??= value;
        }
        return !secret;
      }),
    );
  const args = (server.args ?? []).map((arg, i, all) => {
    const secret = looksSecret(arg) || (i > 0 && SECRET_FLAG.test(all[i - 1]!) && !arg.startsWith("-"));
    // The stand-in of an earlier import is no key: it's still to be entered here.
    if (secret && arg !== ENTER_AGAIN) {
      needs.add("arguments");
      withheld.args[String(i)] = arg;
    }
    return secret ? ENTER_AGAIN : out(arg);
  });
  const env = plain(server.env, withheld.env);
  const headers = plain(server.headers, withheld.headers);
  const address = server.url !== undefined && !looksSecret(server.url) ? server.url : undefined;
  if (secrets?.fullUrl || (server.url !== undefined && address === undefined)) needs.add("address");
  if (secrets?.bearerToken) needs.add("token");
  const entry = {
    name: server.name,
    ...(server.displayName ? { displayName: server.displayName } : {}),
    transport: server.transport,
    enabled: server.enabled,
    ...(server.tools ? { tools: server.tools } : {}),
    ...(server.timeout !== undefined ? { timeout: server.timeout } : {}),
    ...(server.command ? { command: out(server.command) } : {}),
    ...(args.length > 0 ? { args } : {}),
    ...(server.cwd ? { cwd: out(server.cwd) } : {}),
    ...(Object.keys(env).length > 0 ? { env } : {}),
    ...(address !== undefined ? { url: address } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...(server.oauthClientId ? { oauthClientId: server.oauthClientId } : {}),
    ...(server.oauthScopes ? { oauthScopes: server.oauthScopes } : {}),
    ...(server.oauthPublicClient !== undefined ? { oauthPublicClient: server.oauthPublicClient } : {}),
  };
  const url = secrets?.fullUrl ?? (address === undefined ? server.url : undefined);
  const some = <T extends object>(values: T) => (Object.keys(values).length > 0 ? values : undefined);
  const keys = definedOnly({ token: secrets?.bearerToken || undefined, url, args: some(withheld.args), env: some(withheld.env), headers: some(withheld.headers) });
  return {
    entry: withId(entry, server.name),
    needs: [...needs].map((name) => ({ of: "server" as const, server: server.name, name })),
    ...(Object.keys(keys).length > 0 ? { keys: { name: server.name, ...keys } } : {}),
  };
}

function integrationsPart(deps: TransferDeps, servers: Known<object>[], out: (folder: string) => string): Groups["integrations"] {
  const db = deps.db();
  const schema = GroupSchemas.integrations.shape;
  const state = deps.integrations.mcpConfigStore?.getState();
  const links = readConfigLinks(db);
  const configs = listTrackerConfigs(deps.dataDir).flatMap((listed) => {
    if (!listed.ok) return [];
    const link = links[listed.file];
    try {
      const text = readFileSync(path.join(trackersDir(deps.dataDir), listed.file), "utf8");
      return [withId({ id: listed.id, text, ...(link && !looksSecret(link.url) ? { link } : {}) }, listed.id)];
    } catch {
      return [];
    }
  });
  const tracker = deps.tracker();
  const names = [...new Set([...(state?.servers ?? []).map((s) => s.name), ...deps.integrations.catalog.servers.map((s) => s.name)])];
  return {
    main: state && db.getSetting<unknown>("integrations.mcpConfig") ? { keepInSync: state.keepInSync } : {},
    servers: entries(schema.servers.element, servers),
    toolRules: entries(schema.toolRules.element, deps.integrations.toolRules),
    pluginFolders: (state?.pluginDirectories ?? []).map(out),
    skillFolders: (state?.skillDirectories ?? []).map(out),
    agentFolders: (state?.agentDirectories ?? []).map(out),
    skillsOff: entries(schema.skillsOff.element, state?.disabledSkills ?? []),
    trackerConfigs: entries(schema.trackerConfigs.element, configs),
    ...(tracker ? { tracker } : {}),
    signInApps: entries(
      schema.signInApps.element,
      names.flatMap((server) => {
        const app = deps.integrations.ariaSignIns.app(server);
        return app ? [withId({ server, ...app }, server)] : [];
      }),
    ),
  };
}

function prompts(deps: TransferDeps): Groups["prompts"] {
  const profiles = new Map(deps.profiles().list().map((p) => [`profile:${p.id}`, p.name]));
  const changed = deps.prompts.list().filter((prompt) => prompt.text !== prompt.defaultText);
  return {
    texts: entries(
      GroupSchemas.prompts.shape.texts.element,
      changed.map(({ name, text }) => withId(profiles.has(name) ? { profile: profiles.get(name), text } : { prompt: name, text }, name)),
    ),
  };
}

function notes(deps: TransferDeps, projects: Projects): Groups["notes"] {
  const list = deps.db().listMemories().flatMap((note) => {
    const project = note.scope === "project" ? (note.repoId === undefined ? undefined : projects.refOf(note.repoId)) : undefined;
    // Of a project ARIA has no trace of: it can't be named, and it's in no brief either.
    if (note.scope === "project" && project === undefined) return [];
    return [withId({ ...(project !== undefined ? { project } : {}), text: note.text }, note.id)];
  });
  return { notes: entries(GroupSchemas.notes.shape.notes.element, list) };
}

function time(deps: TransferDeps, projects: Projects): Groups["time"] {
  const schema = GroupSchemas.time.shape;
  const routines = deps.db().listRoutines();
  return {
    rules: entries(
      schema.rules.element,
      deps.db().listAllTimeRules().flatMap((rule) => {
        const { repoId, kind, pattern, matchMode } = rule.match;
        const project = repoId === undefined ? undefined : projects.refOf(repoId);
        if (repoId !== undefined && project === undefined) return [];
        const minutes = rule.defaultMinutes ?? rule.match.defaultMinutes;
        const entry = {
          kind,
          ...(project !== undefined ? { project } : {}),
          pattern,
          ...(matchMode ? { matchMode } : {}),
          ...(rule.trackerId ? { tracker: rule.trackerId } : {}),
          task: rule.trackerTaskId,
          ...(rule.trackerTaskTitle ? { taskTitle: rule.trackerTaskTitle } : {}),
          ...(minutes !== undefined ? { minutes } : {}),
          madeFrom: rule.createdFrom,
          enabled: rule.enabled,
        };
        return [withId(entry, rule.id)];
      }),
    ),
    routines: entries(
      schema.routines.element,
      routines.filter((r) => r.kind === "prompt").map((r) => withId({ name: r.name, cron: r.cron, prompt: r.prompt, enabled: r.enabled }, r.id)),
    ),
    builtin: entries(
      schema.builtin.element,
      routines
        .filter((r) => r.kind !== "prompt")
        .map((r) => withId({ id: r.id, cron: r.cron, enabled: r.enabled, ...(r.kind === "morning_brief" ? { runOnFirstOpen: r.runOnFirstOpen === true } : {}) }, r.id)),
    ),
  };
}

/** What there is here that a file doesn't hold: the names of your keys, and what belongs to Copilot. */
function missing(deps: TransferDeps, serverKeys: SettingsKeyRef[]): SettingsMissing {
  const settings = deps.engine.attentionSettings();
  const { catalog, mcpConfigStore } = deps.integrations;
  const configured = new Set((mcpConfigStore?.getState().servers ?? []).map((s) => s.name));
  const has = (there: boolean | undefined, of: Exclude<SettingsKeyRef["of"], "server">): SettingsKeyRef[] => (there ? [{ of }] : []);
  return {
    keys: [
      ...has(settings.hasVoiceCloudApiKey, "voice"),
      ...has(Boolean(settings.ntfyTopic), "ntfyTopic"),
      ...has(settings.hasNtfyToken, "ntfyToken"),
      ...has(settings.hasPushoverCredentials, "pushover"),
      ...has(settings.hasTelegramBotToken, "telegram"),
      ...has(deps.keyStores.anthropic?.hasKey(), "anthropic"),
      ...has(deps.keyStores.openai?.hasKey(), "openai"),
      ...serverKeys,
    ],
    // GitHub's own server is there wherever Copilot is.
    copilotServers: catalog.servers.filter((s) => isSeen(catalog, s) && !configured.has(s.name) && !s.github).map((s) => s.name),
    plugins: (catalog.plugins ?? []).filter((p) => p.installed !== false).map((p) => (p.marketplace ? `${p.name}@${p.marketplace}` : p.name)),
    marketplaces: (catalog.marketplaces ?? []).filter((m) => !m.isDefault).map((m) => redactText(m.source || m.name)),
  };
}
