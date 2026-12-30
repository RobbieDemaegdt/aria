/** Tells systemd how ARIA is. Node can't write to its socket itself, so `systemd-notify` does, which every system with systemd has. */
import { execFile } from "node:child_process";

export function tellSystemd(env: NodeJS.ProcessEnv, ...said: string[]): Promise<void> {
  if (!env.NOTIFY_SOCKET) return Promise.resolve();
  return new Promise((resolve) => {
    execFile("systemd-notify", said, { timeout: 5_000 }, (error) => {
      if (error) console.warn(`ARIA couldn't tell systemd how it is: ${error.message}`);
      resolve();
    });
  });
}
