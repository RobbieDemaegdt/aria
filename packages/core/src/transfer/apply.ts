/**
 * Makes this ARIA what the merge says (merge.ts), with the functions Customize uses: their checks run again, the window hears of each
 * change by itself, and an entry that fails costs only itself. The order matters: what's named by something else comes before it.
 */
import type { KeptOff, SettingsGroup, SettingsKeyChanges, SettingsKeyRef, SettingsKind, SettingsRemark } from "@aria/protocol";
import { DEFAULT_ALLOWED_HOSTS } from "../policy/defaults.ts";
import { newRuleId, readProactiveSettings, starterInboxRules } from "../proactive/settings.ts";
import { DEFAULT_ATTENTION } from "../attention/attention.ts";
import { DEFAULT_RETENTION } from "../store/retention.ts";
import { DEFAULT_TIMEKEEPER_SETTINGS } from "../timekeeper/session.ts";
import { homeOf, type Here } from "./collect.ts";
import type { TransferDeps } from "./deps.ts";
import { serverIn } from "./fit.ts";
import type { Groups } from "./format.ts";
import { BUILTIN_NAMES, lists } from "./keys.ts";
import { alike, ID, type Known } from "./merge-lists.ts";
import { placeIn, Projects } from "./places.ts";
import { KEY_NAMES, type Keys } from "./secrets.ts";

const idOf = (entry: unknown): string | number | undefined => (typeof entry === "object" && entry !== null ? (entry as Known<object>)[ID] : undefined);
const text = (id: string | number | undefined): string | undefined => (id === undefined ? undefined : String(id));

/** The entries that are new or changed, and the ids of the ones that go. */
function difference<T extends object>(mine: readonly T[], will: readonly T[]): { save: T[]; remove: Array<string | number> } {
  const before = new Map(mine.map((entry) => [idOf(entry), entry]));
  const left = new Set(will.map(idOf));
  return {
    save: will.filter((entry) => !alike(before.get(idOf(entry)), entry) || idOf(entry) === undefined),
    remove: [...before.keys()].filter((id): id is string | number => id !== undefined && !left.has(id)),
  };
}

/**
 * "Yes, both": what would otherwise happen twice stays here as it is, and your own routines come in turned off. What this kept off
 * although it's on in the file is in `keptOff`.
 */
export function keepQuiet(here: Groups, next: Partial<Groups>): { next: Partial<Groups>; keptOff: KeptOff[] } {
  const keptOff: KeptOff[] = [];
  const quiet: Partial<Groups> = { ...next };
  if (next.general) {
    const mine = { ...DEFAULT_ATTENTION, ...here.general.attention };
    const attention = { ...next.general.attention };
    if (attention.phonePushProvider !== undefined && attention.phonePushProvider !== "off" && mine.phonePushProvider === "off") keptOff.push("phonePush");
    if (attention.telegramEnabled && !mine.telegramEnabled) keptOff.push("telegram");
    if ((attention.phonePushProvider ?? "off") !== mine.phonePushProvider) attention.phonePushProvider = mine.phonePushProvider;
    if ((attention.telegramEnabled ?? false) !== mine.telegramEnabled) attention.telegramEnabled = mine.telegramEnabled;
    quiet.general = { ...next.general, attention };
  }
  if (next.proactive) {
    const mine = here.proactive;
    const { plans, mail } = next.proactive;
    if (plans.mode === "auto" && mine.plans.mode !== "auto") keptOff.push("plans");
    if (mail.autoDraft && !mine.mail.autoDraft) keptOff.push("drafts");
    quiet.proactive = { ...next.proactive, plans: { ...plans, mode: mine.plans.mode ?? "manual" }, mail: { ...mail, autoDraft: mine.mail.autoDraft ?? false } };
  }
  if (next.time) {
    const mine = new Map(here.time.routines.map((routine) => [idOf(routine), routine]));
    let off = false;
    quiet.time = {
      ...next.time,
      routines: next.time.routines.map((routine) => {
        const enabled = mine.get(idOf(routine))?.enabled ?? false;
        if (routine.enabled && !enabled) off = true;
        return { ...routine, enabled };
      }),
    };
    if (off) keptOff.push("routines");
  }
  return { next: quiet, keptOff };
}

/** The keys that come along, and what they do here (secrets.ts); only those of the groups in `next`. `named`: every key the file knows of. */
export interface KeysToApply {
  theirs: Keys | undefined;
  named: readonly SettingsKeyRef[];
  changes: SettingsKeyChanges;
}

export async function apply(here: Here, next: Partial<Groups>, deps: TransferDeps, { theirs, named, changes }: KeysToApply): Promise<SettingsRemark[]> {
  const { engine } = deps;
  const failed: SettingsRemark[] = [];
  const home = homeOf(deps);
  const mine = here.groups;
  const attempt = async (group: SettingsGroup, what: SettingsKind, name: string, run: () => unknown): Promise<void> => {
    try {
      await run();
    } catch (error) {
      failed.push({ group, what, name, why: error instanceof Error ? error.message : String(error) });
    }
  };
  const without = (group: SettingsGroup, what: SettingsKind, name: string, why: string) => void failed.push({ group, what, name, why });
  const places = (list: readonly string[]) => list.flatMap((place) => placeIn(place, home) ?? []);
  /** The projects as they are now: the first step can bring new ones. */
  const projectId = (ref: string, hidden = false) => new Projects(deps.db().listRepos()).find(ref, { hidden })?.id;
  const profileId = (name: string) => deps.profiles().byName(name)?.id;

  const dropped = (of: SettingsKeyRef["of"]) => changes.dropped.some((ref) => ref.of === of);
  const lacks = (server: string) => named.flatMap((ref) => (ref.of === "server" && ref.server === server ? [ref.name] : []));
  const comes = (of: SettingsKeyRef["of"], server?: string) => [...changes.added, ...changes.replaced].some((ref) => ref.of === of && (ref.of !== "server" || ref.server === server));

  if (next.permissions && !alike(mine.permissions.projectFolders, next.permissions.projectFolders)) {
    const folders = next.permissions.projectFolders;
    await attempt("permissions", "projectFolder", "", () => deps.setProjectRoots(folders && places(folders)));
  }
  if (next.integrations) await integrations(next.integrations);
  if (next.models) await models(next.models);
  if (next.prompts) await prompts(next.prompts);
  if (next.permissions) await permissions(next.permissions);
  if (next.proactive) await proactive(next.proactive);
  if (next.notes) await notes(next.notes);
  if (next.time) await time(next.time);
  if (next.general) await general(next.general);
  return failed;

  async function general(will: Groups["general"]) {
    const key = (of: keyof typeof KEY_NAMES, run: () => unknown) => attempt("general", "key", KEY_NAMES[of], run);
    // Before its address changes: a key only goes where it was for.
    if (dropped("voice")) await key("voice", () => engine.setVoiceCloudApiKey(null));
    if (dropped("ntfyToken")) await key("ntfyToken", () => engine.setPhonePushSecrets({ ntfyToken: null }));
    if (dropped("ntfyTopic")) await key("ntfyTopic", () => engine.setAttention({ ntfyTopic: "" }));
    const now = { ...mine.general.attention } as Record<string, unknown>;
    const then = { ...will.attention } as Record<string, unknown>;
    // Undefined takes one away that ARIA has no value of its own for.
    const changed = [...new Set([...Object.keys(now), ...Object.keys(then)])].filter((field) => !alike(now[field], then[field]));
    const patch = Object.fromEntries(changed.map((field) => [field, field.startsWith("whisper") && typeof then[field] === "string" ? placeIn(then[field], home) : then[field]]));
    if (changed.length > 0) await attempt("general", "setting", "attention", () => engine.setAttention(patch));
    const transcripts = { ...DEFAULT_RETENTION, ...will.transcripts };
    if (!alike({ ...DEFAULT_RETENTION, ...mine.general.transcripts }, transcripts)) await attempt("general", "setting", "transcripts", () => engine.setTranscriptRetention(transcripts));

    if (comes("voice")) await key("voice", () => engine.setVoiceCloudApiKey(theirs!.voice!));
    if (comes("ntfyTopic")) await key("ntfyTopic", () => engine.setAttention({ ntfyTopic: theirs!.ntfyTopic! }));
    if (comes("ntfyToken")) await key("ntfyToken", () => engine.setPhonePushSecrets({ ntfyToken: theirs!.ntfyToken! }));
    if (comes("pushover")) await key("pushover", () => engine.setPhonePushSecrets({ pushoverAppToken: theirs!.pushover!.app, pushoverUserKey: theirs!.pushover!.user }));
    if (comes("telegram")) await key("telegram", () => engine.setTelegramBotToken(theirs!.telegram!));
  }

  async function models(will: Groups["models"]) {
    const db = deps.db();
    const profiles = difference(mine.models.profiles, will.profiles);
    for (const profile of profiles.save) {
      await attempt("models", "profile", profile.name, () => {
        const existing = db.listProfiles().find((p) => p.id === idOf(profile)) ?? db.listProfiles().find((p) => p.name.toLowerCase() === profile.name.toLowerCase());
        const { agent, budgetCredits, ...rest } = profile;
        deps.profiles().keep({
          ...rest,
          ...(existing ? { id: existing.id } : {}),
          ...(agent ? { agent } : {}),
          ...(budgetCredits ? { budgetCredits } : {}),
          // They're with the prompts.
          ...(existing?.instructions ? { instructions: existing.instructions } : {}),
        });
      });
    }
    const { choices } = will;
    for (const [what, name, set] of [
      ["profiles.default", choices.default, (id: string) => deps.profiles().setDefault(id)],
      ["profiles.ciFix", choices.ciFix ?? undefined, (id: string) => deps.profiles().setCiFix(id)],
    ] as const) {
      if (name === undefined || (alike(choices, mine.models.choices) && profiles.save.length === 0)) continue;
      await attempt("models", "setting", what, () => {
        const id = profileId(name);
        if (id === undefined) throw new Error(`there's no profile called ${name}`);
        set(id);
      });
    }
    if (choices.ciFix === null && mine.models.choices.ciFix) await attempt("models", "setting", "profiles.ciFix", () => deps.profiles().setCiFix(null));
    if (choices.policy && choices.policy !== (mine.models.choices.policy ?? "me")) await attempt("models", "setting", "profiles.policy", () => deps.profiles().setPolicy(choices.policy!));
    for (const id of profiles.remove) await attempt("models", "profile", deps.profiles().get(String(id))?.name ?? "", () => deps.profiles().delete(String(id)));
    if (profiles.save.length + profiles.remove.length > 0 || !alike(choices, mine.models.choices)) await attempt("models", "profile", "", () => deps.profilesChanged());

    if (will.chat && !alike(will.chat, mine.models.chat)) {
      const chat = will.chat;
      const known = deps.modelsFor("conductor").some((m) => m.id === chat.model && m.enabled);
      await attempt("models", "setting", "chat.model", () => (known ? engine.setConductorModel({ model: chat.model, ...(chat.reasoningEffort ? { reasoningEffort: chat.reasoningEffort } : {}) }) : deps.keepChatModel(chat)));
    }
    // Saved as they are, so that one you never picked a model for goes on following ARIA's own pick.
    if (will.timekeeper && !alike(will.timekeeper, mine.models.timekeeper ?? {})) {
      const timekeeper = will.timekeeper;
      await attempt("models", "setting", "timekeeper", () => {
        db.setSetting("timekeeper.settings", timekeeper);
        engine.setTimekeeperSettings({ timesheetTime: timekeeper.timesheetTime ?? DEFAULT_TIMEKEEPER_SETTINGS.timesheetTime! });
        db.setSetting("timekeeper.settings", timekeeper);
      });
    }
    if (will.utility && !alike(will.utility, mine.models.utility ?? {})) {
      const utility = will.utility;
      await attempt("models", "setting", "utility", () => {
        db.setSetting("utility.settings", utility);
        engine.setUtilitySettings({});
        db.setSetting("utility.settings", utility);
      });
    }
    if (will.budget && !alike(will.budget, mine.models.budget ?? {})) await attempt("models", "setting", "budget", () => engine.setBudgetSettings({ dailyBudgetCredits: null, budgetWarningPercent: 80, ...will.budget }));
    const own = will.own;
    if (own && !alike(own, mine.models.own ?? {})) {
      if (!alike(own.kinds ?? [], mine.models.own?.kinds ?? [])) await attempt("models", "setting", "own.kinds", () => engine.setAttention({ nativeRuntimeKinds: own.kinds ?? [] }));
      if ((own.creditsPerUsd ?? null) !== (mine.models.own?.creditsPerUsd ?? null)) await attempt("models", "setting", "own.creditsPerUsd", () => engine.setNativeCreditRate(own.creditsPerUsd ?? null));
      if ((own.ollama ?? false) !== (mine.models.own?.ollama ?? false)) await attempt("models", "setting", "own.ollama", () => engine.setLocalModels(own.ollama ?? false));
    }
    if (comes("anthropic")) await attempt("models", "key", KEY_NAMES.anthropic, () => engine.setAnthropicApiKey(theirs!.anthropic!));
    if (comes("openai")) await attempt("models", "key", KEY_NAMES.openai, () => engine.setOpenAIApiKey(theirs!.openai!));
  }

  async function permissions(will: Groups["permissions"]) {
    if (will.rules === null) {
      if (mine.permissions.rules !== null) await attempt("permissions", "commandRule", "", () => engine.resetPolicyRules());
    } else if (!alike(will.rules, mine.permissions.rules)) {
      const rules = will.rules;
      // ARIA's own rules, still as they are, keep the ids they have.
      const ids = new Map(deps.policy.rules().map((rule) => [lists.commandRule.key(rule), rule.id]));
      await attempt("permissions", "commandRule", "", () => engine.savePolicyRules(rules.map((rule) => ({ ...rule, id: text(idOf(rule)) ?? ids.get(lists.commandRule.key(rule)) }))));
    }
    const { sandbox, hosts, folders } = will;
    if (!alike([sandbox.enabled ?? true, hosts, folders], [mine.permissions.sandbox.enabled ?? true, mine.permissions.hosts, mine.permissions.folders])) {
      await attempt("permissions", "setting", "sandbox", () => engine.setSandbox({ ...(sandbox.enabled !== undefined ? { enabled: sandbox.enabled } : {}), allowedHosts: hosts ?? [...DEFAULT_ALLOWED_HOSTS], allowedPaths: places(folders) }));
    }
    if (Object.keys(will.rollout).length > 0 && !alike(will.rollout, mine.permissions.rollout)) await attempt("permissions", "setting", "rollout", () => engine.setSandboxRollout(will.rollout));
    const projects = difference(mine.permissions.projects, will.projects);
    for (const project of projects.save) {
      await attempt("permissions", "project", project.project, () => {
        const repoId = projectId(project.project);
        if (repoId === undefined) throw new Error("that project isn't here");
        const before = mine.permissions.projects.find((p) => idOf(p) === repoId);
        engine.setProjectSandbox({ repoId, profile: project.profile ?? null, allowedHosts: project.hosts, allowedPaths: places(project.folders), confirm: true });
        if (project.githubAccount !== before?.githubAccount) engine.setProjectGitHubAccount(repoId, project.githubAccount ?? null);
      });
    }
    for (const id of projects.remove) {
      const repoId = Number(id);
      await attempt("permissions", "project", here.projects.refOf(repoId) ?? "", () => {
        engine.setProjectSandbox({ repoId, profile: null, allowedHosts: [], allowedPaths: [], confirm: true });
        if (mine.permissions.projects.find((p) => idOf(p) === id)?.githubAccount) engine.setProjectGitHubAccount(repoId, null);
      });
    }
  }

  async function proactive(will: Groups["proactive"]) {
    const same = ({ main: _main, outlook: _outlook, ...rest }: Groups["proactive"]) => rest;
    if (!alike(same(will), same(mine.proactive)) || (will.main.enabled ?? true) !== (mine.proactive.main.enabled ?? true)) {
      const current = readProactiveSettings(deps.db());
      const live = new Map(current.github.rules.map((rule) => [rule.id, rule.live === true]));
      const ruled = <T extends object>(rules: readonly T[]) => rules.map((rule) => ({ ...rule, id: text(idOf(rule)) ?? newRuleId() }));
      const starters = new Map(starterInboxRules().map((rule) => [lists.githubRule.key(rule), rule.id]));
      const github = (will.githubRules ?? starterInboxRules().map(({ id: _id, live: _live, ...rule }) => rule)).map((rule) => {
        const id = text(idOf(rule)) ?? starters.get(lists.githubRule.key(rule)) ?? newRuleId();
        // Only one that marks as read by itself here already goes on doing it.
        return { ...rule, id, live: live.get(id) === true };
      });
      const { profile, ...plans } = will.plans;
      const planner = profile === undefined ? undefined : profileId(profile);
      if (profile !== undefined && planner === undefined) without("proactive", "setting", "plans.profile", `there's no profile called ${profile}`);
      const projects = will.planProjects.flatMap(({ trackerProject, project }) => {
        const repoId = project === null ? 0 : projectId(project);
        if (repoId === undefined) without("proactive", "planProject", trackerProject, `the project ${project} isn't here`);
        return repoId === undefined ? [] : [{ trackerProject, repoId }];
      });
      await attempt("proactive", "setting", "", () =>
        engine.proactive.set({
          enabled: will.main.enabled ?? true,
          mail: { ...will.mail, addresses: will.addresses, rules: ruled(will.mailRules) as never, aiRules: ruled(will.mailAiRules) },
          github: { ...will.github, rules: github as never, aiRules: ruled(will.githubAiRules) },
          plans: { ...plans, profileId: planner ?? null, projects },
          limits: will.limits,
        }),
      );
    }
    if (!alike(will.outlook, mine.proactive.outlook)) await attempt("proactive", "setting", "outlook", () => engine.setAttention(will.outlook));
    const inbox = will.main.inbox ?? true;
    if (inbox !== (mine.proactive.main.inbox ?? true)) await attempt("proactive", "setting", "inbox", () => deps.setInbox(inbox));
  }

  async function integrations(will: Groups["integrations"]) {
    const now = mine.integrations;
    // First: what goes takes its keys, its sign-in and its tools' rules with it.
    for (const server of difference(now.servers, will.servers).remove) await attempt("integrations", "server", String(server), () => engine.removeMcpServer(String(server)));
    const setup = ({ main, servers, toolRules, pluginFolders, skillFolders, agentFolders, skillsOff }: Groups["integrations"]) => [main.keepInSync ?? false, servers, toolRules, pluginFolders, skillFolders, agentFolders, skillsOff];
    const changed = new Set(difference(now.servers, will.servers).save);
    const servers = will.servers.filter((server) => changed.has(server) || comes("server", server.name));
    if (!alike(setup(now), setup(will)) || servers.length > 0) {
      await attempt("integrations", "server", "", () => {
        const problems = deps.integrations.importSetup({
          servers: servers.map((server) => ({ ...serverIn(server, home), keys: theirs?.servers.find((s) => s.name === server.name), lacks: lacks(server.name) })),
          folders: { plugins: places(will.pluginFolders), skills: places(will.skillFolders), agents: places(will.agentFolders) },
          skillsOff: will.skillsOff,
          toolRules: will.toolRules,
          keepInSync: will.main.keepInSync ?? false,
        });
        for (const { name, problem } of problems) without("integrations", "server", name, problem);
      });
    }
    for (const config of difference(now.trackerConfigs, will.trackerConfigs).save) {
      await attempt("integrations", "trackerConfig", lists.trackerConfig.name(config), () => {
        const result = engine.importTrackerConfig(config.text, { replace: true, ...(config.link ? { link: config.link.url } : {}) });
        if (result.status === "invalid") throw new Error(result.errors[0]);
        if (result.status === "failed") throw new Error(result.error);
      });
    }
    if (will.tracker && !alike(will.tracker, now.tracker)) {
      const tracker = will.tracker;
      await attempt("integrations", "setting", "tracker", () => {
        const result = engine.setActiveTracker(tracker);
        if (!result.ok) throw new Error(result.error);
      });
    }
    const apps = difference(now.signInApps, will.signInApps);
    for (const app of apps.save) await attempt("integrations", "signInApp", app.server, () => engine.setAriaSignInApp(app));
    for (const server of apps.remove) if (will.servers.some((s) => s.name === server)) await attempt("integrations", "signInApp", String(server), () => engine.setAriaSignInApp({ server: String(server), clientId: null }));
  }

  async function prompts(will: Groups["prompts"]) {
    const { save, remove } = difference(mine.prompts.texts, will.texts);
    for (const entry of save) {
      await attempt("prompts", "prompt", lists.prompt.name(entry), () => {
        const profile = "profile" in entry ? profileId(entry.profile) : undefined;
        if ("profile" in entry && profile === undefined) throw new Error("that profile isn't here");
        engine.savePrompt("prompt" in entry ? entry.prompt : `profile:${profile}`, entry.text, "From your settings file");
      });
    }
    // One of a profile that's gone went with it.
    const there = new Set(engine.listPrompts().map((prompt) => prompt.name));
    for (const name of remove) if (there.has(String(name))) await attempt("prompts", "prompt", String(name), () => engine.resetPrompt(String(name)));
  }

  async function notes(will: Groups["notes"]) {
    const { save, remove } = difference(mine.notes.notes, will.notes);
    // Before the new ones: ARIA keeps a hundred.
    for (const id of remove) await attempt("notes", "note", "", () => engine.deleteMemory(String(id)));
    for (const note of [...save].reverse()) {
      await attempt("notes", "note", lists.note.name(note), () => {
        const repoId = note.project === undefined ? undefined : projectId(note.project, true);
        if (note.project !== undefined && repoId === undefined) throw new Error(`the project ${note.project} isn't here`);
        const id = text(idOf(note));
        engine.saveMemory({ ...(id ? { id } : {}), text: note.text, scope: repoId === undefined ? "global" : "project", ...(repoId !== undefined ? { repoId } : {}) });
      });
    }
  }

  async function time(will: Groups["time"]) {
    const rules = difference(mine.time.rules, will.rules);
    for (const id of rules.remove) await attempt("time", "timeRule", "", () => engine.deleteTimeRule(String(id)));
    for (const rule of [...rules.save].reverse()) await attempt("time", "timeRule", lists.timeRule.name(rule), () => saveTimeRule(rule));
    if (rules.save.length > 0) deps.timeRulesChanged();

    const routines = difference(mine.time.routines, will.routines);
    for (const id of routines.remove) await attempt("time", "routine", mine.time.routines.find((r) => idOf(r) === id)?.name ?? "", () => engine.deleteRoutine(String(id)));
    for (const routine of routines.save) {
      const id = text(idOf(routine));
      await attempt("time", "routine", routine.name, () => engine.saveRoutine({ ...routine, ...(id ? { id } : {}) }));
    }
    for (const routine of difference(mine.time.builtin, will.builtin).save) {
      const name = BUILTIN_NAMES[routine.id] ?? routine.id;
      await attempt("time", "routine", name, () => engine.saveRoutine({ ...routine, name }));
    }
  }

  /** Straight to the store: a rule of a tracker that isn't in use here is kept too, dormant, as ARIA keeps them. */
  function saveTimeRule(rule: Groups["time"]["rules"][number]) {
    const repoId = rule.project === undefined ? undefined : projectId(rule.project, true);
    if (rule.project !== undefined && repoId === undefined) throw new Error(`the project ${rule.project} isn't here`);
    deps.db().saveTimeRule(rule.tracker ?? "", {
      id: text(idOf(rule)) ?? deps.newId(),
      match: { kind: rule.kind, ...(repoId !== undefined ? { repoId } : {}), pattern: rule.pattern, ...(rule.matchMode ? { matchMode: rule.matchMode } : {}) },
      trackerTaskId: rule.task,
      ...(rule.taskTitle ? { trackerTaskTitle: rule.taskTitle } : {}),
      ...(rule.minutes !== undefined ? { defaultMinutes: rule.minutes } : {}),
      createdFrom: rule.madeFrom,
      enabled: rule.enabled,
    });
  }
}
