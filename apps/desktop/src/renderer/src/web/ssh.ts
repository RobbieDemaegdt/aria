/**
 * A task's folder on a server, in VS Code on this device, over SSH (docs/linux-plan.md, Phase G). What SSH calls the server is this
 * device's own business (its `~/.ssh/config`), so it's kept here and ARIA never hears it.
 */
import { isSshName } from "@aria/protocol";
import { useSyncExternalStore } from "react";

const KEY = "aria.ssh";
const watching = new Set<() => void>();

function sshName(): string | null {
  const name = globalThis.localStorage?.getItem(KEY) ?? null;
  return name && isSshName(name) ? name : null;
}

export function setSshName(name: string): void {
  if (name) localStorage.setItem(KEY, name);
  else localStorage.removeItem(KEY);
  for (const tell of watching) tell();
}

export const useSshName = (): string | null =>
  useSyncExternalStore(
    (tell) => {
      watching.add(tell);
      return () => watching.delete(tell);
    },
    sshName,
    () => null,
  );
