/** Where a service keeps things: systemd makes the folders, closed to everyone else, and says where they are (install/aria.service). */
import os from "node:os";
import path from "node:path";
import { editionForVersion, PRODUCT_NAMES, type AppEdition } from "@aria/protocol";
import { LAN_PORT, LAN_PREVIEW_PORT } from "@aria/core";

export interface ServiceIdentity {
  edition: AppEdition;
  /** ARIA, or ARIA Preview. */
  productName: string;
  /** The service, its folders and its command. */
  name: string;
  /** The same as the app's: only one of them can let other devices in. */
  port: number;
}

export function serviceIdentity(version: string): ServiceIdentity {
  const edition = editionForVersion(version);
  return edition === "preview"
    ? { edition, productName: PRODUCT_NAMES.preview, name: "aria-preview", port: LAN_PREVIEW_PORT }
    : { edition, productName: PRODUCT_NAMES.stable, name: "aria", port: LAN_PORT };
}

export interface Places {
  /** The folder all of it is in. The service's own, in one that's `root`'s. */
  state: string;
  /** ARIA's own: the database, the logs, the trackers. No task reads it. */
  data: string;
  /** Your repositories. */
  projects: string;
  /** The tasks' worktrees and package caches. */
  worktrees: string;
  /** The control socket (control.ts). */
  socket: string;
  /** The key that opens your keys, from systemd. */
  key: string | undefined;
}

export function places(env: NodeJS.ProcessEnv, name: string, home: string = os.homedir()): Places {
  // Started by hand, in a development run.
  const state = env.STATE_DIRECTORY || path.join(env.XDG_STATE_HOME || path.join(home, ".local", "state"), `${name}-service`);
  return {
    state,
    data: path.join(state, "data"),
    projects: path.join(state, "projects"),
    worktrees: path.join(state, "wt"),
    socket: path.join(env.RUNTIME_DIRECTORY || state, "control.sock"),
    key: env.CREDENTIALS_DIRECTORY ? path.join(env.CREDENTIALS_DIRECTORY, "aria-key") : undefined,
  };
}
