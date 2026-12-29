/**
 * Who the app is to the OS: the name of its data folder, shortcuts and installer, and the id Windows keys its notifications,
 * login item and install on. Written once here. There are two apps (D94): ARIA, built from a release, and ARIA Preview,
 * built from a pre-release (`0.5.0-beta.1`). ARIA Preview installs next to ARIA, with a name, an id, a data folder and
 * worktrees of its own, so a preview never touches ARIA, which stays there to fall back to. `electron-builder.yml` and
 * `electron-builder.preview.yml` repeat the names and ids, and a unit test holds them together. Pure (no Electron), so a
 * test can use it.
 */
import path from "node:path";
import { editionForVersion, PRODUCT_NAMES, type AppEdition } from "@aria/protocol";

export const PRODUCT_NAME = PRODUCT_NAMES.stable;
export const APP_ID = "dev.aria.desktop";
export const PREVIEW_PRODUCT_NAME = PRODUCT_NAMES.preview;
export const PREVIEW_APP_ID = "dev.aria.desktop.preview";

export interface AppIdentity {
  edition: AppEdition;
  /** The window, the tray, the Start menu entry and the data folder (`<appData>\<product name>`). */
  productName: string;
  /** What Windows keys the install, the notifications and the login item on. */
  appId: string;
  /** Update now's download folder, under the temp folder: one per app, since each deletes the installers in its own. */
  downloadFolder: string;
  /** Where other devices on the network reach it (D109): fixed, and one per app, so both can run. */
  lanPort: number;
  /**
   * What a Linux desktop knows it by: the name of its menu entry without `.desktop`, the class of its windows and the name its autostart
   * entry has. It has to be of this form, or newer desktops don't let it have a hotkey.
   */
  linuxId: string;
  /** The Linux package, its program and its icon. */
  linuxName: string;
}

/** Which app a build of `version` is (D94): a pre-release is ARIA Preview, anything else ARIA. */
export function appIdentity(version: string): AppIdentity {
  const edition = editionForVersion(version);
  return edition === "preview"
    ? { edition, productName: PREVIEW_PRODUCT_NAME, appId: PREVIEW_APP_ID, downloadFolder: "ARIA-Preview-update", lanPort: 47_801, linuxId: "dev.aria.ARIAPreview", linuxName: "aria-preview-desktop" }
    : { edition, productName: PRODUCT_NAME, appId: APP_ID, downloadFolder: "ARIA-update", lanPort: 47_800, linuxId: "dev.aria.ARIA", linuxName: "aria-desktop" };
}

/**
 * Where the app keeps everything it stores, for every start: `<appData>\<product name>`, never a folder Electron picks by itself.
 * Two development switches move it (a packaged build has dropped both, `dropDevSwitches`): ARIA_DATA_DIR names the data
 * folder itself (the UI tests), and ARIA_APPDATA_DIR stands in for the system's per-user data folder, so a test can run the
 * real naming rule and see which folders appear under it.
 */
export function userDataDir(appData: string, productName: string, env: NodeJS.ProcessEnv): string {
  if (!productName || productName === "." || productName === ".." || /[\\/:*?"<>|]/.test(productName)) {
    throw new Error(`"${productName}" can't be the name of a data folder.`);
  }
  if (env.ARIA_DATA_DIR) return path.resolve(env.ARIA_DATA_DIR);
  const root = env.ARIA_APPDATA_DIR ? path.resolve(env.ARIA_APPDATA_DIR) : appData;
  return path.join(root, productName);
}
