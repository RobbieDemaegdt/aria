/**
 * The system prompt and environment of a conversation on ARIA's own runtime. A provider's thinking is bound to
 * everything sent before it, the system prompt included: Anthropic refuses a conversation whose earlier parts changed
 * (preserved thinking). So a conversation (D105) keeps sending the ones it started with, and what's new since (another day, a
 * memory you saved) is said after your message (`ModelMessage.update`).
 *
 * What's gone from the prompt (a memory you forgot, a changed line of the template) can't be taken back by saying
 * something more, and mustn't keep being sent: then the conversation starts again from the prompt as it is now, and the
 * provider drops the thinking that was bound to the old one (anthropic.ts, `drop_block`).
 */

export interface PromptTexts {
  system: string;
  environment: string;
}

export interface SessionPrefix extends PromptTexts {
  /** What the model was last told they are. */
  latest: PromptTexts;
}

export interface NextPrefix {
  prefix: SessionPrefix;
  /** Said after your message: what's new since the model was last told. */
  update?: string;
  /** The prompt starts again as it is now: what earlier messages said about it goes. */
  restarted: boolean;
}

/** The lines `now` has on top of `before`, in order; undefined when a line of `before` is gone or changed. */
export function addedLines(before: string, now: string): string[] | undefined {
  const old = before.split("\n");
  const added: string[] = [];
  let next = 0;
  for (const line of now.split("\n")) {
    if (next < old.length && line === old[next]) next++;
    else added.push(line);
  }
  return next === old.length ? added : undefined;
}

/** What the next turn sends, from what the conversation has sent so far (none yet: it starts with what's current). */
export function nextPrefix(prefix: SessionPrefix | undefined, current: PromptTexts): NextPrefix {
  const start = { prefix: { ...current, latest: { ...current } }, restarted: false };
  if (!prefix) return start;
  const added = addedLines(prefix.latest.system, current.system);
  if (!added) return { ...start, restarted: true };
  const updates: string[] = [];
  const lines = added.join("\n").trim();
  if (lines) updates.push(`These lines were added to your instructions since this conversation started. They apply from now on:\n\n${lines}`);
  if (current.environment !== prefix.latest.environment) updates.push(`The environment changed. This replaces the one given earlier:\n\n${current.environment}`);
  return {
    prefix: { system: prefix.system, environment: prefix.environment, latest: { ...current } },
    ...(updates.length ? { update: updates.join("\n\n") } : {}),
    restarted: false,
  };
}
