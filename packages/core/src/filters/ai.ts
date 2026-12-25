/**
 * The AI rules (docs/proactive-plan.md, Part 1): what a tool-free session is told, and how its answer is read. The items
 * are other people's words, so they go in as data that can't close the tag around it.
 */
import { createHash } from "node:crypto";
import type { AiFilterRule } from "@aria/protocol";

/** JSON for a prompt's `<untrusted_data>`: `<` is written as an escape, so no text in it can end the block. */
export const untrustedJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

export const enabledTexts = (rules: readonly AiFilterRule[]): string[] => rules.filter((r) => r.enabled).map((r) => r.text.trim()).filter(Boolean);

/** Your sentences, numbered, for the session's instructions. */
export function aiRulesPrompt(rules: readonly AiFilterRule[]): string {
  const texts = enabledTexts(rules);
  if (texts.length === 0) return "";
  return ["The user's own rules. They come before your judgement:", ...texts.map((text, i) => `${i + 1}. ${text}`)].join("\n");
}

/** Changes when an answer the model gave no longer holds: its rules, or who you are, changed. */
export function aiRulesKey(rules: readonly AiFilterRule[], addresses: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify([enabledTexts(rules), [...addresses].sort()])).digest("hex").slice(0, 16);
}
