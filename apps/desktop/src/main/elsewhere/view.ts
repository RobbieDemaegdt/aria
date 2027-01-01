/**
 * The page of one ARIA elsewhere, in the app's window (docs/linux-plan.md, "The app on another ARIA"). It's that ARIA's own page, so it always
 * fits its version. That computer can be broken into, so the page gets as little here as a website, and less: storage of its own, one
 * server it can reach, known by the authority from the day you added it, no other page, no file, no device but a microphone you said
 * yes to. Its key isn't in the page: the app puts it on each request.
 */
import { X509Certificate } from "node:crypto";
import { session, WebContentsView, type Session } from "electron";
import { FromPageMessage, type ElsewhereLink, type ToPageMessage } from "@aria/protocol";
import { IN_APP_CHANNELS } from "../../shared/in-app-channels.ts";
import { allowsPermission } from "../hardening.ts";
import type { KnownAria } from "./app-file.ts";
import { isThatAria, parseCertificate } from "./trust.ts";

const RETRY_MS = [2_000, 5_000, 10_000, 30_000];
/** So many messages or web pages in ten seconds is more than a page of ARIA has to say. */
const PER_TEN_SECONDS = { toast: 20, folder: 3, signIn: 3, page: 6 } as const;

export interface ViewDeps {
  preload: string;
  /** The key to it now, or nothing while it can't be read. */
  key(): string | undefined;
  known(): KnownAria;
  heard(message: FromPageMessage): void;
  /** Another load begins: the page there was doesn't listen anymore. */
  leaves(): void;
  link(link: ElsewhereLink): void;
  openPage(url: string): void;
  /** Whether its page may use the microphone. Asks you the first time. */
  mayListen(): Promise<boolean>;
  /** A key you pressed there, before the page has it. True: it's the app's. */
  pressed(input: Electron.Input): boolean;
  now(): number;
}

/** Each ARIA's own storage, by its id. */
export const partitionOf = (id: string): string => `persist:aria-elsewhere-${id}`;

export class ElsewherePage {
  readonly view: WebContentsView;
  private readonly session: Session;
  private readonly origin: string;
  private readonly authority: X509Certificate;
  private link: ElsewhereLink = "connecting";
  private strange = false;
  /** The last load failed. Chromium's own page about that then loads well, and says so. */
  private missed = false;
  private tries = 0;
  private timer: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly recent = new Map<string, number[]>();

  constructor(private readonly deps: ViewDeps) {
    const known = deps.known();
    this.origin = known.address;
    this.authority = new X509Certificate(known.authority);
    this.session = session.fromPartition(partitionOf(known.id));
    this.closeOff(this.session);
    this.view = new WebContentsView({
      webPreferences: {
        preload: deps.preload,
        session: this.session,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: true,
      },
    });
    this.view.setBackgroundColor("#0d1117");
    this.view.setVisible(false);
    const { webContents } = this.view;
    webContents.setWindowOpenHandler(({ url }) => {
      if (this.within("page")) deps.openPage(url);
      return { action: "deny" };
    });
    // It never becomes another page, and has no page in it.
    for (const event of ["will-navigate", "will-frame-navigate", "will-redirect"] as const) {
      webContents.on(event as "will-navigate", (details) => {
        if (!this.isOwn(details.url)) details.preventDefault();
      });
    }
    // A connection between browsers goes around the requests that are looked at below.
    webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    webContents.on("will-attach-webview", (event) => event.preventDefault());
    webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) deps.leaves();
    });
    webContents.on("did-finish-load", () => this.loaded());
    webContents.on("did-fail-load", (_event, code, _text, _url, isMainFrame) => {
      // -3: it was stopped for another load.
      if (isMainFrame && code !== -3) this.failed();
    });
    webContents.on("render-process-gone", () => this.failed());
    webContents.on("before-input-event", (event, input) => {
      if (deps.pressed(input)) event.preventDefault();
    });
  }

  get id(): number {
    return this.view.webContents.id;
  }

  /** Loads its page, or tries again now. */
  load(): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.strange = false;
    this.missed = false;
    if (!this.deps.key()) {
      this.to("locked");
      return;
    }
    if (this.link !== "away") this.to("connecting");
    // A failure comes as `did-fail-load`.
    this.view.webContents.loadURL(`${this.origin}/`).catch(() => undefined);
  }

  say(message: ToPageMessage): void {
    if (!this.closed && !this.view.webContents.isDestroyed()) this.view.webContents.send(IN_APP_CHANNELS.hear, message);
  }

  /** A message from a page: only when it's this one's, and one of those there are. */
  take(event: Electron.IpcMainEvent, raw: unknown): void {
    const frame = event.senderFrame;
    if (!frame || frame !== this.view.webContents.mainFrame || !this.isOwn(frame.url)) return;
    const said = FromPageMessage.safeParse(raw);
    if (!said.success) return;
    const { data } = said;
    if ((data.say === "toast" || data.say === "folder" || data.say === "signIn") && !this.within(data.say)) return;
    // This page knows the app, which tells it whether you're there. So it can go on at full speed behind another one.
    if (data.say === "hello") this.view.webContents.setBackgroundThrottling(false);
    this.deps.heard(data);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
  }

  /** What was kept of it here: its drafts, and which screen was open. */
  async forget(): Promise<void> {
    this.close();
    await this.session.clearStorageData();
    await this.session.clearCache();
  }

  private isOwn(url: string): boolean {
    return URL.canParse(url) && new URL(url).origin === this.origin;
  }

  private within(what: keyof typeof PER_TEN_SECONDS): boolean {
    const now = this.deps.now();
    const recent = (this.recent.get(what) ?? []).filter((at) => now - at < 10_000);
    const ok = recent.length < PER_TEN_SECONDS[what];
    this.recent.set(what, ok ? [...recent, now] : recent);
    return ok;
  }

  private to(link: ElsewhereLink): void {
    if (this.link === link || this.closed) return;
    this.link = link;
    this.deps.link(link);
  }

  private loaded(): void {
    if (this.link === "removed" || this.missed) return;
    this.tries = 0;
    this.to("open");
  }

  private failed(): void {
    this.missed = true;
    if (this.closed || this.link === "removed") return;
    this.to(this.strange ? "stranger" : "away");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)]);
    this.timer.unref();
  }

  private closeOff(own: Session): void {
    // In your own network: a proxy has no business with it.
    void own.setProxy({ mode: "direct" });
    own.setCertificateVerifyProc((request, answer) => {
      const { hostname } = new URL(this.origin);
      const known = request.hostname === hostname && isThatAria(parseCertificate(request.certificate.data), this.authority, hostname, this.deps.now());
      answer(known ? 0 : -2);
      if (known) return;
      this.strange = true;
      // Also when it takes the place of one that's open: its page asks again and again, and what's on it is from before.
      if (this.link === "open") this.failed();
    });
    own.webRequest.onBeforeRequest((details, answer) => {
      const { protocol, pathname } = new URL(details.url);
      const own = this.isOwn(details.url) || protocol === "data:" || protocol === "blob:" || protocol === "devtools:";
      // ARIA's service worker keeps its page on a phone, and shows that one when ARIA doesn't answer. Here the app says so itself, and what's
      // shown is always from the ARIA that has the right certificate now.
      answer({ cancel: !own || pathname === "/sw.js" });
    });
    own.webRequest.onBeforeSendHeaders((details, answer) => {
      const requestHeaders = Object.fromEntries(Object.entries(details.requestHeaders).filter(([name]) => name.toLowerCase() !== "authorization"));
      const key = this.isOwn(details.url) && new URL(details.url).pathname.startsWith("/api/") ? this.deps.key() : undefined;
      answer({ requestHeaders: key ? { ...requestHeaders, Authorization: `Bearer ${key}` } : requestHeaders });
    });
    own.webRequest.onCompleted((details) => {
      // It doesn't know this app anymore.
      if (details.statusCode === 401 && this.isOwn(details.url) && this.deps.key()) this.to("removed");
    });
    own.setPermissionRequestHandler((_contents, permission, answer, details) => {
      // Nothing else: also not the whole screen, where the strip wouldn't say which ARIA it is.
      if (!allowsPermission(permission, "mediaTypes" in details ? details.mediaTypes : undefined)) return answer(false);
      this.deps.mayListen().then(answer, () => answer(false));
    });
    own.setPermissionCheckHandler((_contents, permission, _origin, details) => permission === "media" && details.mediaType === "audio" && this.deps.known().microphone === true);
    own.setDevicePermissionHandler(() => false);
    own.on("will-download", (event) => event.preventDefault());
  }
}
