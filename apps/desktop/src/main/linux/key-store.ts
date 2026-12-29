/**
 * Where ARIA's keys and tokens are kept on Linux. They're encrypted with one key of ARIA's own (core's `aesCipher`), and that key is
 * sealed by your desktop's keyring, or lies in a file only you can read when there's no keyring and you chose that. So the keyring is
 * asked for one thing, once, with a call that doesn't wait: while it's locked ARIA runs, and only what needs a key doesn't.
 *
 * Electron's own way (`safeStorage`, as on Windows) can't do that. Its calls that answer at once stop the whole app until you unlock the
 * keyring. The ones that don't, `seal` and `open` here, never say that a keyring is missing or that you closed its question: they
 * go on with a key everyone knows. Only the first bytes of what they made tell which key it was.
 *
 * No Electron import, so its test runs through every case.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { aesCipher, newKey, type SecretCipher } from "@aria/core";
import type { KeyStoreState } from "@aria/protocol";
import type { DesktopKeyring } from "./desktop-keyring.ts";

/** Electron's `safeStorage`. */
export interface Seal {
  /** Answer once the keyring did, and never stop ARIA meanwhile. */
  seal(text: string): Promise<Buffer>;
  open(sealed: Buffer): Promise<string>;
  /** Stop ARIA until the keyring answers, so only for one that's open. Throw without a keyring. */
  sealNow(text: string): Buffer;
  openNow(sealed: Buffer): string;
}

export interface KeyStoreOptions {
  file: string;
  seal: Seal;
  desktop: DesktopKeyring;
  changed(state: KeyStoreState): void;
  warn(message: string): void;
  /** How often a locked keyring is looked at. */
  lookMs?: number;
  /** How long the start waits for the keyring: an open one answers in a few hundredths of a second. */
  graceMs?: number;
}

/** Chromium's marks for a key of the keyring (v11) or of the desktop's portal (v12). v10 is the key everyone knows. */
const SEALED = /^v1[12]/;
const isSealed = (blob: Buffer): boolean => SEALED.test(blob.subarray(0, 3).toString("latin1"));

/** The key as it lies on disk: sealed by the keyring, or bare. */
type Kept = { kind: "keyring" | "file"; key: string };

export class KeyStore {
  private key: Buffer | undefined;
  private now: KeyStoreState;
  private timer: NodeJS.Timeout | undefined;
  /** Counts what was started, so an answer that comes after another one won changes nothing. */
  private turn = 0;
  private stopped = false;

  /** For everything ARIA keeps. Not available until there's a key. */
  readonly cipher: SecretCipher = {
    ...aesCipher(() => this.key),
    why: (what) => {
      switch (this.now.state) {
        case "none":
          return `This desktop has no keyring, so ARIA can't ${what}. Customize › General › Your keys can keep it in a file that only you can read.`;
        case "refused":
          return `Your keyring stayed locked, so ARIA can't ${what}. Customize › General › Your keys asks for it again.`;
        default:
          return `Your keyring is locked, so ARIA can't ${what} yet. Unlock it, then try again.`;
      }
    },
  };

  constructor(private readonly options: KeyStoreOptions) {
    this.now = { state: "asking", file: options.file };
  }

  get state(): KeyStoreState {
    return this.now;
  }

  /** Looks for the key. Done once it's known how things are, or when the keyring is taking its time. */
  async start(): Promise<void> {
    const kept = this.read();
    if (kept?.kind === "file") {
      this.has(Buffer.from(kept.key, "base64"), "file");
      void this.options.desktop.look().then((look) => {
        if (look !== "none" && this.now.state === "file") this.tell({ ...this.now, keyringFound: true });
      });
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.ask(), new Promise<void>((resolve) => (timer = setTimeout(resolve, this.options.graceMs ?? 1_500)))]);
    clearTimeout(timer);
    if (this.now.state === "asking") this.tell({ state: "locked", file: this.options.file });
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /** Has the desktop ask for the keyring's password again, after you closed its question. */
  async unlock(): Promise<void> {
    if (this.now.state !== "refused" && this.now.state !== "none") return;
    const turn = ++this.turn;
    this.tell({ state: "locked", file: this.options.file });
    void this.watch(turn);
    let open = false;
    try {
      open = await this.options.desktop.unlock();
    } catch (error) {
      this.options.warn(`Asking for the keyring failed: ${text(error)}`);
    }
    if (turn !== this.turn) return;
    if (!open || !this.takeNow()) await this.settleWithout(turn);
  }

  /** Keeps the key in a file, without a keyring. Only you decide that: it's weaker. */
  useFile(): void {
    if (this.now.state !== "none") throw new Error("ARIA uses a key file only where there's no keyring.");
    this.turn++;
    const key = newKey();
    this.setAside();
    this.write({ kind: "file", key: key.toString("base64") });
    this.has(key, "file");
  }

  /** From the key file to the keyring, which is there by now. The key stays the same, and so does everything it opens. */
  async useKeyring(): Promise<void> {
    const { key } = this;
    if (this.now.state !== "file" || !key) throw new Error("ARIA's key isn't in a file.");
    const turn = ++this.turn;
    const sealed = await this.options.seal.seal(key.toString("base64"));
    if (turn !== this.turn) return;
    if (!isSealed(sealed)) throw new Error("The keyring didn't open, so ARIA's key stays in its file.");
    this.write({ kind: "keyring", key: sealed.toString("base64") });
    this.has(key, "keyring");
  }

  /** The keyring, by the call that doesn't wait. Its question can stay on the screen for hours. */
  private async ask(): Promise<void> {
    const turn = ++this.turn;
    void this.watch(turn);
    let key: Buffer | undefined;
    try {
      // Whether it's really the keyring that answers: this one is thrown away.
      if (isSealed(await this.options.seal.seal("ARIA"))) {
        if (turn !== this.turn) return;
        key = await this.takeSealed();
      }
    } catch (error) {
      this.options.warn(`The keyring didn't answer: ${text(error)}`);
    }
    if (turn !== this.turn) return;
    if (key) this.has(key, "keyring");
    else await this.settleWithout(turn);
  }

  /** The key the keyring sealed, or a new one. */
  private async takeSealed(): Promise<Buffer> {
    const kept = this.read();
    if (kept) {
      try {
        return Buffer.from(await this.options.seal.open(Buffer.from(kept.key, "base64")), "base64");
      } catch (error) {
        this.lost(error);
      }
    }
    const key = newKey();
    const sealed = await this.options.seal.seal(key.toString("base64"));
    if (!isSealed(sealed)) throw new Error("it closed again");
    this.write({ kind: "keyring", key: sealed.toString("base64") });
    return key;
  }

  /** The same with the calls that answer at once, for a keyring that's open. */
  private takeNow(): boolean {
    const { seal } = this.options;
    try {
      if (!isSealed(seal.sealNow("ARIA"))) return false;
      const kept = this.read();
      let key: Buffer | undefined;
      try {
        if (kept) key = Buffer.from(seal.openNow(Buffer.from(kept.key, "base64")), "base64");
      } catch (error) {
        this.lost(error);
      }
      if (!key) {
        key = newKey();
        this.write({ kind: "keyring", key: seal.sealNow(key.toString("base64")).toString("base64") });
      }
      this.turn++;
      this.has(key, "keyring");
      return true;
    } catch (error) {
      this.options.warn(`The keyring is open, but ARIA couldn't use it: ${text(error)}`);
      return false;
    }
  }

  /**
   * While the keyring's question is open. You can also unlock the keyring in another program's question, and then the call that waits for
   * ARIA's own goes on waiting: twice seen open, ARIA takes the key itself.
   */
  private async watch(turn: number): Promise<void> {
    let seen = 0;
    const look = async () => {
      if (turn !== this.turn || this.stopped) return;
      const found = await this.options.desktop.look();
      if (turn !== this.turn || this.stopped) return;
      if (found === "locked" && this.now.state === "asking") this.tell({ state: "locked", file: this.options.file });
      seen = found === "open" ? seen + 1 : 0;
      if (seen >= 2 && this.takeNow()) return;
      this.timer = setTimeout(() => void look(), this.options.lookMs ?? 2_000);
      this.timer.unref();
    };
    await look();
  }

  /** There's no key to be had now: no keyring, or one that stayed locked. */
  private async settleWithout(turn: number): Promise<void> {
    const found = await this.options.desktop.look();
    if (turn !== this.turn) return;
    if (found === "open" && this.takeNow()) return;
    this.turn++;
    this.tell({ state: found === "none" ? "none" : "refused", file: this.options.file });
  }

  private has(key: Buffer, state: "keyring" | "file"): void {
    clearTimeout(this.timer);
    this.key = key;
    this.tell({ state, file: this.options.file });
  }

  private tell(state: KeyStoreState): void {
    if (this.stopped) return;
    this.now = state;
    this.options.changed(state);
  }

  // ── the file ───────────────────────────────────────────────────────────────

  private read(): Kept | undefined {
    const { file, warn } = this.options;
    if (!existsSync(file)) return undefined;
    try {
      if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
      const kept = JSON.parse(readFileSync(file, "utf8")) as Partial<Kept>;
      if ((kept.kind === "file" && Buffer.from(kept.key ?? "", "base64").length === 32) || (kept.kind === "keyring" && kept.key)) return kept as Kept;
      warn("ARIA's key file isn't whole.");
    } catch (error) {
      warn(`Couldn't read ARIA's key file: ${text(error)}`);
    }
    this.setAside();
    return undefined;
  }

  /** Whole or not at all, and for you only from its first byte. */
  private write(kept: Kept): void {
    const { file } = this.options;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const next = `${file}.new`;
    rmSync(next, { force: true });
    writeFileSync(next, `${JSON.stringify(kept)}\n`, { mode: 0o600, flush: true });
    renameSync(next, file);
  }

  private lost(error: unknown): void {
    this.options.warn(`The keyring no longer opens ARIA's key, so ARIA makes a new one. The keys and tokens you saved before have to be entered again. (${text(error)})`);
    this.setAside();
  }

  /** Never thrown away: the keyring that opens it can come back. */
  private setAside(): void {
    const { file } = this.options;
    if (existsSync(file)) renameSync(file, `${file}.unreadable`);
  }
}

const text = (error: unknown): string => (error instanceof Error ? error.message : String(error));
