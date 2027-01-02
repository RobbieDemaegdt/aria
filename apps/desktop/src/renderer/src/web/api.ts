/** `window.aria` for a page on another device: the same calls as in the window, and the device's own way for what needs a screen. */
import { MAX_SETTINGS_BYTES, type AriaApi, type UiState } from "@aria/protocol";
import { ariaClient } from "@aria/protocol/client";
import { isServer, onServer } from "../pc";
import type { PcConnection } from "./connection";
import { inApp } from "./in-app";

const UI_KEY = "aria.ui";
const FIRST_UI: UiState = { sidebarCollapsed: false, view: "chat" };

/** Which screen is open here. The PC's window has its own. */
function ownUi(storage: Storage): UiState {
  try {
    return { ...FIRST_UI, ...(JSON.parse(storage.getItem(UI_KEY) ?? "{}") as Partial<UiState>) };
  } catch {
    return FIRST_UI;
  }
}

/** What the page asks you itself, where the PC would open a dialog. */
export interface Asks {
  folder(title: string, list: AriaApi["listPcFolders"]): Promise<string | undefined>;
  confirm(question: string): boolean;
  /** Loads the page again: ARIA was updated while it was open, and this is the page of the version before. */
  renew(): void;
}

export function webApi(connection: PcConnection, storage: Storage, asks: Asks): AriaApi {
  const api = ariaClient({ call: (action, input) => connection.call(action, input), onEvent: (listener) => connection.onEvent(listener) });
  let version: string | undefined;
  // The browser gives a page the files you paste or drop, and never a path: they go to the PC as they are.
  delete api.getPathForFile;
  delete api.readClipboardFiles;
  const read = async (file: File): Promise<string> => {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(`${file.name} couldn't be read.`));
      reader.readAsDataURL(file);
    });
    return url.slice(url.indexOf(",") + 1);
  };
  return {
    ...api,
    getState: async () => {
      const state = await api.getState();
      if (version !== undefined && version !== state.appVersion) asks.renew();
      version = state.appVersion;
      return { ...state, ui: ownUi(storage) };
    },
    setUiState: async (patch) => storage.setItem(UI_KEY, JSON.stringify({ ...ownUi(storage), ...patch })),
    openExternal: async (raw) => {
      const url = new URL(raw);
      if (url.protocol === "https:" || url.protocol === "http:") window.open(url.toString(), "_blank", "noopener,noreferrer");
    },
    /** The device's own picker: photos, the camera and files. What you pick is on the PC once this answers. */
    pickFiles: async () => {
      const files = await pickOnDevice();
      const paths: string[] = [];
      for (const file of files) {
        if (file.size > 25 * 1024 * 1024) throw new Error(`${file.name} is larger than 25 MB.`);
        const saved = await api.savePastedAttachment!({ dataBase64: await read(file), mimeType: file.type || "application/octet-stream", fileName: file.name });
        paths.push(saved.path);
      }
      return paths;
    },
    addProjectFolder: async () => {
      const path = await asks.folder("Add a project folder or repository", api.listPcFolders);
      return path === undefined ? null : api.addPcFolder({ path });
    },
    pickProjectRoot: async () => {
      const path = await asks.folder("Select a project root folder", api.listPcFolders);
      return path === undefined ? null : api.addProjectRoot({ path });
    },
    /** A config file from this device: the PC checks its text as it checks a file you pick there. */
    importTrackerConfig: async () => {
      const [file] = await pickOnDevice({ accept: ".json,application/json" });
      if (!file) return { status: "canceled" };
      if (file.size > 256 * 1024) return { status: "invalid", errors: ["the file is larger than 256 KB"] };
      const text = await file.text();
      let result = await api.importTrackerText({ text });
      if (result.status === "exists") {
        const active = result.active ? " It's the task tracker in use: ARIA loads the new one." : "";
        if (!asks.confirm(`${result.file} is in ARIA's trackers folder already. Replace it?${active}`)) return { status: "canceled" };
        result = await api.importTrackerText({ text, replace: true });
      }
      return result.status === "exists" ? { status: "failed", error: `${result.file} is in the trackers folder already.` } : result;
    },
    /** A download, where the browser keeps those. */
    saveSettingsFile: async ({ name, text }) => {
      if (inApp()) throw new Error("ARIA's app can't save a file from an ARIA on another computer. Open that ARIA in a browser, and export there.");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      // Not at once: the browser may still be taking the file from it.
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      return {};
    },
    openSettingsFile: async () => {
      const [file] = await pickOnDevice({ accept: ".json,application/json" });
      if (!file) return null;
      if (file.size > MAX_SETTINGS_BYTES) throw new Error(`${file.name} is larger than ${MAX_SETTINGS_BYTES / 1024 / 1024} MB, so it isn't a settings file.`);
      return { name: file.name, text: await file.text() };
    },
    openCliTerminal: async () => ({ launched: false, error: isServer() ? `Run ${onServer("sign-in")} on the server, then tap Reconnect.` : "This needs the PC's own keyboard: sign in there, then tap Reconnect." }),
  };
}

function pickOnDevice({ accept }: { accept?: string } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = !accept;
    if (accept) input.accept = accept;
    input.hidden = true;
    const done = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.addEventListener("change", () => done([...(input.files ?? [])]));
    input.addEventListener("cancel", () => done([]));
    // In the page while it's open: some browsers forget one that isn't.
    document.body.append(input);
    input.click();
  });
}
