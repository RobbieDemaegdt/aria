import { mkdtempSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { KeyStoreState } from "@aria/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopKeyring, KeyringLook } from "../src/main/linux/desktop-keyring";
import { KeyStore, type Seal } from "../src/main/linux/key-store";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "aria-keys-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const later = () => {
  let done!: () => void;
  const wait = new Promise<void>((resolve) => (done = resolve));
  return { wait, done };
};

/**
 * A desktop with a keyring as Electron meets it: without one, or once you closed its question, what doesn't wait goes on with the key
 * everyone knows (v10), and says nothing.
 */
function desktop(look: KeyringLook, password = "k1") {
  const question = later();
  const state = { look, password, refused: false, asked: 0, question, unlock: async () => state.look === "open" };
  const reached = async () => {
    if (state.look === "none") return false;
    if (state.look === "locked" && !state.refused) {
      state.asked++;
      await state.question.wait;
    }
    return state.look === "open" && !state.refused;
  };
  const make = (real: boolean, text: string) => Buffer.from(real ? `v11${state.password}:${text}` : `v10everyone:${text}`);
  const take = (sealed: Buffer) => {
    const text = sealed.toString();
    if (!text.startsWith(`v11${state.password}:`)) throw new Error("doesn't decrypt");
    return text.slice(4 + state.password.length);
  };
  const seal: Seal = {
    seal: async (text) => make(await reached(), text),
    async open(sealed) {
      if (!(await reached())) throw new Error("no key");
      return take(sealed);
    },
    sealNow(text) {
      if (state.look !== "open") throw new Error("this would stop ARIA until you unlock it");
      return make(true, text);
    },
    openNow(sealed) {
      if (state.look !== "open") throw new Error("this would stop ARIA until you unlock it");
      return take(sealed);
    },
  };
  const ring: DesktopKeyring = { look: async () => state.look, unlock: () => state.unlock() };
  return { state, seal, ring };
}

function store(on: ReturnType<typeof desktop>, options: { lookMs?: number; graceMs?: number } = {}) {
  const states: KeyStoreState["state"][] = [];
  const warnings: string[] = [];
  const file = path.join(dir, "data", "secret.key");
  const keys = new KeyStore({ file, seal: on.seal, desktop: on.ring, changed: (s) => states.push(s.state), warn: (m) => warnings.push(m), lookMs: 5, graceMs: 30, ...options });
  return { keys, states, warnings, file, kept: () => JSON.parse(readFileSync(file, "utf8")) as { kind: string; key: string } };
}

const encrypt = (keys: KeyStore, text: string) => keys.cipher.encryptString(text);

describe("ARIA's key on Linux", () => {
  it("is sealed by an open keyring, and is the same at the next start", async () => {
    const on = desktop("open");
    const first = store(on);
    expect(first.keys.cipher.isEncryptionAvailable()).toBe(false);
    await first.keys.start();
    expect(first.states).toEqual(["keyring"]);
    const blob = encrypt(first.keys, "sk-1");
    expect(blob.toString("latin1")).not.toContain("sk-1");
    expect(first.kept().kind).toBe("keyring");
    expect(Buffer.from(first.kept().key, "base64").toString()).toMatch(/^v11/);

    const second = store(on);
    await second.keys.start();
    expect(second.keys.cipher.decryptString(blob)).toBe("sk-1");
  });

  it("isn't waited for while the keyring is locked, and is there once you unlock it", async () => {
    const on = desktop("open");
    const before = store(on);
    await before.keys.start();
    const blob = encrypt(before.keys, "sk-1");
    on.state.look = "locked";

    const { keys, states } = store(on, { lookMs: 10_000 });
    await keys.start();
    expect(states).toEqual(["locked"]);
    expect(keys.cipher.isEncryptionAvailable()).toBe(false);
    expect(keys.cipher.why!("store the token")).toBe("Your keyring is locked, so ARIA can't store the token yet. Unlock it, then try again.");
    on.state.look = "open";
    on.state.question.done();
    await vi.waitFor(() => expect(states).toEqual(["locked", "keyring"]));
    expect(keys.cipher.decryptString(blob)).toBe("sk-1");
  });

  it("is taken when another program's question opened the keyring, though ARIA's own is still there", async () => {
    const on = desktop("locked");
    const { keys, states } = store(on);
    await keys.start();
    on.state.look = "open";
    await vi.waitFor(() => expect(states.at(-1)).toBe("keyring"));
    // ARIA's own question answered after all: nothing changes anymore.
    const blob = encrypt(keys, "x");
    on.state.question.done();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(states).toEqual(["locked", "keyring"]);
    expect(keys.cipher.decryptString(blob)).toBe("x");
  });

  it("is never one that everyone knows: the question closed is a no", async () => {
    const on = desktop("locked");
    const { keys, states, file } = store(on, { lookMs: 10_000 });
    await keys.start();
    on.state.refused = true;
    on.state.question.done();
    await vi.waitFor(() => expect(states.at(-1)).toBe("refused"));
    expect(existsSync(file)).toBe(false);
    expect(() => encrypt(keys, "x")).toThrow("ARIA doesn't have its key.");
    expect(on.state.asked).toBe(1);

    // Ask again: the desktop asks, since Electron's own call never does twice.
    on.state.unlock = async () => {
      on.state.look = "open";
      return true;
    };
    await keys.unlock();
    expect(states.slice(-2)).toEqual(["locked", "keyring"]);
    expect(encrypt(keys, "x")).toBeInstanceOf(Buffer);
  });

  it("closing the question a second time is a no again", async () => {
    const on = desktop("locked");
    const { keys, states } = store(on, { lookMs: 10_000 });
    await keys.start();
    on.state.refused = true;
    on.state.question.done();
    await vi.waitFor(() => expect(states.at(-1)).toBe("refused"));
    on.state.unlock = async () => false;
    await keys.unlock();
    expect(states.slice(-2)).toEqual(["locked", "refused"]);
    on.state.unlock = () => Promise.reject(new Error("the keyring went away"));
    await keys.unlock();
    expect(states.at(-1)).toBe("refused");
  });

  it("goes in a file only when there's no keyring and you say so", async () => {
    const on = desktop("none");
    const { keys, states, file, kept } = store(on);
    await keys.start();
    expect(states).toEqual(["none"]);
    expect(existsSync(file)).toBe(false);
    expect(keys.cipher.why!("store the token")).toContain("This desktop has no keyring, so ARIA can't store the token.");

    keys.useFile();
    expect(states.at(-1)).toBe("file");
    expect(kept().kind).toBe("file");
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    const blob = encrypt(keys, "sk-1");

    // The next start finds it without asking anything, and says when there's a keyring by now.
    on.state.look = "open";
    const next = store(on);
    await next.keys.start();
    expect(next.keys.cipher.decryptString(blob)).toBe("sk-1");
    await vi.waitFor(() => expect(next.keys.state.keyringFound).toBe(true));
    await next.keys.useKeyring();
    expect(next.keys.state).toEqual({ state: "keyring", file });
    expect(next.kept().kind).toBe("keyring");
    expect(next.keys.cipher.decryptString(blob)).toBe("sk-1");
    const last = store(on);
    await last.keys.start();
    expect(last.keys.cipher.decryptString(blob)).toBe("sk-1");
  });

  it("stays in its file when the keyring doesn't open for it", async () => {
    const on = desktop("none");
    const { keys, kept } = store(on);
    await keys.start();
    keys.useFile();
    await expect(keys.useKeyring()).rejects.toThrow("The keyring didn't open");
    expect(kept().kind).toBe("file");
    expect(keys.state.state).toBe("file");
  });

  it("isn't put in a file while there's a keyring", async () => {
    const { keys } = store(desktop("open"));
    await keys.start();
    expect(() => keys.useFile()).toThrow("only where there's no keyring");
    await expect(keys.useKeyring()).rejects.toThrow("isn't in a file");
  });

  it("is made again when the keyring was made again, and the old one is kept", async () => {
    const on = desktop("open");
    const first = store(on);
    await first.keys.start();
    const old = readFileSync(first.file, "utf8");
    on.state.password = "k2";
    const { keys, warnings, file } = store(on);
    await keys.start();
    expect(keys.state.state).toBe("keyring");
    expect(warnings.join()).toContain("no longer opens ARIA's key");
    expect(readFileSync(`${file}.unreadable`, "utf8")).toBe(old);
  });

  it("survives a file that isn't whole", async () => {
    const on = desktop("open");
    const first = store(on);
    await first.keys.start();
    writeFileSync(first.file, "{");
    const { keys, warnings, file } = store(on);
    await keys.start();
    expect(keys.state.state).toBe("keyring");
    expect(warnings.join()).toContain("Couldn't read ARIA's key file");
    expect(readdirSync(path.dirname(file)).sort()).toEqual(["secret.key", "secret.key.unreadable"]);
  });

  it("says nothing more once ARIA quits", async () => {
    const on = desktop("locked");
    const { keys, states } = store(on);
    await keys.start();
    keys.stop();
    on.state.look = "open";
    on.state.question.done();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(states).toEqual(["locked"]);
  });
});
