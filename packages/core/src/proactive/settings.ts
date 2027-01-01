/** Customize › Proactive's settings (docs/proactive-plan.md), kept as one JSON value in `settings`. */
import { randomUUID } from "node:crypto";
import { AiRulesSchema, GitHubRulesSchema, LimitSettingsSchema, MailRulesSchema, PlanSettingsSchema, SetProactiveInput, type ProactiveLimits, type ProactivePlanSettings, type FilterRule, type ProactiveSettings } from "@aria/protocol";
import type { z } from "zod";
import type { Store } from "../store/store.ts";

const KEY = "proactive.settings";

export const newRuleId = (): string => `rule-${randomUUID().slice(0, 8)}`;

/** GitHub's starter rules, in preview until you turn each one on (D100). */
export const starterInboxRules = (): FilterRule[] => [
  { id: "starter-merged", enabled: true, live: false, outcome: "read", conditions: [{ field: "reason", value: "subscribed" }, { field: "state", value: "done" }] },
  { id: "starter-green-ci", enabled: true, live: false, outcome: "read", conditions: [{ field: "reason", value: "ci_activity" }, { field: "title", value: "succeeded" }] },
  { id: "starter-bots", enabled: true, live: false, outcome: "read", conditions: [{ field: "reason", value: "subscribed" }, { field: "bot", value: "yes" }] },
];

/** Whoever starts ARIA for the first time, or updates from before 0.6: nothing here spends credits by itself until it's turned on (D114). */
export const defaultProactiveSettings = (): ProactiveSettings => ({
  enabled: true,
  mail: { addresses: [], rules: [], aiRules: [], autoDraft: false, writingNotes: "" },
  github: { sort: true, rules: starterInboxRules(), aiRules: [] },
  plans: { mode: "manual", statuses: [], types: [], dailyLimit: 5, projects: [] },
  limits: { creditsPerDay: 10, hours: { from: "07:00", to: "19:00", workdaysOnly: true } },
});

/** The stored part with the changes; `null` takes an optional one away. */
function mergePlans(current: ProactivePlanSettings, patch: z.infer<typeof PlanSettingsSchema> | undefined): ProactivePlanSettings {
  if (!patch) return current;
  const { profileId, ...rest } = patch;
  const next = { ...current, ...definedOnly(rest) } as ProactivePlanSettings;
  if (profileId === null) delete next.profileId;
  else if (profileId !== undefined) next.profileId = profileId;
  return next;
}

function mergeLimits(current: ProactiveLimits, patch: z.infer<typeof LimitSettingsSchema> | undefined): ProactiveLimits {
  if (!patch) return current;
  const next = { ...current, ...(patch.creditsPerDay !== undefined ? { creditsPerDay: patch.creditsPerDay } : {}) };
  if (patch.hours === null) delete next.hours;
  else if (patch.hours !== undefined) next.hours = patch.hours;
  return next;
}

const definedOnly = <T extends object>(value: T): Partial<T> => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;

/**
 * A rule marks notifications as read by itself only once you turned on exactly that rule: a new one, or one whose
 * conditions changed, starts in preview again.
 */
export function previewNewRules(next: readonly FilterRule[], current: readonly FilterRule[]): FilterRule[] {
  const before = new Map(current.map((r) => [r.id, r]));
  const same = (a: FilterRule, b: FilterRule | undefined) => b !== undefined && a.outcome === b.outcome && JSON.stringify(a.conditions) === JSON.stringify(b.conditions);
  return next.map((rule) => {
    if (rule.outcome !== "read") {
      const { live: _live, ...rest } = rule;
      return rest;
    }
    return { ...rule, live: rule.live === true && same(rule, before.get(rule.id)) };
  });
}

/**
 * The VIP and ignored senders of before the rules (0.5.3 and older), as hard rules. Ignored came before VIP there, so it
 * does here; each "ignored" entry also matched subjects.
 */
export function rulesFromSenderLists(vips: unknown, ignored: unknown): FilterRule[] {
  const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim().slice(0, 200)) : []);
  const rule = (field: string, value: string, outcome: FilterRule["outcome"]): FilterRule => ({ id: newRuleId(), enabled: true, conditions: [{ field, value }], outcome });
  return [...list(ignored).map((v) => rule("from_or_subject", v, "hide")), ...list(vips).map((v) => rule("from", v, "urgent"))];
}

/** A stored part that no longer fits is left out, never the whole settings. */
const parsed = <T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown, fallback: T): T => {
  const result = schema.safeParse(value);
  return result.success ? result.data : fallback;
};

export function readProactiveSettings(db: Store): ProactiveSettings {
  const defaults = defaultProactiveSettings();
  const stored = db.getSetting<{ mail?: Partial<ProactiveSettings["mail"]>; github?: Partial<ProactiveSettings["github"]>; enabled?: boolean; plans?: unknown; limits?: { hours?: unknown } }>(KEY);
  if (!stored) {
    const before = db.getSetting<{ outlookVipSenders?: unknown; outlookIgnoreSenders?: unknown }>("attention.settings");
    defaults.mail.rules = rulesFromSenderLists(before?.outlookVipSenders, before?.outlookIgnoreSenders);
    // Written once, so the rules keep their ids and an old list isn't read again after you delete its rules.
    db.setSetting(KEY, defaults);
    return defaults;
  }
  const limits = stored.limits ? mergeLimits(defaults.limits, parsed(LimitSettingsSchema, stored.limits, {})) : defaults.limits;
  // No hours stored: any time, as you set it.
  if (stored.limits && stored.limits.hours === undefined) delete limits.hours;
  return {
    enabled: stored.enabled !== false,
    plans: mergePlans(defaults.plans, parsed(PlanSettingsSchema, stored.plans ?? {}, {})),
    limits,
    mail: {
      addresses: Array.isArray(stored.mail?.addresses) ? stored.mail.addresses.filter((a) => typeof a === "string") : [],
      rules: parsed(MailRulesSchema, stored.mail?.rules, []),
      aiRules: parsed(AiRulesSchema, stored.mail?.aiRules, []),
      autoDraft: stored.mail?.autoDraft === true,
      writingNotes: typeof stored.mail?.writingNotes === "string" ? stored.mail.writingNotes : "",
    },
    github: stored.github
      ? { sort: stored.github.sort !== false, rules: parsed(GitHubRulesSchema, stored.github.rules, []), aiRules: parsed(AiRulesSchema, stored.github.aiRules, []) }
      : defaults.github,
  };
}

export function patchProactiveSettings(db: Store, input: SetProactiveInput): ProactiveSettings {
  const patch = SetProactiveInput.parse(input);
  const current = readProactiveSettings(db);
  const next: ProactiveSettings = {
    enabled: patch.enabled ?? current.enabled,
    plans: mergePlans(current.plans, patch.plans),
    limits: mergeLimits(current.limits, patch.limits),
    mail: {
      addresses: patch.mail?.addresses ? [...new Set(patch.mail.addresses)] : current.mail.addresses,
      rules: patch.mail?.rules ?? current.mail.rules,
      aiRules: patch.mail?.aiRules ?? current.mail.aiRules,
      autoDraft: patch.mail?.autoDraft ?? current.mail.autoDraft,
      writingNotes: patch.mail?.writingNotes ?? current.mail.writingNotes,
    },
    github: {
      sort: patch.github?.sort ?? current.github.sort,
      rules: patch.github?.rules ? previewNewRules(patch.github.rules as FilterRule[], current.github.rules) : current.github.rules,
      aiRules: patch.github?.aiRules ?? current.github.aiRules,
    },
  };
  db.setSetting(KEY, next);
  return next;
}
