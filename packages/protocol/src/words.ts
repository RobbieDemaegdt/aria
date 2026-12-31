/**
 * What ARIA calls things, by the system it runs on (docs/linux-plan.md). Everything ARIA says that's about one system is here, so a page
 * never speaks of Windows on Linux. The words for Windows are the ones it had before there was a choice; a test holds them.
 */
import type { PcState } from "./index.ts";

export interface SystemWords {
  /** "when you sign in to Windows" */
  signInTo: string;
  startAtLoginHint: string;
  startHiddenHint: string;
  /** An editor whose completion the quick prompt's hotkey leaves alone. */
  completionOf: string;
  /** Where keys and tokens are kept: "saved in OS keychain", and "saved in the OS keychain". */
  keychain: string;
  theKeychain: string;
  /** The system's own voice, in the list and when it's chosen. */
  systemVoice: string;
  usingSystemVoice: string;
  /** What to do when the system has no voice at all, where that happens. */
  noSystemVoice?: string | undefined;
  /** whisper.cpp's program, by its names, and examples of where it is. */
  whisperPrograms: readonly string[];
  whisperExample: string;
  whisperModelExample: string;
  toasts: string;
  /** Examples in empty fields. */
  projectRootExample: string;
  reposExample: string;
  readablePathExample: string;
  readablePathInWords: string;
  attachmentExample: string;
  /** What a sandboxed task never gets to read as a whole. */
  tooBroad: string;
  worktrees: string;
  /** Where the quick prompt's hotkey works. Not on a server: a browser gives a page no such keys. */
  hotkeyFrom?: string | undefined;
  allowFirewall: string;
  allowFirewallHint: string;
}

const WINDOWS: SystemWords = {
  signInTo: "sign in to Windows",
  startAtLoginHint: "Launches ARIA automatically on Windows sign-in. Also available in the system tray menu.",
  startHiddenHint: "Starts quietly in the tray when Windows boots without popping up the main window until you open it or press",
  completionOf: "Visual Studio IntelliSense",
  keychain: "OS keychain",
  theKeychain: "the OS keychain",
  systemVoice: "System voice (Windows speechSynthesis · free)",
  usingSystemVoice: "Using Windows system voice.",
  whisperPrograms: ["whisper-cli.exe", "main.exe"],
  whisperExample: "C:\\tools\\whisper\\whisper-cli.exe",
  whisperModelExample: "C:\\tools\\whisper\\models\\ggml-base.en.bin",
  toasts:
    "Windows may only show toasts for an installed app (one with a Start Menu shortcut). While ARIA runs from its source folder they may not appear; the chat and the tray dot still show everything.",
  projectRootExample: "C:\\Users\\...\\Documents\\GitHub",
  reposExample: "C:\\Users\\...\\Repos",
  readablePathExample: "C:\\Users\\...\\Downloads",
  readablePathInWords: "C:\\Users\\sam\\Downloads",
  attachmentExample: "src/index.ts or C:\\data\\schema.sql",
  tooBroad: "Drive roots (e.g. C:\\) and entire user profile folders are blocked.",
  worktrees: "under C:\\wt",
  hotkeyFrom: "from any application on Windows",
  allowFirewall: "Allow in Windows Firewall",
  allowFirewallHint: "Windows asks for an administrator",
};

const LINUX: SystemWords = {
  signInTo: "sign in",
  startAtLoginHint: "Launches ARIA automatically when you sign in to your desktop.",
  startHiddenHint: "Starts quietly, without its window, until you start ARIA again, open it from the tray, or press",
  completionOf: "VS Code's",
  keychain: "your keyring",
  theKeychain: "your keyring",
  systemVoice: "System voice (speech-dispatcher · free)",
  usingSystemVoice: "Using your system's voice.",
  noSystemVoice: "Your system has no voice yet. Install speech-dispatcher and espeak-ng, then start ARIA again.",
  whisperPrograms: ["whisper-cli"],
  whisperExample: "/usr/local/bin/whisper-cli",
  whisperModelExample: "/usr/local/share/whisper/ggml-base.en.bin",
  toasts: "Your desktop shows them as notifications, and keeps them back while its Do Not Disturb is on. The chat still shows everything.",
  projectRootExample: "/home/.../projects",
  reposExample: "/home/.../repos",
  readablePathExample: "/home/.../Downloads",
  readablePathInWords: "/home/sam/Downloads",
  attachmentExample: "src/index.ts or /srv/data/schema.sql",
  tooBroad: "The whole disk (/) and entire home folders are blocked.",
  worktrees: "under ~/.aria-wt",
  hotkeyFrom: "from any application",
  allowFirewall: "Allow in the firewall",
  allowFirewallHint: "Your desktop asks for an administrator's password",
};

/** A server without a screen (Phase G): what's about a desktop isn't shown there, so its words are never read. */
const SERVER: SystemWords = {
  ...LINUX,
  keychain: "ARIA's own store on the server",
  theKeychain: "ARIA's own store on the server",
  // Your devices speak, each with a voice of its own.
  systemVoice: "Each device's own voice (free)",
  usingSystemVoice: "Each device speaks with its own voice.",
  noSystemVoice: undefined,
  projectRootExample: "/var/lib/aria/projects",
  reposExample: "/var/lib/aria/projects",
  readablePathExample: "/srv/data",
  readablePathInWords: "/srv/data",
  worktrees: "in a folder of their own",
  hotkeyFrom: undefined,
};

/**
 * ARIA's sentences are about the PC it runs on, where you sign in with GitHub CLI yourself. On a server without a screen (`server`: its own
 * command, `aria`) they're about the server, and signing in is that command's work: ARIA runs as another user than you there. It's for
 * ARIA's own sentences. One that says what to click at the PC needs another for a server.
 */
export function forHost(server: string | undefined, text: string): string {
  if (server === undefined) return text;
  return text
    .replace(/\b(the|this|your) PC\b/gi, (_, word: string) => (/^[A-Z]/.test(word) ? "The server" : "the server"))
    .replace(/`(?:gh auth (?:login|status)|copilot)`(?: (?:once|again))*(?: in a terminal)|`gh auth (?:login|status)`/g, `\`sudo ${server} sign-in\` on the server`);
}

/** What a system is called, by Node's name for it. */
export const systemName = (platform: string): string => ({ win32: "Windows", darwin: "macOS", linux: "Linux" })[platform] ?? platform;

/** ARIA for the Mac isn't made yet (`docs/linux-plan.md` is about Linux), so it has Linux' words, which fit it best. */
export function systemWords(pc: Pick<PcState, "platform" | "keys" | "kind"> | undefined): SystemWords {
  if (pc?.kind === "service") return SERVER;
  if (!pc || pc.platform === "win32") return WINDOWS;
  return pc.keys?.state === "file" ? { ...LINUX, keychain: "ARIA's key file", theKeychain: "ARIA's key file" } : LINUX;
}
