/**
 * A task's folder on a server, in VS Code on this device, over SSH (docs/linux-plan.md, Phase G). What SSH calls the server is this
 * device's own business (its `~/.ssh/config`), so it's kept here and ARIA never hears it.
 */
import { useSyncExternalStore } from "react";

const KEY = "aria.ssh";
const watching = new Set<() => void>();

/** A host, with a user before it or not. Nothing that `ssh` could take for one of its options. */
export const isSshName = (name: string): boolean => /^(?:[a-z0-9_][\w.-]*@)?[a-z0-9][\w.-]*$/i.test(name) && name.length <= 200;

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

/** VS Code's own link to a folder over SSH. It takes one that ends in `:12` for a file at a line, so a colon goes as `%3A`. */
export const editorLink = (name: string, folder: string): string => `vscode://vscode-remote/ssh-remote+${name}${folder.split("/").map(encodeURIComponent).join("/")}`;
