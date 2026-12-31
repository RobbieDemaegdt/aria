/**
 * "Check these" (docs/settings-transfer-plan.md, "A settings file is as powerful as a script"): what an import would change about what
 * runs on this computer, who reaches it and where things go. It compares what's here with what will be, so it's about this import only,
 * and each text is whole: the window never cuts one.
 */
import { SANDBOX_PROFILE_LABELS, SANDBOX_PROFILES, type RuleEffect, type SettingsGroup, type SettingsRisk } from "@aria/protocol";
import { DEFAULT_ATTENTION } from "../attention/attention.ts";
import { DEFAULT_ALLOWED_HOSTS, DEFAULT_RULES } from "../policy/defaults.ts";
import { DEFAULT_VOICE_CLOUD_ENDPOINT } from "../voice/voice.ts";
import type { Groups } from "./format.ts";
import { folder, lists } from "./keys.ts";
import { alike, byKey } from "./merge-lists.ts";
import { shownAddress, startLine, type Keys } from "./secrets.ts";

const LOOSENESS: Record<RuleEffect, number> = { never: 0, ask: 1, auto: 2 };

/** `keys` and `theirs`: the keys here and the file's, once they're open: a server starts with them, so they're looked at too. */
export function risksOf(here: Groups, next: Partial<Groups>, home: string, keys?: Keys, theirs?: Keys): SettingsRisk[] {
  const keysIn = (from: Keys | undefined, name: string) => from?.servers.find((s) => s.name === name);
  const risks: SettingsRisk[] = [];
  const add = (group: SettingsGroup, kind: SettingsRisk["kind"], text: string) => void risks.push({ group, kind, text });
  /** The entries that aren't here as they will be, each with the one it replaces. */
  const news = <T>(mine: readonly T[], will: readonly T[], key: (entry: T) => string): Array<{ now: T; before: T | undefined }> => {
    const known = byKey(mine, key);
    return [...byKey(will, key)].flatMap(([k, now]) => (alike(known.get(k), now) ? [] : [{ now, before: known.get(k) }]));
  };
  const gone = <T>(mine: readonly T[], will: readonly T[], key: (entry: T) => string): T[] => {
    const left = byKey(will, key);
    return [...byKey(mine, key)].filter(([k]) => !left.has(k)).map(([, entry]) => entry);
  };
  const places = folder(home);

  if (next.general) {
    const mine = { ...DEFAULT_ATTENTION, ...here.general.attention };
    const will = { ...DEFAULT_ATTENTION, ...next.general.attention };
    const cloud = (of: typeof will) => (of.sttProvider === "cloud" || of.ttsProvider === "cloud" ? (of.voiceCloudEndpoint || DEFAULT_VOICE_CLOUD_ENDPOINT) : undefined);
    if (cloud(will) && cloud(will) !== cloud(mine)) add("general", "sends", `What you say, and what ARIA says aloud: ${cloud(will)}`);
    if (will.ntfyServerUrl && will.ntfyServerUrl !== mine.ntfyServerUrl) add("general", "sends", `Your alerts, by ntfy: ${will.ntfyServerUrl}`);
    if (will.pushoverDevice && will.pushoverDevice !== mine.pushoverDevice) add("general", "sends", `Your alerts, by Pushover, to the device ${will.pushoverDevice}`);
    if (will.telegramChatId && will.telegramChatId !== mine.telegramChatId) add("general", "orders", `The Telegram chat ${will.telegramChatId} may tell ARIA what to do`);
    if (will.whisperExecutablePath && will.whisperExecutablePath !== mine.whisperExecutablePath) add("general", "starts", will.whisperExecutablePath);
  }

  if (next.permissions) {
    const mine = here.permissions;
    const will = next.permissions;
    const plain = DEFAULT_RULES.map(({ id: _id, ...rule }) => rule);
    const before = mine.rules ?? plain;
    const after = will.rules ?? plain;
    const said = (rule: (typeof before)[number]) => `${rule.match}${rule.exact ? "" : " …"}${rule.scope === "unsandboxed" ? " (outside the sandbox)" : ""}`;
    const words = { never: "Never", ask: "Ask", auto: "Auto" } as const;
    for (const { now, before: old } of news(before, after, lists.commandRule.key)) {
      if (now.effect === "auto" && old?.effect !== "auto") add("permissions", "runs", said(now));
      else if (old && LOOSENESS[now.effect] > LOOSENESS[old.effect]) add("permissions", "looser", `${said(now)}: ${words[now.effect]}, and it was ${words[old.effect]}`);
    }
    for (const rule of gone(before, after, lists.commandRule.key)) if (rule.effect !== "auto") add("permissions", "looser", `${said(rule)}: your ${words[rule.effect]} rule goes`);
    if (mine.sandbox.enabled !== false && will.sandbox.enabled === false) add("permissions", "sandbox", "Tasks run without the sandbox");
    for (const { now } of news(mine.hosts ?? DEFAULT_ALLOWED_HOSTS, will.hosts ?? DEFAULT_ALLOWED_HOSTS, lists.host.key)) add("permissions", "reaches", `Tasks in the sandbox reach ${now}`);
    for (const { now } of news(mine.folders, will.folders, places.key)) add("permissions", "reaches", `Tasks in the sandbox read ${now}`);
    for (const { now } of news(mine.projectFolders ?? [], will.projectFolders ?? [], places.key)) add("permissions", "reaches", `The repositories in ${now} become projects`);
    for (const { now, before: old } of news(mine.projects, will.projects, lists.project.key)) {
      const usual = will.sandbox.enabled === false ? "off" : "workspace";
      const was = old?.profile ?? (mine.sandbox.enabled === false ? "off" : "workspace");
      if (SANDBOX_PROFILES.indexOf(now.profile ?? usual) > SANDBOX_PROFILES.indexOf(was)) add("permissions", "sandbox", `The sandbox of ${now.project} goes from ${SANDBOX_PROFILE_LABELS[was]} to ${SANDBOX_PROFILE_LABELS[now.profile ?? usual]}`);
      for (const { now: host } of news(old?.hosts ?? [], now.hosts, lists.host.key)) add("permissions", "reaches", `Tasks of ${now.project} reach ${host}`);
      for (const { now: place } of news(old?.folders ?? [], now.folders, places.key)) add("permissions", "reaches", `Tasks of ${now.project} read ${place}`);
    }
    for (const project of gone(mine.projects, will.projects, lists.project.key)) {
      const usual = will.sandbox.enabled === false ? "off" : "workspace";
      if (project.profile && SANDBOX_PROFILES.indexOf(usual) > SANDBOX_PROFILES.indexOf(project.profile)) add("permissions", "sandbox", `The sandbox of ${project.project} goes from ${SANDBOX_PROFILE_LABELS[project.profile]} to ${SANDBOX_PROFILE_LABELS[usual]}`);
    }
  }

  if (next.integrations) {
    const mine = here.integrations;
    const will = next.integrations;
    for (const now of will.servers) {
      const before = mine.servers.find((s) => s.name === now.name);
      const its = keysIn(theirs, now.name);
      const own = keysIn(keys, now.name);
      if (before && alike(before, now) && !its) continue;
      const turnedOn = now.enabled && !before?.enabled;
      if (now.transport === "stdio") {
        const line = startLine(now, its);
        const was = before?.transport === "stdio" ? startLine(before, its ? own : undefined) : undefined;
        if (was !== line || before?.cwd !== now.cwd || turnedOn) add("integrations", "starts", `${now.name}: ${line}${now.cwd ? ` (in ${now.cwd})` : ""}`);
      } else {
        const address = shownAddress(now, its);
        if (before === undefined || shownAddress(before, own) !== address || !alike(before.headers, now.headers) || turnedOn) add("integrations", "sends", `${now.name}: ${address}`);
      }
    }
    for (const { now, before } of news(mine.toolRules, will.toolRules, lists.toolRule.key)) {
      const who = now.scope === "aria" ? "ARIA" : "tasks";
      if (now.effect === "auto" && before?.effect !== "auto") add("integrations", "tool", `${now.wireName}, for ${who}`);
      else if (before && LOOSENESS[now.effect] > LOOSENESS[before.effect]) add("integrations", "looser", `${now.wireName}, for ${who}: Ask, and it was Never`);
    }
    for (const rule of gone(mine.toolRules, will.toolRules, lists.toolRule.key)) {
      if (rule.effect !== "auto") add("integrations", "looser", `${rule.wireName}, for ${rule.scope === "aria" ? "ARIA" : "tasks"}: your ${rule.effect === "ask" ? "Ask" : "Never"} goes`);
    }
    for (const [what, key] of [["plugins", "pluginFolders"], ["skills", "skillFolders"], ["agents", "agentFolders"]] as const) {
      for (const { now } of news(mine[key], will[key], places.key)) add("integrations", "starts", `The ${what} in ${now}`);
    }
    for (const skill of gone(mine.skillsOff, will.skillsOff, lists.skill.key)) add("integrations", "starts", `The skill ${skill}, which you turned off`);
    for (const { now } of news(mine.trackerConfigs, will.trackerConfigs, lists.trackerConfig.key)) add("integrations", "tool", `The tools that ${lists.trackerConfig.name(now)} reads with`);
    for (const { now } of news(mine.signInApps, will.signInApps, lists.signInApp.key)) add("integrations", "sends", `${now.server}: signs in as the app ${now.clientId}`);
  }

  if (next.proactive) {
    const mine = here.proactive;
    const will = next.proactive;
    if (will.mail.writingNotes && will.mail.writingNotes !== (mine.mail.writingNotes ?? "")) add("proactive", "words", `How ARIA writes your email drafts: ${will.mail.writingNotes}`);
    for (const { now } of [...news(mine.mailAiRules, will.mailAiRules, lists.aiRule.key), ...news(mine.githubAiRules, will.githubAiRules, lists.aiRule.key)]) add("proactive", "words", `An AI rule: ${now.text}`);
  }

  if (next.prompts) for (const { now } of news(here.prompts.texts, next.prompts.texts, lists.prompt.key)) add("prompts", "words", `${lists.prompt.name(now)}:\n${now.text}`);
  if (next.notes) for (const { now } of news(here.notes.notes, next.notes.notes, lists.note.key)) add("notes", "words", now.project ? `A note for ${now.project}: ${now.text}` : `A note: ${now.text}`);
  if (next.time) for (const { now } of news(here.time.routines, next.time.routines, lists.routine.key)) add("time", "words", `The routine ${now.name}, ${now.cron}: ${now.prompt}`);
  return risks;
}
