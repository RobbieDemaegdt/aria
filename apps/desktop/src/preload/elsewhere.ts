/**
 * Preload for the page of an ARIA elsewhere (docs/linux-plan.md, Phase I): only the bridge of @aria/protocol's in-app.ts, as plain messages. The
 * main process checks each one. Nothing of ARIA here is in this page: no `window.aria`, no files, no Node.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { FromPageMessage, InApp, ToPageMessage } from "@aria/protocol";
import { IN_APP_CHANNELS, KEPT_BY_THE_APP } from "../shared/in-app-channels.ts";

const app: InApp = {
  v: 1,
  say: (message: FromPageMessage) => ipcRenderer.send(IN_APP_CHANNELS.say, message),
  hear: (listener: (message: ToPageMessage) => void) => {
    const wrapped = (_event: IpcRendererEvent, message: ToPageMessage) => listener(message);
    ipcRenderer.on(IN_APP_CHANNELS.hear, wrapped);
    return () => {
      ipcRenderer.removeListener(IN_APP_CHANNELS.hear, wrapped);
    };
  },
};
contextBridge.exposeInMainWorld("ariaInApp", app);

// The page asks for its key here. It gets a word in its place, and the app puts the real one on what it sends (elsewhere/view.ts).
try {
  localStorage.setItem("aria.token", KEPT_BY_THE_APP);
} catch {
  // A page without storage (an error page): there's nothing to know there.
}
