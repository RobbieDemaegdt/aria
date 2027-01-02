/**
 * Whether the desktop's keyring is there and open, asked of the keyring itself (GNOME's, KDE's wallet, KeePassXC). Electron's own calls
 * can't say: the ones that answer at once stop the whole app while a keyring is locked, and the others say yes without one.
 */
import { Variant, type Bus, type DBus } from "./dbus.ts";

/** none: there isn't one. locked: it asks for a password first (or, new, to make one). */
export type KeyringLook = "open" | "locked" | "none";

export interface DesktopKeyring {
  look(): Promise<KeyringLook>;
  /** Has the desktop ask you, for as long as you take. Whether the keyring is open after it. */
  unlock(): Promise<boolean>;
}

const SECRETS = "org.freedesktop.secrets";
const SECRETS_PATH = "/org/freedesktop/secrets";
const SERVICE = "org.freedesktop.Secret.Service";
const PROMPT = "org.freedesktop.Secret.Prompt";

/** The place D-Bus gives for "nothing". */
const NOWHERE = "/";

/** What GNOME's keyring and KeePassXC speak. */
export function secretService(bus: Bus): DesktopKeyring {
  const ask = (on: DBus, member: string, signature: string, ...body: unknown[]) => on.call({ destination: SECRETS, path: SECRETS_PATH, interface: SERVICE, member, signature, body });
  /** The keyring programs use when they don't name one. */
  const standard = async (on: DBus) => (await ask(on, "ReadAlias", "s", "default"))[0] as string;
  const look = async (): Promise<KeyringLook> => {
    try {
      const on = await bus.connect();
      if (!(await on.has(SECRETS, { startable: true }))) return "none";
      const collection = await standard(on);
      if (collection === NOWHERE) return "locked";
      return (await on.get(SECRETS, collection, "org.freedesktop.Secret.Collection", "Locked")) === true ? "locked" : "open";
    } catch {
      // No bus, or a keyring that doesn't start.
      return "none";
    }
  };
  return {
    look,
    async unlock() {
      const on = await bus.connect();
      const collection = await standard(on);
      const [, prompt] =
        collection === NOWHERE
          ? await on.call({
              destination: SECRETS,
              path: SECRETS_PATH,
              interface: SERVICE,
              member: "CreateCollection",
              signature: "a{sv}s",
              body: [[["org.freedesktop.Secret.Collection.Label", new Variant("s", "Default keyring")]], "default"],
            })
          : await ask(on, "Unlock", "ao", [collection]);
      if (prompt !== NOWHERE) await answered(on, prompt as string);
      return (await look()) === "open";
    },
  };
}

/** Shows one of the keyring's questions, and waits until you answered or closed it. */
async function answered(on: DBus, prompt: string): Promise<void> {
  let stop: Promise<() => void> | undefined;
  // Heard before it's shown: the answer is a signal.
  const closed = new Promise<void>((resolve, reject) => {
    on.onClose(() => reject(new Error("The keyring went away")));
    stop = on.on(`type='signal',sender='${SECRETS}',path='${prompt}'`, (signal) => signal.path === prompt && signal.member === "Completed", () => resolve());
  });
  // Nobody waits for it yet, should showing the question fail.
  closed.catch(() => undefined);
  const enough = await stop!;
  try {
    await on.call({ destination: SECRETS, path: prompt, interface: PROMPT, member: "Prompt", signature: "s", body: [""] });
    await closed;
  } finally {
    enough();
  }
}

/** KDE's wallet, as version 5 and 6 name it. `app`: who asks, as the wallet's question says it. */
export function kdeWallet(bus: Bus, version: string, app: string): DesktopKeyring {
  const name = `org.kde.kwalletd${version}`;
  const ask = (on: DBus, member: string, signature = "", body: unknown[] = [], timeoutMs?: number) =>
    on.call({ destination: name, path: `/modules/kwalletd${version}`, interface: "org.kde.KWallet", member, signature, body }, timeoutMs);
  const look = async (): Promise<KeyringLook> => {
    try {
      const on = await bus.connect();
      if (!(await on.has(name, { startable: true }))) return "none";
      if ((await ask(on, "isEnabled"))[0] !== true) return "none";
      const [wallet] = await ask(on, "networkWallet");
      return (await ask(on, "isOpen", "s", [wallet]))[0] === true ? "open" : "locked";
    } catch {
      return "none";
    }
  };
  return {
    look,
    async unlock() {
      const on = await bus.connect();
      const [wallet] = await ask(on, "networkWallet");
      // Answers when you did, so it may take a while.
      await ask(on, "open", "sxs", [wallet, 0, app], 0);
      return (await look()) === "open";
    },
  };
}

/** Desktops where Electron looks for the keyring by itself. On any other (Sway, LXQt, i3) it has to be told, or it keeps nothing. */
const KNOWN = new Set(["GNOME", "KDE", "X-CINNAMON", "DEEPIN", "PANTHEON", "XFCE", "UKUI", "UNITY"]);

export const isKde = (env: NodeJS.ProcessEnv): boolean => desktopsOf(env).includes("KDE") || Boolean(env.KDE_FULL_SESSION);
const desktopsOf = (env: NodeJS.ProcessEnv): string[] => (env.XDG_CURRENT_DESKTOP ?? "").toUpperCase().split(":").filter(Boolean);

/** The keyring Electron must be told to use here (`--password-store`), or nothing when it knows. */
export function passwordStore(env: NodeJS.ProcessEnv): string | undefined {
  return isKde(env) || desktopsOf(env).some((name) => KNOWN.has(name)) ? undefined : "gnome-libsecret";
}

export const desktopKeyring = (bus: Bus, env: NodeJS.ProcessEnv, app: string): DesktopKeyring =>
  isKde(env) ? kdeWallet(bus, env.KDE_SESSION_VERSION === "5" ? "5" : "6", app) : secretService(bus);
