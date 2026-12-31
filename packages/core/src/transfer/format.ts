/**
 * The settings file (docs/settings-transfer-plan.md, "The file"): its shape, its version and its limits. It has a version of its own,
 * apart from the database's, and nothing in it is a row's number or an id of this computer: places.ts turns those into names that travel.
 */
import {
  PolicyRuleInput,
  SaveProfileInput,
  SETTINGS_GROUPS,
  SetAttentionInput,
  SetBudgetSettingsInput,
  SetConductorModelInput,
  SetSandboxRolloutInput,
  SetTimekeeperSettingsInput,
  SetTranscriptRetentionInput,
  SetUtilitySettingsInput,
  type SettingsGroup,
  type SettingsOrigin,
} from "@aria/protocol";
import { z } from "zod";
import { MAX_MCP_TIMEOUT_MS, MIN_MCP_TIMEOUT_MS } from "../integrations/config.ts";
import { MAX_CONFIG_BYTES } from "../trackers/config/load.ts";

export const SETTINGS_FORMAT = "aria-settings";
/** Raised when a file of before can't be read as it is; `upgrade` then says how it becomes one of today. */
export const SETTINGS_VERSION = 1;
export const MAX_SETTINGS_BYTES = 4 * 1024 * 1024;
/** More of them than ARIA keeps of anything: past this a file isn't one ARIA made. */
const MANY = 2_000;
const MAX_ERRORS = 5;

const words = (max: number) => z.string().min(1).max(max);
/** A project, by what it's called everywhere: `github.com/acme/shop`, or the name of one without a remote (places.ts). */
const project = words(400);
/** A folder or file: `~/…` in your home folder, else as it is. */
const place = words(1_000);
/** A name used as an object's key: `__proto__` isn't one. */
export const texts = (key: number, value: number) =>
  z.record(z.string().min(1).max(key), z.string().max(value)).refine((record) => !["__proto__", "constructor", "prototype"].some((name) => Object.hasOwn(record, name)), "isn't a name for a variable or header");

const General = z.object({
  /** Left out: never changed. */
  attention: SetAttentionInput.omit({ ntfyTopic: true, outlookWatchEnabled: true, outlookPollMinutes: true, outlookTriageMode: true, nativeRuntimeKinds: true }).optional(),
  transcripts: SetTranscriptRetentionInput.optional(),
});

const Models = z.object({
  chat: SetConductorModelInput.optional(),
  timekeeper: SetTimekeeperSettingsInput.optional(),
  utility: SetUtilitySettingsInput.optional(),
  budget: SetBudgetSettingsInput.optional(),
  /** A profile's instructions are with the prompts. */
  profiles: z.array(SaveProfileInput.omit({ id: true, instructions: true })).max(MANY),
  choices: z.object({
    default: z.string().max(100).optional(),
    /** Fix it's profile; null: the default one. */
    ciFix: z.string().max(100).nullable().optional(),
    policy: z.enum(["me", "aria", "ask"]).optional(),
  }),
  /** ARIA Preview only: its own runtime (D96). */
  own: z
    .object({
      kinds: SetAttentionInput.shape.nativeRuntimeKinds,
      creditsPerUsd: z.number().positive().max(1_000_000).nullable().optional(),
      ollama: z.boolean().optional(),
    })
    .optional(),
});

const CommandRule = PolicyRuleInput.omit({ id: true });
const ProjectSettings = z.object({
  project,
  profile: z.enum(["strict", "workspace", "off"]).optional(),
  hosts: z.array(words(253)).max(MANY),
  folders: z.array(place).max(MANY),
  githubAccount: words(100).optional(),
});
const Permissions = z.object({
  /** Null: never changed, so ARIA's own. */
  rules: z.array(CommandRule).max(MANY).nullable(),
  sandbox: z.object({ enabled: z.boolean().optional() }),
  /** Null: ARIA's own. */
  hosts: z.array(words(253)).max(MANY).nullable(),
  folders: z.array(place).max(MANY),
  rollout: SetSandboxRolloutInput,
  /** Where projects are looked for. Null: never chosen. */
  projectFolders: z.array(place).max(MANY).nullable(),
  projects: z.array(ProjectSettings).max(MANY),
});

/** Checked for real when it's fitted here (fit.ts), one by one: a field an older ARIA doesn't know costs only that rule. */
const FilterRule = z.object({
  enabled: z.boolean(),
  conditions: z.array(z.object({ field: words(40), value: z.string().max(200) })).min(1).max(20),
  outcome: words(40),
  draft: z.enum(["always", "never"]).optional(),
});
const AiRule = z.object({ enabled: z.boolean(), text: words(2_000) });
const hhmm = z.string().max(5);
const Proactive = z.object({
  main: z.object({ enabled: z.boolean().optional(), inbox: z.boolean().optional() }),
  outlook: SetAttentionInput.pick({ outlookWatchEnabled: true, outlookPollMinutes: true, outlookTriageMode: true }),
  mail: z.object({ autoDraft: z.boolean().optional(), writingNotes: z.string().max(10_000).optional() }),
  addresses: z.array(words(200)).max(MANY),
  /** In order: the first one that matches decides. */
  mailRules: z.array(FilterRule).max(MANY),
  mailAiRules: z.array(AiRule).max(MANY),
  github: z.object({ sort: z.boolean().optional() }),
  /** Null: ARIA's starter rules. */
  githubRules: z.array(FilterRule).max(MANY).nullable(),
  githubAiRules: z.array(AiRule).max(MANY),
  plans: z.object({
    mode: z.enum(["auto", "manual"]).optional(),
    statuses: z.array(words(80)).max(30).optional(),
    types: z.array(words(80)).max(30).optional(),
    dailyLimit: z.number().int().min(0).max(100).optional(),
    /** A worker profile's name. */
    profile: words(100).optional(),
  }),
  /** Which project a tracker's project is about. Null: none. */
  planProjects: z.array(z.object({ trackerProject: words(200), project: project.nullable() })).max(MANY),
  limits: z.object({
    creditsPerDay: z.number().min(0).max(100_000).optional(),
    /** Null: at any time. */
    hours: z.object({ from: hhmm, to: hhmm, workdaysOnly: z.boolean() }).nullable().optional(),
  }),
});

const Server = z.object({
  name: words(200),
  displayName: words(200).optional(),
  transport: z.enum(["stdio", "http", "sse"]),
  enabled: z.boolean(),
  tools: z.array(z.string().max(200)).max(500).optional(),
  timeout: z.number().int().min(MIN_MCP_TIMEOUT_MS).max(MAX_MCP_TIMEOUT_MS).optional(),
  command: words(500).optional(),
  args: z.array(z.string().max(1_000)).max(50).optional(),
  cwd: place.optional(),
  env: texts(120, 2_000).optional(),
  url: words(2_000).optional(),
  headers: texts(120, 2_000).optional(),
  oauthClientId: words(200).optional(),
  oauthScopes: z.array(words(200)).max(50).optional(),
  oauthPublicClient: z.boolean().optional(),
  /** What it also needs and isn't here: the names of its secret variables and headers, `token`, `address`, `arguments`. */
  needs: z.array(words(200)).max(200).optional(),
});
const trackerId = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
const Integrations = z.object({
  main: z.object({ keepInSync: z.boolean().optional() }),
  servers: z.array(Server).max(MANY),
  toolRules: z.array(z.object({ server: words(200), wireName: words(400), scope: z.enum(["aria", "tasks"]), effect: z.enum(["auto", "ask", "never"]) })).max(MANY),
  pluginFolders: z.array(place).max(MANY),
  skillFolders: z.array(place).max(MANY),
  agentFolders: z.array(place).max(MANY),
  skillsOff: z.array(words(200)).max(MANY),
  /** The configs of the trackers folder, as they are. `link`: where From link… read it. */
  trackerConfigs: z.array(z.object({ id: trackerId, text: z.string().max(MAX_CONFIG_BYTES), link: z.object({ url: words(2_048), hash: words(20) }).optional() })).max(200),
  /** The one in use; `config: null`: none. */
  tracker: z.object({ config: trackerId.nullable(), servers: z.array(words(200)).max(20).optional() }).optional(),
  /** The app ARIA signs in to a server as (D95): its client ID, never its tokens. */
  signInApps: z.array(z.object({ server: words(200), clientId: words(500), tenant: words(200).optional(), useCode: z.boolean().optional() })).max(MANY),
});

/** Only the ones you changed. */
const Prompts = z.object({
  texts: z.array(z.union([z.object({ prompt: z.enum(["conductor", "brief"]), text: words(50_000) }), z.object({ profile: words(100), text: words(4_000) })])).max(MANY),
});

/** Newest first. Without a project it's for all of them. */
const Notes = z.object({ notes: z.array(z.object({ project: project.optional(), text: words(2_000) })).max(MANY) });

const Time = z.object({
  /** Newest first. `tracker`: the one its task is of. */
  rules: z
    .array(
      z.object({
        kind: z.enum(["repo", "branch", "meeting_title", "meeting_organizer", "teams_channel", "mail_subject", "mail_recipient"]),
        project: project.optional(),
        pattern: words(300),
        matchMode: z.enum(["exact", "contains", "prefix"]).optional(),
        tracker: words(100).optional(),
        task: z.string().max(300),
        taskTitle: z.string().max(400).optional(),
        minutes: z.number().int().min(15).max(480).optional(),
        madeFrom: z.enum(["you", "correction"]),
        enabled: z.boolean(),
      }),
    )
    .max(MANY),
  routines: z.array(z.object({ name: words(120), cron: words(120), prompt: words(4_000), enabled: z.boolean() })).max(MANY),
  /** ARIA's own routines, by their id: their times and switches. */
  builtin: z.array(z.object({ id: words(100), cron: words(120), enabled: z.boolean(), runOnFirstOpen: z.boolean().optional() })).max(20),
});

export const GroupSchemas = {
  general: General,
  models: Models,
  permissions: Permissions,
  proactive: Proactive,
  integrations: Integrations,
  prompts: Prompts,
  notes: Notes,
  time: Time,
} as const satisfies Record<SettingsGroup, z.ZodType>;

export type Groups = { [G in SettingsGroup]: z.output<(typeof GroupSchemas)[G]> };

const KeyRef = z.union([
  z.object({ of: z.enum(["voice", "ntfyToken", "ntfyTopic", "pushover", "telegram", "anthropic", "openai"]) }),
  z.object({ of: z.literal("server"), server: words(200), name: words(200) }),
]);

const FileSchema = z.object({
  format: z.literal(SETTINGS_FORMAT),
  version: z.literal(SETTINGS_VERSION),
  exportedAt: z.iso.datetime(),
  from: z.object({ appVersion: words(60), edition: z.enum(["stable", "preview"]), platform: words(20), host: z.enum(["desktop", "service"]) }),
  groups: z.object(GroupSchemas).partial(),
  /** What the other ARIA has that isn't in here, or only locked: the names of its keys, never one of them. */
  missing: z.object({
    keys: z.array(KeyRef).max(MANY),
    copilotServers: z.array(words(200)).max(MANY),
    plugins: z.array(words(500)).max(MANY),
    marketplaces: z.array(words(1_000)).max(MANY),
  }),
  /** Its keys, if whoever exported it included them (seal.ts, secrets.ts). */
  keys: z.object({ salt: z.base64().min(16).max(100), sealed: z.base64().min(16) }).optional(),
});
export type SettingsFile = z.output<typeof FileSchema>;

export const originOf = (file: SettingsFile): SettingsOrigin => ({ ...file.from, exportedAt: file.exportedAt });
export const groupsOf = (file: SettingsFile): SettingsGroup[] => SETTINGS_GROUPS.filter((group) => file.groups[group] !== undefined);

export type ParsedSettings = { status: "ok"; file: SettingsFile } | { status: "invalid"; errors: string[] } | { status: "newer"; appVersion?: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads a settings file's text. What a later ARIA added to this version is left out; one with a later version isn't read at all. */
export function parseSettingsFile(text: string): ParsedSettings {
  if (Buffer.byteLength(text, "utf8") > MAX_SETTINGS_BYTES) return { status: "invalid", errors: [`the file is larger than ${MAX_SETTINGS_BYTES / 1024 / 1024} MB`] };
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return { status: "invalid", errors: ["the file isn't valid JSON"] };
  }
  if (!isRecord(raw) || raw.format !== SETTINGS_FORMAT) return { status: "invalid", errors: ["this isn't a file with ARIA's settings"] };
  if (typeof raw.version === "number" && raw.version > SETTINGS_VERSION) {
    const appVersion = isRecord(raw.from) && typeof raw.from.appVersion === "string" ? raw.from.appVersion.slice(0, 60) : undefined;
    return { status: "newer", ...(appVersion ? { appVersion } : {}) };
  }
  const parsed = FileSchema.safeParse(raw);
  if (parsed.success) return { status: "ok", file: parsed.data };
  const errors = parsed.error.issues.map((issue) => `${issue.path.map(String).join(".") || "the file"}: ${issue.message}`);
  return { status: "invalid", errors: errors.length > MAX_ERRORS ? [...errors.slice(0, MAX_ERRORS), `… and ${errors.length - MAX_ERRORS} more`] : errors };
}

/** The file's text: indented, so you can read what's in it before you give it to someone. */
export const settingsText = (file: SettingsFile): string => `${JSON.stringify(file, null, 2)}\n`;
