import { profileReference, profileReferences, type Profile } from "@aria/protocol";

/** On one line, and without what could close the block. */
const plain = (text: string) => text.replace(/[\s<>]+/g, " ").trim();

/**
 * The `<profile>` block that goes along with your message to ARIA when it chooses a worker profile with `!`
 * (docs/chat-profile-choice-plan.md, D132). The engine holds ARIA to it (`Profiles.forTask`), whatever the prompt says.
 */
export function profileNote(text: string, profiles: readonly Profile[]): string | undefined {
  const chosen = [...new Map(profileReferences(text, profiles).map((r) => [r.profile.id, r.profile])).values()];
  if (chosen.length === 0) return undefined;
  const each = chosen.map((p) => `"${plain(p.name)}" (${profileReference(p, profiles)})`);
  const line =
    chosen.length === 1
      ? `- The user chose the worker profile ${each[0]} with !: pass it as profile to start_task for a session for this message.`
      : `- The user chose the worker profiles ${each.join(" and ")} with !: pass one of them as profile to start_task for each session for this message, the one they meant for it.`;
  return ["<profile>", line, "</profile>"].join("\n");
}
