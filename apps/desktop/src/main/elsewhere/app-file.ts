/**
 * What the app keeps for itself, next to an ARIA's database or without one: the ARIAs elsewhere with their keys, whether ARIA runs here, and
 * the few settings a computer without an ARIA of its own needs. A key is encrypted with what the system has for that (as ARIA's own
 * secrets are), so the file alone opens nothing. No Electron import.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SecretCipher } from "@aria/core";
import { HERE, isSshName, type AppDesktop } from "@aria/protocol";
import { addressOf } from "./meet.ts";
import { parseCertificate } from "./trust.ts";

export interface KnownAria {
  id: string;
  name: string;
  address: string;
  /** Its authority's certificate. Not a secret: it's what it's known by. */
  authority: string;
  /** The key to it, encrypted (base64). */
  key: string;
  ssh?: string;
  microphone?: boolean;
}

export interface AppFile {
  /** ARIA runs on this computer. */
  here: boolean;
  selected: string;
  known: KnownAria[];
  desktop: AppDesktop;
}

export const DESKTOP_DEFAULTS: AppDesktop = { startAtLogin: false, startMinimized: true, quickPromptHotkey: true, closeWithoutTray: null, autoUpdateCheck: true, outlookOpenIn: "browser" };

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;

/** One of the list, when it's whole: the file can have been changed by hand. */
function knownIn(raw: unknown): KnownAria | undefined {
  const one = raw as Partial<Record<keyof KnownAria, unknown>> | null;
  if (typeof one !== "object" || one === null) return undefined;
  const { id, name, address, authority, key, ssh, microphone } = one;
  if (!text(id, 100) || !/^[\w-]+$/.test(id) || id === HERE || !text(name, 40) || !text(address, 300) || !text(authority, 10_000) || !text(key, 10_000)) return undefined;
  if (!parseCertificate(authority)) return undefined;
  try {
    if (addressOf(address) !== address) return undefined;
  } catch {
    return undefined;
  }
  return { id, name, address, authority, key, ...(text(ssh, 200) && isSshName(ssh) ? { ssh } : {}), ...(microphone === true ? { microphone } : {}) };
}

export function readAppFile(raw: string | undefined): AppFile {
  let file: Partial<Record<keyof AppFile, unknown>> = {};
  try {
    const parsed: unknown = raw === undefined ? {} : JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) file = parsed;
  } catch {
    // Not whole: as if there were none. What's here can be made again.
  }
  const known = (Array.isArray(file.known) ? file.known : []).flatMap((one) => knownIn(one) ?? []);
  const desktop = (typeof file.desktop === "object" && file.desktop !== null ? file.desktop : {}) as Partial<Record<keyof AppDesktop, unknown>>;
  const yes = (name: "startAtLogin" | "startMinimized" | "quickPromptHotkey" | "autoUpdateCheck") => (typeof desktop[name] === "boolean" ? desktop[name] : DESKTOP_DEFAULTS[name]);
  const here = file.here !== false;
  const fallback = here ? HERE : (known[0]?.id ?? HERE);
  return {
    here,
    selected: (file.selected === HERE && here) || known.some((one) => one.id === file.selected) ? (file.selected as string) : fallback,
    known,
    desktop: {
      startAtLogin: yes("startAtLogin"),
      startMinimized: yes("startMinimized"),
      quickPromptHotkey: yes("quickPromptHotkey"),
      autoUpdateCheck: yes("autoUpdateCheck"),
      closeWithoutTray: desktop.closeWithoutTray === "keep" || desktop.closeWithoutTray === "quit" ? desktop.closeWithoutTray : null,
      outlookOpenIn: desktop.outlookOpenIn === "window" ? "window" : "browser",
    },
  };
}

export class AppStore {
  /** Whether you ever chose something the file keeps. */
  existed: boolean;
  private now: AppFile;

  constructor(private readonly file: string) {
    let raw: string | undefined;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      // None yet.
    }
    this.existed = raw !== undefined;
    this.now = readAppFile(raw);
  }

  get(): AppFile {
    return this.now;
  }

  set(patch: Partial<AppFile>): AppFile {
    this.now = { ...this.now, ...patch };
    mkdirSync(path.dirname(this.file), { recursive: true });
    // Whole or not at all, and yours alone.
    writeFileSync(`${this.file}.new`, `${JSON.stringify(this.now, null, 2)}\n`, { mode: 0o600 });
    renameSync(`${this.file}.new`, this.file);
    this.existed = true;
    return this.now;
  }

  one(id: string): KnownAria | undefined {
    return this.now.known.find((one) => one.id === id);
  }

  change(id: string, patch: Partial<Omit<KnownAria, "id">>): void {
    this.set({ known: this.now.known.map((one) => (one.id === id ? withoutEmpty({ ...one, ...patch }) : one)) });
  }
}

const withoutEmpty = (one: KnownAria): KnownAria => Object.fromEntries(Object.entries(one).filter(([, value]) => value !== undefined)) as unknown as KnownAria;

/** Encrypts a key for the file. Throws, in words for you, when this computer has nothing to do that with. */
export function sealKey(cipher: SecretCipher, key: string): string {
  if (!cipher.isEncryptionAvailable()) throw new Error(cipher.why?.("keep the key to another ARIA") ?? "This computer has no safe place for the key to another ARIA, so the app doesn't keep one.");
  return cipher.encryptString(key).toString("base64");
}

/** The key, or nothing while the keyring is locked, or when it was made on another computer. */
export function openKey(cipher: SecretCipher, sealed: string): string | undefined {
  try {
    if (!cipher.isEncryptionAvailable()) return undefined;
    const key = cipher.decryptString(Buffer.from(sealed, "base64"));
    return /^[\w-]{20,100}$/.test(key) ? key : undefined;
  } catch {
    return undefined;
  }
}
