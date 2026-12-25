/** Customize › Proactive's settings (docs/proactive-plan.md), kept as one JSON value in `settings`. */
import { randomUUID } from "node:crypto";
import { AiRulesSchema, MailRulesSchema, SetProactiveInput, type FilterRule, type ProactiveSettings } from "@aria/protocol";
import type { Store } from "../store/store.ts";

const KEY = "proactive.settings";

export const newRuleId = (): string => `rule-${randomUUID().slice(0, 8)}`;

export const defaultProactiveSettings = (): ProactiveSettings => ({ mail: { addresses: [], rules: [], aiRules: [] } });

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
  const stored = db.getSetting<{ mail?: Partial<ProactiveSettings["mail"]> }>(KEY);
  if (!stored) {
    const before = db.getSetting<{ outlookVipSenders?: unknown; outlookIgnoreSenders?: unknown }>("attention.settings");
    defaults.mail.rules = rulesFromSenderLists(before?.outlookVipSenders, before?.outlookIgnoreSenders);
    // Written once, so the rules keep their ids and an old list isn't read again after you delete its rules.
    db.setSetting(KEY, defaults);
    return defaults;
  }
  return {
    mail: {
      addresses: Array.isArray(stored.mail?.addresses) ? stored.mail.addresses.filter((a) => typeof a === "string") : [],
      rules: parsed(MailRulesSchema, stored.mail?.rules, []),
      aiRules: parsed(AiRulesSchema, stored.mail?.aiRules, []),
    },
  };
}

export function patchProactiveSettings(db: Store, input: SetProactiveInput): ProactiveSettings {
  const patch = SetProactiveInput.parse(input);
  const current = readProactiveSettings(db);
  const next: ProactiveSettings = {
    mail: {
      addresses: patch.mail?.addresses ? [...new Set(patch.mail.addresses)] : current.mail.addresses,
      rules: patch.mail?.rules ?? current.mail.rules,
      aiRules: patch.mail?.aiRules ?? current.mail.aiRules,
    },
  };
  db.setSetting(KEY, next);
  return next;
}
