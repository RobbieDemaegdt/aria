/** `window.aria` for a page on another device: the same calls as in the window, and the device's own way for what needs a screen. */
import type { AriaApi, UiState } from "@aria/protocol";
import { ariaClient } from "@aria/protocol/client";
import type { PcConnection } from "./connection";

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

const atThePc = (what: string) => async (): Promise<never> => {
  throw new Error(`${what} on the PC.`);
};

export function webApi(connection: PcConnection, storage: Storage): AriaApi {
  const api = ariaClient({ call: (action, input) => connection.call(action, input), onEvent: (listener) => connection.onEvent(listener) });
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
    getState: async () => ({ ...(await api.getState()), ui: ownUi(storage) }),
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
    addProjectFolder: atThePc("Add a folder"),
    pickProjectRoot: atThePc("Pick a folder"),
    importTrackerConfig: atThePc("Import a config file"),
  };
}

function pickOnDevice(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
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
