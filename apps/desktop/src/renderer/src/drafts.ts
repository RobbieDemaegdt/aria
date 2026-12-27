/**
 * What you were writing, kept on another device (D101): a phone's browser drops a page it hasn't shown for a while. The
 * window keeps its page, so there it's only in memory, as before.
 */
const PREFIX = "aria.draft.";

const kept = (): Storage | undefined => (typeof window !== "undefined" && window.ariaRemote ? window.localStorage : undefined);

export const readDraft = (key: string): string => kept()?.getItem(PREFIX + key) ?? "";

export function saveDraft(key: string, text: string): void {
  try {
    if (text) kept()?.setItem(PREFIX + key, text);
    else kept()?.removeItem(PREFIX + key);
  } catch {
    // No room: it's still on the screen.
  }
}
