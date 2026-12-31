/**
 * The app itself, around the ARIAs it shows (docs/linux-plan.md, "The app on another ARIA"): this computer's own, if it runs one, and those
 * elsewhere. Its window asks its main process for this, next to the actions of ARIA here (`AriaApi`), and no page of another ARIA can.
 */
import { z } from "zod";
import type { AppEdition, KeyStoreState, OutlookOpenIn, UpdateStatus } from "./index.ts";

/** This computer's own ARIA, where another one has its id. */
export const HERE = "here";
/** What it's called next to others. */
export const HERE_NAME = "This PC";

/** The strip with an icon for each ARIA, in pixels: the window draws it, and the page of an ARIA elsewhere lies next to it. */
export const STRIP_WIDTH = 56;

/** How it is with an ARIA elsewhere. */
export type ElsewhereLink =
  | "connecting"
  | "open"
  /** It doesn't answer: it's off, or on another network. The app keeps trying. */
  | "away"
  /** Something answers there that isn't the ARIA you added. */
  | "stranger"
  /** It doesn't know this app anymore: you removed it there, or didn't use it for 90 days. */
  | "removed"
  /** The keyring is locked, so the app can't reach its key to it. */
  | "locked";

export interface ElsewhereAria {
  id: string;
  /** What you call it. */
  name: string;
  address: string;
  link: ElsewhereLink;
  needsYou: number;
  /** What SSH calls that computer here, for a task's folder in VS Code. */
  ssh?: string;
  /** Its page may use this computer's microphone. */
  microphone: boolean;
}

/** Adding one, step by step. */
export type Adding =
  | { step: "looking"; address: string }
  /** Without a fingerprint in the link you compare it yourself. */
  | { step: "compare"; address: string; name: string; fingerprint: string }
  /** It asks there whether to let this app in. Both show the digits. */
  | { step: "waiting"; address: string; name: string; digits: string }
  | { step: "failed"; error: string };

/** What the app does itself when no ARIA runs here to do it. With one, these are ARIA's own settings. */
export interface AppDesktop {
  startAtLogin: boolean;
  startMinimized: boolean;
  quickPromptHotkey: boolean;
  /** Closing the window on a desktop without a tray (Linux). Null: it asks. */
  closeWithoutTray: "keep" | "quit" | null;
  autoUpdateCheck: boolean;
  /** Where an email opens, on Windows (D127). */
  outlookOpenIn: OutlookOpenIn;
}

/** What the window shows next to an ARIA. */
export type AppPanel = { show: "add" } | { show: "app" } | { show: "ssh"; id: string };

export interface AppShellState {
  productName: string;
  version: string;
  edition: AppEdition;
  /** The first start: nothing runs until you chose. */
  first: boolean;
  /** `ending`: it's turned off once its tasks are done. */
  here: { on: boolean; ending: boolean; tasks: number };
  selected: string;
  elsewhere: ElsewhereAria[];
  panel?: AppPanel;
  adding?: Adding;
  /** ARIA runs as a service on this computer (Linux), by its command. */
  service?: { command: string; address?: string };
  /** Only without an ARIA here. */
  desktop?: AppDesktop;
  keys?: KeyStoreState;
  update?: { version: string; status: UpdateStatus; canInstall: boolean };
}

const id = z.string().min(1).max(100);
export const AppAction = z.discriminatedUnion("do", [
  z.object({ do: z.literal("select"), id }),
  z.object({ do: z.literal("panel"), panel: z.discriminatedUnion("show", [z.object({ show: z.literal("add") }), z.object({ show: z.literal("app") }), z.object({ show: z.literal("ssh"), id })]).optional() }),
  /** What you pasted: a link for the app, or for a phone, or only an address. The code then comes on its own. */
  z.object({ do: z.literal("add"), link: z.string().trim().min(1).max(500), code: z.string().trim().max(100).optional() }),
  z.object({ do: z.literal("same") }),
  z.object({ do: z.literal("stopAdding") }),
  z.object({ do: z.literal("retry"), id }),
  z.object({ do: z.literal("rename"), id, name: z.string().trim().min(1).max(40) }),
  z.object({ do: z.literal("move"), id, address: z.string().trim().min(1).max(300) }),
  z.object({ do: z.literal("ssh"), id, name: z.string().trim().max(200) }),
  z.object({ do: z.literal("microphone"), id, on: z.boolean() }),
  z.object({ do: z.literal("remove"), id }),
  z.object({ do: z.literal("here"), on: z.boolean(), whenIdle: z.boolean().optional() }),
  z.object({ do: z.literal("choose"), what: z.enum(["here", "elsewhere", "both"]) }),
  z.object({
    do: z.literal("desktop"),
    patch: z.object({ startAtLogin: z.boolean(), startMinimized: z.boolean(), quickPromptHotkey: z.boolean(), closeWithoutTray: z.enum(["keep", "quit"]).nullable(), autoUpdateCheck: z.boolean(), outlookOpenIn: z.enum(["browser", "window"]) }).partial(),
  }),
  z.object({ do: z.literal("keys"), to: z.enum(["unlock", "file", "keyring"]) }),
  z.object({ do: z.literal("checkForUpdates") }),
  z.object({ do: z.literal("installUpdate") }),
  /** The quick prompt opened or closed in ARIA here. */
  z.object({ do: z.literal("quick"), open: z.boolean() }),
]);
export type AppAction = z.infer<typeof AppAction>;

/** `window.ariaApp`, in the app's own window only. */
export interface AppShell {
  state(): Promise<AppShellState>;
  onState(listener: (state: AppShellState) => void): () => void;
  /** The quick prompt goes to an ARIA elsewhere, so the one here closes. */
  onCloseQuick(listener: () => void): () => void;
  /** Why it didn't happen, in words for you. */
  do(action: AppAction): Promise<string | null>;
}

/** A name SSH can have for a computer, with a user before it or not. Nothing `ssh` could take for an option. */
export const isSshName = (name: string): boolean => /^(?:[a-z0-9_][\w.-]*@)?[a-z0-9][\w.-]*$/i.test(name) && name.length <= 200;

/** VS Code's own link to a folder over SSH. It takes one that ends in `:12` for a file at a line, so a colon goes as `%3A`. */
export const editorLink = (name: string, folder: string): string => `vscode://vscode-remote/ssh-remote+${name}${folder.split("/").map(encodeURIComponent).join("/")}`;
