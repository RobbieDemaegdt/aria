/** What this device says aloud: its own choice, since the PC may be in another room (D110). */
import type { AttentionSettings } from "@aria/protocol";

export type SpeakHere = NonNullable<AttentionSettings["spokenAnnouncements"]>;
const KEY = "aria.speak";

export function speakHere(): SpeakHere {
  const kept = globalThis.localStorage?.getItem(KEY);
  return kept === "blocking" || kept === "all" ? kept : "off";
}

export const setSpeakHere = (value: SpeakHere): void => localStorage.setItem(KEY, value);

export const isSaidHere = (priority: "blocking" | "milestone", choice = speakHere()): boolean => choice === "all" || (choice === "blocking" && priority === "blocking");
