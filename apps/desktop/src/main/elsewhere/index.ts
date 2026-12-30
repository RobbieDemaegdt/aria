/**
 * The ARIAs elsewhere in the app's window (docs/linux-plan.md, Phase I): which there are, which one you're in, adding and removing them, and
 * what each may have the app do. One page per ARIA lies over the window's own page, which keeps a strip at the side for itself.
 */
import { randomUUID } from "node:crypto";
import os from "node:os";
import type { BrowserWindow } from "electron";
import type { SecretCipher } from "@aria/core";
import { editorLink, HERE, isSshName, readAppLink, STRIP_WIDTH, type Adding, type AppPanel, type ElsewhereAria, type ElsewhereLink, type FromPageMessage, type ToPageMessage } from "@aria/protocol";
import type { ToastEvent } from "../toasts.ts";
import { openKey, sealKey, type AppStore, type KnownAria } from "./app-file.ts";
import { addressOf, giveCode, meet, waitForKey, type Met } from "./meet.ts";
import { waitForAnswer } from "./sign-in.ts";
import { ElsewherePage } from "./view.ts";

export interface ElsewhereDeps {
  store: AppStore;
  cipher: SecretCipher;
  /** What this computer's ARIA is called where there are more. */
  nameHere: string;
  window(): BrowserWindow | null;
  preload: string;
  openPage(url: string): void;
  /** VS Code's own link, made here. */
  openEditor(link: string): void;
  toast(from: ElsewhereAria, event: ToastEvent): void;
  askMicrophone(name: string): Promise<boolean>;
  /** The strip, the tray and the title are looked at again. */
  changed(): void;
  /** Opens or closes ARIA's own quick prompt here. */
  quickHere(open: boolean): void;
  warn(message: string): void;
  now(): number;
}

export class Elsewhere {
  private readonly pages = new Map<string, ElsewherePage>();
  private readonly links = new Map<string, ElsewhereLink>();
  private readonly counts = new Map<string, number>();
  /** Pages that said hello, and what waits for the others to: a click or the hotkey can come before a page is there. */
  private readonly greeted = new Set<string>();
  private readonly later = new Map<string, ToPageMessage>();
  private quickOpen = false;
  private present = false;
  private attached: BrowserWindow | null = null;
  private waitingSignIn: (() => void) | undefined;
  /** What adding one is at. A later try leaves an earlier one alone. */
  private meeting: { address: string; code: string; met: Met } | undefined;
  private turn = 0;
  /** A folder to open once SSH's name is known. */
  private folder: { id: string; path: string } | undefined;
  panel: AppPanel | undefined;
  adding: Adding | undefined;

  constructor(private readonly deps: ElsewhereDeps) {}

  // ── which there are ───────────────────────────────────────────────────────────────────────────────────────────────

  list(): ElsewhereAria[] {
    return this.deps.store.get().known.map((known) => this.seen(known));
  }

  private seen(known: KnownAria): ElsewhereAria {
    return {
      id: known.id,
      name: known.name,
      address: known.address,
      link: this.links.get(known.id) ?? "connecting",
      needsYou: this.counts.get(known.id) ?? 0,
      ...(known.ssh ? { ssh: known.ssh } : {}),
      microphone: known.microphone === true,
    };
  }

  /** All that can be shown, in the strip's order. */
  private all(): string[] {
    const { here, known } = this.deps.store.get();
    return [...(here ? [HERE] : []), ...known.map((one) => one.id)];
  }

  get selected(): string {
    return this.deps.store.get().selected;
  }

  /** ARIA here is what you're looking at. */
  get isHere(): boolean {
    return this.selected === HERE && !this.panel;
  }

  nameOf(id: string): string {
    return id === HERE ? this.deps.nameHere : (this.deps.store.one(id)?.name ?? "");
  }

  needsYou(): number {
    return [...this.counts.values()].reduce((sum, count) => sum + count, 0);
  }

  /** The window is there: every ARIA gets its page, also those behind, which have to hear what happens. */
  start(): void {
    for (const { id } of this.deps.store.get().known) this.open(id);
    this.arrange();
  }

  attach(window: BrowserWindow): void {
    this.attached = window;
    for (const page of this.pages.values()) window.contentView.addChildView(page.view);
    window.on("resize", () => this.arrange());
    this.arrange();
  }

  /** A window that was closed takes its views along. */
  detach(): void {
    this.attached = null;
    for (const id of [...this.pages.keys()]) this.drop(id);
  }

  private open(id: string): void {
    if (this.pages.has(id)) return;
    const { deps } = this;
    const page = new ElsewherePage({
      preload: deps.preload,
      known: () => deps.store.one(id)!,
      key: () => {
        const known = deps.store.one(id);
        return known && openKey(deps.cipher, known.key);
      },
      heard: (message) => this.heard(id, message),
      leaves: () => this.greeted.delete(id),
      link: (link) => {
        this.links.set(id, link);
        if (link !== "open") this.counts.delete(id);
        this.arrange();
        deps.changed();
      },
      openPage: deps.openPage,
      mayListen: () => this.mayListen(id),
      pressed: (input) => this.pressed(input),
      now: deps.now,
    });
    this.pages.set(id, page);
    this.links.set(id, "connecting");
    this.attached?.contentView.addChildView(page.view);
    page.load();
  }

  private drop(id: string): void {
    const page = this.pages.get(id);
    if (!page) return;
    this.attached?.contentView.removeChildView(page.view);
    page.close();
    this.pages.delete(id);
    this.links.delete(id);
    this.counts.delete(id);
    this.greeted.delete(id);
    this.later.delete(id);
  }

  /** To a page, once it listens. */
  private tell(id: string, message: ToPageMessage): void {
    if (this.greeted.has(id)) this.pages.get(id)?.say(message);
    else this.later.set(id, message);
  }

  /** The keyring was unlocked. */
  keysReadable(): void {
    for (const [id, page] of this.pages) if (this.links.get(id) === "locked") page.load();
  }

  retry(id: string): void {
    this.pages.get(id)?.load();
  }

  // ── which one you're in ─────────────────────────────────────────────────────────────────────────────────────────

  select(id: string): void {
    if (!this.all().includes(id)) return;
    this.panel = undefined;
    this.deps.store.set({ selected: id });
    this.arrange();
    this.focus();
    this.deps.changed();
  }

  show(panel: AppPanel | undefined): void {
    if (panel?.show !== "add") this.stopAdding();
    if (panel?.show !== "ssh") this.folder = undefined;
    this.panel = panel;
    this.arrange();
    this.focus();
    this.deps.changed();
  }

  /** What you type goes to what you see. */
  private focus(): void {
    const window = this.attached;
    if (window && !window.isDestroyed() && window.isFocused() && !this.focusPage()) window.webContents.focus();
  }

  /** The window has the focus again: so has the page that lies over it, if there is one. */
  focusPage(): boolean {
    const page = this.shownPage();
    page?.view.webContents.focus();
    return page !== undefined;
  }

  private shownPage(): ElsewherePage | undefined {
    return this.panel || this.links.get(this.selected) !== "open" ? undefined : this.pages.get(this.selected);
  }

  /** The one you're in lies next to the strip. The others stay, unseen. */
  arrange(): void {
    const window = this.attached;
    if (!window || window.isDestroyed()) return;
    const [width = 0, height = 0] = window.getContentSize();
    const shown = this.shownPage();
    for (const page of this.pages.values()) {
      page.view.setBounds({ x: STRIP_WIDTH, y: 0, width: Math.max(0, width - STRIP_WIDTH), height });
      page.view.setVisible(page === shown);
    }
    this.tellThere();
  }

  /** Whether you're at the app now (packages/host's presence.ts). */
  presence(present: boolean): void {
    this.present = present;
    this.tellThere();
  }

  private tellThere(): void {
    const shown = this.shownPage();
    for (const page of this.pages.values()) page.say({ hear: "there", there: this.present && page === shown });
  }

  private tellNames(): void {
    const others = this.all().length > 1;
    for (const [id, page] of this.pages) page.say({ hear: "name", name: this.nameOf(id), others });
  }

  /** Ctrl+Tab: the next one, and the quick prompt goes along when it's open. */
  pressed(input: Pick<Electron.Input, "type" | "key" | "control" | "alt" | "meta" | "shift">): boolean {
    if (input.type !== "keyDown" || input.key !== "Tab" || !input.control || input.alt || input.meta || this.all().length < 2) return false;
    const all = this.all();
    const step = input.shift ? all.length - 1 : 1;
    const before = this.selected;
    const quick = this.quickOpen;
    this.select(all[(all.indexOf(before) + step) % all.length]!);
    if (quick) {
      this.sayQuick(before, false);
      this.sayQuick(this.selected, true);
    }
    return true;
  }

  /** The hotkey: the quick prompt of the ARIA you're in. */
  quick(): void {
    if (this.panel) this.show(undefined);
    this.sayQuick(this.selected, true);
  }

  /** ARIA here opened or closed its own. */
  quickIs(open: boolean): void {
    this.quickOpen = open;
  }

  private sayQuick(id: string, open: boolean): void {
    if (id === HERE) this.deps.quickHere(open);
    else this.tell(id, { hear: "quick", open });
  }

  // ── what a page says ────────────────────────────────────────────────────────────────────────────────────────────

  take(event: Electron.IpcMainEvent, raw: unknown): void {
    for (const page of this.pages.values()) if (page.id === event.sender.id) page.take(event, raw);
  }

  private heard(id: string, message: FromPageMessage): void {
    const known = this.deps.store.one(id);
    if (!known) return;
    switch (message.say) {
      case "hello": {
        this.greeted.add(id);
        this.tellThere();
        this.tellNames();
        const waiting = this.later.get(id);
        this.later.delete(id);
        if (waiting) this.tell(id, waiting);
        break;
      }
      case "needsYou":
        this.counts.set(id, message.count);
        this.deps.changed();
        break;
      case "toast": {
        const { say: _, ...toast } = message;
        this.deps.toast(this.seen(known), { type: "toast", priority: "blocking", ...toast });
        break;
      }
      case "quick":
        if (id === this.selected) this.quickOpen = message.open;
        break;
      case "folder":
        this.openFolder(id, message.path);
        break;
      case "signIn":
        void this.signIn(id, message.server, message.page);
        break;
    }
  }

  /** A toast was clicked: that ARIA, at that card. */
  clicked(id: string, { taskId, cardId }: Pick<ToastEvent, "taskId" | "cardId">): void {
    this.select(id);
    this.tell(id, { hear: "focus", ...(taskId ? { taskId } : {}), ...(cardId ? { cardId } : {}) });
  }

  private openFolder(id: string, path: string): void {
    // Only where you are: a page behind has no business with your screen.
    if (id !== this.selected || /[\p{Cc}]/u.test(path)) return;
    const ssh = this.deps.store.one(id)?.ssh;
    if (ssh) {
      this.deps.openEditor(editorLink(ssh, path));
      return;
    }
    this.show({ show: "ssh", id });
    this.folder = { id, path };
  }

  setSsh(id: string, name: string): void {
    if (name && !isSshName(name)) throw new Error(`"${name}" isn't something SSH can call a computer. One looks like aria@homeserver.`);
    this.deps.store.change(id, { ssh: name || undefined });
    const { folder } = this;
    if (this.panel?.show === "ssh") this.show(undefined);
    if (name && folder?.id === id) this.deps.openEditor(editorLink(name, folder.path));
    this.deps.changed();
  }

  private async signIn(id: string, server: string, page: string): Promise<void> {
    const say = (address?: string) => this.pages.get(id)?.say({ hear: "signedIn", server, ...(address ? { address } : {}) });
    if (id !== this.selected) return;
    this.waitingSignIn?.();
    const waiting = await waitForAnswer(page);
    if (!waiting) {
      // It says so, and you paste the address, as in a browser.
      if (URL.canParse(page) && new URL(page).protocol === "https:") this.deps.openPage(page);
      say();
      return;
    }
    this.waitingSignIn = waiting.stop;
    this.deps.openPage(page);
    const address = await waiting.answer;
    if (this.waitingSignIn === waiting.stop) this.waitingSignIn = undefined;
    say(address);
  }

  private async mayListen(id: string): Promise<boolean> {
    const known = this.deps.store.one(id);
    if (!known || id !== this.selected) return false;
    if (known.microphone) return true;
    if (!(await this.deps.askMicrophone(known.name))) return false;
    this.setMicrophone(id, true);
    return true;
  }

  setMicrophone(id: string, on: boolean): void {
    this.deps.store.change(id, { microphone: on || undefined });
    this.deps.changed();
  }

  // ── adding, changing and removing one ───────────────────────────────────────────────────────────────────────────

  async add(link: string, typedCode: string | undefined): Promise<void> {
    const turn = ++this.turn;
    this.panel = { show: "add" };
    const said = readAppLink(link);
    try {
      const address = addressOf(said?.address ?? link);
      const code = said?.code ?? typedCode;
      if (!code) throw new Error("Type the short code too, or paste the whole link.");
      this.to({ step: "looking", address });
      const met = await meet(address, this.deps.now());
      if (turn !== this.turn) return;
      this.meeting = { address, code, met };
      if (said?.fingerprint && said.fingerprint !== met.fingerprint) {
        throw new Error(`Something else answers at ${new URL(address).host} than the ARIA this link is from. Don't go on: somebody may be in between.`);
      }
      if (said?.fingerprint) await this.pair(turn);
      else this.to({ step: "compare", address, name: met.name, fingerprint: met.fingerprint });
    } catch (error) {
      if (turn === this.turn) this.to({ step: "failed", error: words(error) });
    }
  }

  /** You compared the fingerprint, and it's the same. */
  async same(): Promise<void> {
    if (this.adding?.step !== "compare" || !this.meeting) return;
    const turn = this.turn;
    try {
      await this.pair(turn);
    } catch (error) {
      if (turn === this.turn) this.to({ step: "failed", error: words(error) });
    }
  }

  private async pair(turn: number): Promise<void> {
    const { address, code, met } = this.meeting!;
    // Before that ARIA lets anything in: a key that can't be kept would be lost.
    sealKey(this.deps.cipher, "x".repeat(40));
    const { request, digits } = await giveCode(address, met.authority, { code, name: `${os.hostname().slice(0, 24)} (ARIA app)`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    if (turn !== this.turn) return;
    this.to({ step: "waiting", address, name: met.name, digits });
    const key = await waitForKey(address, met.authority, request, { stopped: () => turn !== this.turn });
    if (!key || turn !== this.turn) return;
    const sealed = sealKey(this.deps.cipher, key);
    const { known } = this.deps.store.get();
    // The same ARIA again (it forgot this app, or moved): in its own place, with the name you gave it.
    const same = known.find((one) => sameAuthority(one.authority, met.authority));
    // Another one where one was (its certificate was made again): in that place too, but nothing you allowed or left in the one before is its.
    const before = same ?? known.find((one) => one.address === address);
    const id = same?.id ?? randomUUID();
    const one: KnownAria = { ...(same ?? { name: before?.name ?? this.freeName(met.name), ...(before?.ssh ? { ssh: before.ssh } : {}) }), id, address, authority: met.authority, key: sealed };
    const old = before && this.pages.get(before.id);
    if (before) this.drop(before.id);
    this.deps.store.set({ known: before ? known.map((other) => (other === before ? one : other)) : [...known, one] });
    if (!same) void this.forget(old);
    this.adding = undefined;
    this.meeting = undefined;
    this.open(id);
    this.select(id);
    this.tellNames();
  }

  stopAdding(): void {
    this.turn++;
    this.adding = undefined;
    this.meeting = undefined;
  }

  private to(adding: Adding): void {
    this.adding = adding;
    this.arrange();
    this.deps.changed();
  }

  private freeName(wanted: string): string {
    const taken = new Set([this.deps.nameHere, ...this.deps.store.get().known.map((one) => one.name)]);
    const name = wanted.slice(0, 36) || "ARIA";
    for (let n = 1; ; n++) {
      const free = n === 1 ? name : `${name} ${n}`;
      if (!taken.has(free)) return free;
    }
  }

  rename(id: string, name: string): void {
    this.deps.store.change(id, { name });
    this.tellNames();
    this.deps.changed();
  }

  /** It has another address now. It has to be the same ARIA. */
  async move(id: string, typed: string): Promise<void> {
    const known = this.deps.store.one(id);
    if (!known) return;
    const address = addressOf(typed);
    const met = await meet(address, this.deps.now());
    if (!sameAuthority(met.authority, known.authority)) throw new Error(`Another ARIA answers at ${new URL(address).host} than ${known.name}. To use that one, add it.`);
    this.drop(id);
    this.deps.store.change(id, { address });
    this.open(id);
    this.arrange();
    this.deps.changed();
  }

  async remove(id: string): Promise<void> {
    const page = this.pages.get(id);
    const { known, here } = this.deps.store.get();
    const left = known.filter((one) => one.id !== id);
    this.deps.store.set({ known: left, selected: this.selected === id ? (here ? HERE : (left[0]?.id ?? HERE)) : this.selected });
    this.drop(id);
    this.tellNames();
    this.arrange();
    this.deps.changed();
    await this.forget(page);
  }

  private async forget(page: ElsewherePage | undefined): Promise<void> {
    await page?.forget().catch((error: unknown) => this.deps.warn(`What was kept of an ARIA elsewhere couldn't be deleted: ${words(error)}`));
  }

  stop(): void {
    this.waitingSignIn?.();
    this.turn++;
    for (const id of [...this.pages.keys()]) this.drop(id);
  }
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** Certificates that differ only in how they're written are the same. */
const sameAuthority = (a: string, b: string): boolean => a.replace(/\s/g, "") === b.replace(/\s/g, "");
