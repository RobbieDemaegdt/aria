/** What ARIA does where there's no screen (core's `Shell`): it says what to do instead. Your devices have their own way for most of it (D110). */
import type { Shell } from "@aria/core";

export function serviceShell(command: string): Shell {
  const elsewhere = (what: string) => new Error(`This server has no screen to ${what}. Do it in ARIA on one of your devices.`);
  return {
    pickFolder: async () => {
      throw elsewhere("pick a folder on");
    },
    pickFiles: async () => {
      throw elsewhere("pick files on");
    },
    readClipboardFiles: async () => [],
    openExternal: () => {
      throw elsewhere("open a page on");
    },
    openSignInPage: () => {
      // It would send your browser back to this server's own `localhost`, which your device isn't on (the plan's Phase G).
      throw new Error("ARIA can't sign in to this server from another device yet. Use a token for it, or its sign-in with a code.");
    },
    openInEditor: async (folder) => {
      throw new Error(`The task's folder on the server is ${folder}`);
    },
    openFolder: async (_kind, folder) => {
      throw new Error(`On the server it's ${folder}`);
    },
    openCliTerminal: () => ({ launched: false, error: `Run this on the server: sudo ${command} sign-in` }),
    setKeyStore: async () => {
      throw new Error("On a server systemd keeps ARIA's key.");
    },
    importTrackerConfig: async () => {
      throw elsewhere("pick a file on");
    },
    saveCertificate: async () => {
      throw new Error(`Run this on the server: sudo ${command} certificate <file>`);
    },
  };
}
