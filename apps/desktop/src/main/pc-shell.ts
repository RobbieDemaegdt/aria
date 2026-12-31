/**
 * What ARIA does on this PC's own screen (core's `Shell`): its dialogs, its clipboard, its browser and its folders. Under
 * the test hooks nothing opens: what would have is recorded.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findCopilotCli, findGh, howToInstall, MAX_CONFIG_BYTES, type AriaEngine, type Shell } from "@aria/core";
import { MAX_SETTINGS_BYTES, type ResolvedAttachment, type SettingsText, type TrackerImportResult } from "@aria/protocol";
import { app, clipboard, dialog, shell, type BrowserWindow } from "electron";
import type { KeyStore } from "./linux/key-store.ts";
import { openTerminal } from "./linux/programs.ts";
import { saveBeside } from "./save-file.ts";

export interface PcShellDeps {
  engine: AriaEngine;
  /** The window a dialog belongs to. */
  window(): BrowserWindow;
  openExternal(url: string): void;
  openSignInPage(url: string): void;
  /** Where your keys are kept, on Linux. */
  keys?: Pick<KeyStore, "unlock" | "useFile" | "useKeyring"> | undefined;
  /** The part of the test hooks (index.ts, `E2EHooks`) that's about this. */
  hooks?: { opened: string[]; trackerImportFile?: string; trackerReplace?: boolean; settingsFile?: string } | undefined;
}

export function pcShell(deps: PcShellDeps): Shell {
  const { engine, window, hooks } = deps;
  return {
    openExternal: deps.openExternal,
    openSignInPage: deps.openSignInPage,
    importTrackerConfig: () => importTrackerConfig(deps),
    saveSettings: (file) => saveSettings(deps, file),
    openSettings: () => openSettings(deps),
    readClipboardFiles: () => readClipboardFiles(engine),
    async pickFolder(title) {
      const result = await dialog.showOpenDialog(window(), { title, properties: ["openDirectory"] });
      return result.canceled ? undefined : result.filePaths[0];
    },
    async pickFiles(title) {
      const result = await dialog.showOpenDialog(window(), { title, properties: ["openFile", "multiSelections"] });
      return result.canceled ? [] : result.filePaths;
    },
    async openInEditor(folder) {
      // VS Code's own link opens the task's worktree folder; nothing goes through a shell.
      await shell.openExternal(`vscode://file${pathToFileURL(folder).pathname}`).catch(() => shell.openPath(folder));
    },
    async openFolder(kind, folder) {
      if (hooks) {
        hooks.opened.push(`${kind}:${folder}`);
        return {};
      }
      mkdirSync(folder, { recursive: true });
      await shell.openPath(folder);
      return {};
    },
    async saveCertificate(certificate) {
      const file = saveBeside(app.getPath("downloads"), "aria-ca.crt", certificate);
      if (hooks) hooks.opened.push(`file:${file}`);
      else shell.showItemInFolder(file);
      return { file };
    },
    async setKeyStore(to) {
      const { keys } = deps;
      if (!keys) throw new Error("This system always has a place for your keys.");
      if (to === "unlock") await keys.unlock();
      else if (to === "file") keys.useFile();
      else await keys.useKeyring();
    },
    openCliTerminal(target) {
      if (hooks) {
        hooks.opened.push(`terminal:${target}`);
        return { launched: true };
      }
      try {
        if (process.platform === "win32") {
          const title = target === "copilot" ? "Copilot CLI Sign-In" : "GitHub CLI Sign-In";
          const cmd = target === "copilot" ? "copilot" : "gh auth login";
          const child = spawn("cmd.exe", ["/c", "start", title, "cmd.exe", "/k", cmd], {
            detached: true,
            stdio: "ignore",
            windowsHide: false,
          });
          child.unref();
          return { launched: true };
        }
        if (process.platform === "linux") {
          const program = target === "copilot" ? copilotCli() : findGh(process.env)[0];
          if (!program) {
            const name = target === "copilot" ? "GitHub Copilot CLI" : "GitHub CLI";
            return { launched: false, error: `${name} isn't installed. Install it first (${howToInstall(target === "copilot" ? "copilot" : "gh").replaceAll("`", "")}), then try again.` };
          }
          if (openTerminal(target === "copilot" ? [program] : [program, "auth", "login"])) return { launched: true };
        }
        return {
          launched: false,
          error: `Run "${target === "copilot" ? "copilot" : "gh auth login"}" in your terminal, then click Reconnect.`,
        };
      } catch (error) {
        return {
          launched: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}

/** Copilot's CLI, which signs in. The runtime ARIA brings can't: it takes no commands. */
function copilotCli(): string | undefined {
  const found = findCopilotCli();
  return found && path.basename(found) === "copilot" ? found : undefined;
}

async function readClipboardFiles(engine: AriaEngine): Promise<ResolvedAttachment[]> {
  const results: ResolvedAttachment[] = [];
  const items = await clipboard.read();
  for (const item of items) {
    if (item.types.includes("text/uri-list")) {
      const uriBlob = await item.getType("text/uri-list");
      if ("text" in uriBlob && typeof uriBlob.text === "function") {
        const text = await uriBlob.text();
        const paths: string[] = [];
        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          if (trimmed.toLowerCase().startsWith("file://")) {
            try {
              paths.push(fileURLToPath(trimmed));
            } catch {
              // Ignore malformed file URIs.
            }
          }
        }
        if (paths.length > 0) {
          results.push(...engine.resolveFilePaths(paths));
          continue;
        }
      }
    }
    const hasPlainText = item.types.includes("text/plain");
    const imgType = item.types.find((t) => t.toLowerCase().startsWith("image/"));
    if (imgType && !hasPlainText) {
      const blob = await item.getType(imgType);
      if ("arrayBuffer" in blob && typeof blob.arrayBuffer === "function") {
        const buffer = Buffer.from(await blob.arrayBuffer());
        if (buffer.byteLength > 0) {
          results.push(engine.savePastedAttachment({ dataBase64: buffer.toString("base64"), mimeType: imgType }));
        }
      }
    }
  }
  return results;
}

const SETTINGS_FILES = [{ name: "ARIA settings (JSON)", extensions: ["json"] }];

/** Export… (Customize › Data): where you say. Only you may read it: it can hold your notes, and your keys, locked. */
async function saveSettings({ window, hooks }: PcShellDeps, { name, text }: SettingsText): Promise<{ file: string } | null> {
  let file = hooks?.settingsFile;
  if (!hooks) {
    const picked = await dialog.showSaveDialog(window(), { title: "Export your settings", defaultPath: path.join(app.getPath("downloads"), name), filters: SETTINGS_FILES });
    file = picked.canceled ? undefined : picked.filePath;
  }
  if (!file) return null;
  writeFileSync(file, text, { mode: 0o600 });
  return { file };
}

/** Import… (Customize › Data): the file you pick, as text. What's in it is the engine's to check. */
async function openSettings({ window, hooks }: PcShellDeps): Promise<SettingsText | null> {
  let file = hooks?.settingsFile;
  if (!hooks) {
    const picked = await dialog.showOpenDialog(window(), { title: "Import settings", properties: ["openFile"], filters: SETTINGS_FILES });
    file = picked.canceled ? undefined : picked.filePaths[0];
  }
  if (!file) return null;
  if (statSync(file).size > MAX_SETTINGS_BYTES) throw new Error(`${path.basename(file)} is larger than ${MAX_SETTINGS_BYTES / 1024 / 1024} MB, so it isn't a settings file.`);
  return { name: path.basename(file), text: readFileSync(file, "utf8") };
}

/**
 * Import config… (Customize › Integrations): the file dialog is here, the checking and the copy are the engine's. The
 * picked file is read as text (at most 256 KB); when the trackers folder has one with that name already, the question
 * "replace it?" is a message box (the hooks answer it for a test).
 */
async function importTrackerConfig({ engine, window, hooks }: PcShellDeps): Promise<TrackerImportResult> {
  let file: string | undefined = hooks?.trackerImportFile;
  if (!hooks) {
    const picked = await dialog.showOpenDialog(window(), {
      title: "Import a task tracker config",
      properties: ["openFile"],
      filters: [{ name: "Task tracker config (JSON)", extensions: ["json"] }],
    });
    file = picked.canceled ? undefined : picked.filePaths[0];
  }
  if (!file) return { status: "canceled" };
  let text: string;
  try {
    if (statSync(file).size > MAX_CONFIG_BYTES) return { status: "invalid", errors: [`the file is larger than ${MAX_CONFIG_BYTES / 1024} KB`] };
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { status: "failed", error: `ARIA couldn't read that file: ${error instanceof Error ? error.message : String(error)}` };
  }
  let result = engine.importTrackerConfig(text);
  if (result.status === "exists") {
    const known = result.existingHash ? ` (${result.existingHash})` : "";
    const replace = hooks
      ? hooks.trackerReplace !== false
      : (
          await dialog.showMessageBox(window(), {
            type: "question",
            title: "Replace the config?",
            message: `${result.file} is in ARIA's trackers folder already${known}.`,
            detail: `Replace it with the file you picked (${result.hash})?${result.active ? " It is the task tracker in use: ARIA loads the new one." : ""}`,
            buttons: ["Replace", "Cancel"],
            defaultId: 1,
            cancelId: 1,
          })
        ).response === 0;
    if (!replace) return { status: "canceled" };
    result = engine.importTrackerConfig(text, { replace: true });
  }
  return result.status === "exists" ? { status: "failed", error: `${result.file} is in the trackers folder already.` } : result;
}
