/** What the app itself is doing, around the ARIAs it shows (protocol's app-shell.ts). Only in the app's own window: `window.ariaApp`. */
import { HERE_NAME, type AppAction, type AppShellState } from "@aria/protocol";
import { useCallback, useState, useSyncExternalStore } from "react";
import { useAria } from "../store";

let state: AppShellState | undefined;
const listeners = new Set<() => void>();
const set = (next: AppShellState) => {
  state = next;
  // The quick prompt says which ARIA it goes to, once there's more than one.
  useAria.setState({ where: next.elsewhere.length > 0 ? HERE_NAME : undefined });
  for (const listener of listeners) listener();
};

/** Once, when the window opens. */
export function watchApp(): void {
  const app = window.ariaApp;
  if (!app) return;
  app.onState(set);
  app.onCloseQuick(() => useAria.getState().closeQuickPrompt());
  void app.state().then((now) => {
    if (!state) set(now);
  });
  let open = false;
  useAria.subscribe(({ quickPromptOpen }) => {
    if (quickPromptOpen !== open) tell({ do: "quick", open: (open = quickPromptOpen) });
  });
}

export const useShell = (): AppShellState | undefined =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );

/** Asks the app for something. Why it didn't happen, in words for you. */
export async function ask(action: AppAction): Promise<string | null> {
  try {
    return (await window.ariaApp?.do(action)) ?? null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
export const tell = (action: AppAction): void => void ask(action);

/** For a button: what went wrong last, and whether it's at work. */
export function useAsk() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (action: AppAction) => {
    setBusy(true);
    setError(null);
    const failed = await ask(action);
    setError(failed);
    setBusy(false);
    return failed === null;
  }, []);
  return { busy, error, run };
}
