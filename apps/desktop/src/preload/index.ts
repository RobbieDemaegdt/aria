/**
 * Preload (sandboxed, CommonJS): exposes the typed `window.aria` API and nothing else. No Node APIs reach the page.
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import { CHANNELS } from "@aria/protocol/channels";
import { ariaClient } from "@aria/protocol/client";
import type { EngineEvent, AriaApi } from "@aria/protocol";

const api: AriaApi = ariaClient({
  call: (action, input) => ipcRenderer.invoke(CHANNELS[action], input),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  onEvent: (listener) => {
    const wrapped = (_event: IpcRendererEvent, payload: EngineEvent) => listener(payload);
    ipcRenderer.on(CHANNELS.event, wrapped);
    return () => {
      ipcRenderer.removeListener(CHANNELS.event, wrapped);
    };
  },
});

contextBridge.exposeInMainWorld("aria", api);
if (process.argv.includes("--aria-fake-mic")) {
  contextBridge.exposeInMainWorld("ariaTestMic", true);
}
