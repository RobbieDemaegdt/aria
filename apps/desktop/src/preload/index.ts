/**
 * Preload (sandboxed, CommonJS): exposes the typed `window.aria` API and nothing else. No Node APIs reach the page.
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import { APP_SHELL_CHANNELS, CHANNELS } from "@aria/protocol/channels";
import { ariaClient } from "@aria/protocol/client";
import type { AppShell, AppShellState, AriaApi, EngineEvent } from "@aria/protocol";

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

/** The app itself, around the ARIAs it shows (docs/linux-plan.md, Phase I). */
const shell: AppShell = {
  state: () => ipcRenderer.invoke(APP_SHELL_CHANNELS.state),
  do: (action) => ipcRenderer.invoke(APP_SHELL_CHANNELS.do, action),
  onState: (listener) => {
    const wrapped = (_event: IpcRendererEvent, state: AppShellState) => listener(state);
    ipcRenderer.on(APP_SHELL_CHANNELS.changed, wrapped);
    return () => {
      ipcRenderer.removeListener(APP_SHELL_CHANNELS.changed, wrapped);
    };
  },
  onCloseQuick: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on(APP_SHELL_CHANNELS.closeQuick, wrapped);
    return () => {
      ipcRenderer.removeListener(APP_SHELL_CHANNELS.closeQuick, wrapped);
    };
  },
};
contextBridge.exposeInMainWorld("ariaApp", shell);
if (process.argv.includes("--aria-fake-mic")) {
  contextBridge.exposeInMainWorld("ariaTestMic", true);
}
