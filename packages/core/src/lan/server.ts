/**
 * ARIA's server for other devices on the network (docs/lan-access-plan.md, D109): the web client's files, adding a device,
 * and for a device that was added, the same actions and events as the window has. HTTPS only.
 *
 * What it lets through, from the outside in: a private address that isn't this PC's own (a task on this PC has no business
 * here), a request for one of this PC's names, a device's token, and for each action the level the table gives it.
 */
import { createReadStream, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import type { AddressInfo, Socket } from "node:net";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { ACTION_NAMES, CALL_ID_HEADER, forHost, type ActionName, type LanAnswer, type LanRefusal, type LanState } from "@aria/protocol";
import type { ActionTable, Asker } from "../api/actions.ts";
import type { Logger } from "../util/logger.ts";
import { isPrivateAddress, type LanCertificates } from "./certificates.ts";
import type { LanDevices, StoredDevice } from "./devices.ts";
import type { Ends } from "./own-machine.ts";
import type { Pairing } from "./pairing.ts";
import type { EventStream } from "./stream.ts";

const zip = promisify(gzip);
const MB = 1024 * 1024;
const BODY_LIMIT = MB;
/** From a device that isn't added yet: a code and a name. */
const STRANGER_LIMIT = 4_096;
/** The actions whose input holds a file. Base64 makes it a third larger than ARIA's own limits, and the quotes in a settings file count twice. */
const LARGE_BODIES: Partial<Record<ActionName, number>> = { savePastedAttachment: 36 * MB, transcribeAudio: 15 * MB, checkSettings: 9 * MB };
/** A page that has this much waiting to be sent isn't reading. */
const BEHIND_LIMIT = 4 * MB;
const BEAT_MS = 20_000;
/** Longer than the events that a page missed are kept, mostly. */
const GONE_MS = 10 * 60_000;
/** Answers kept per device, for a call that's asked again because its answer got lost. */
const ANSWERS_KEPT = 200;
/** Wrong codes and tokens from one address, per minute. */
const FAILURES = 30;

/** The state without what only the PC's screen may show. */
export function forDevices(state: LanState): LanState {
  const { pairing: _pairing, networks: _networks, ...rest } = state;
  return rest;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

const LAN_ANSWERS: ReadonlySet<ActionName> = new Set(["getLanState", "removeDevice"]);

/** The window's own policy (index.html), and no other page may put this one in a frame. */
const PAGE_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const REFUSED: Record<LanRefusal, string> = {
  unpaired: "This device isn't added to ARIA, or not anymore.",
  look: "This device can only look. You can change that on the PC, in Customize › General › Devices.",
  pc: "This needs the PC itself.",
  pin: "This is a sensitive change: your PIN first.",
  pin_locked: "Too many wrong PINs. Allow this device to try again on the PC, in Customize › General › Devices.",
  no_pin: "Sensitive changes from another device need a PIN. Set one on the PC, in Customize › General › Devices.",
  refused: "ARIA doesn't take this request.",
};

/** The same from a server, where it's decided at the terminal. */
const refusedBy = (command: string): Record<LanRefusal, string> => ({
  ...REFUSED,
  look: `This device can only look. You can change that on the server: sudo ${command} devices access`,
  pc: "This can only be done on the server itself.",
  pin_locked: `Too many wrong PINs. Allow this device to try again on the server: sudo ${command} devices unlock`,
  no_pin: `Sensitive changes need a PIN. Set one on the server: sudo ${command} devices pin`,
});

export interface LanServerDeps {
  actions: () => ActionTable;
  devices: LanDevices;
  pairing: Pairing;
  stream: EventStream;
  /** The folder of the built web client. */
  webRoot: string;
  /** What it's called on a home screen. */
  appName: string;
  /** A server's command, which its page and its answers name (lan.ts). */
  command?: string | undefined;
  authorityCert: () => string;
  /** This PC's name on the network, and its addresses. */
  names: () => readonly string[];
  /** Lets this PC reach its own server: tests only. */
  allowOwnAddress?: boolean;
  /** Whether a connection from this PC is yours. Without it none is, since a task could make one. */
  fromYou?: (ends: Ends) => boolean;
  /**
   * Whether somebody comes in by a network you chose. An address says which one ARIA listens on, but Linux takes what's for that address on
   * every other network as well: from a neighbour there, or one of the machine's own containers. Without it, everyone does.
   */
  byChosenNetwork?: (remote: string) => Promise<boolean>;
  /** A device came, went, showed ARIA or put it away. */
  changed: () => void;
  log: () => Logger | undefined;
  now: () => number;
}

/** The name in the request, without its port. */
const hostOf = (req: IncomingMessage): string => (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();

/** What a browser needs to put ARIA on a home screen as an app of its own (D111). */
const manifest = (name: string) => ({
  id: "/",
  name,
  short_name: name,
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#0d1117",
  theme_color: "#0d1117",
  // The art keeps clear of the edges, so a round mask fits too.
  icons: [192, 512].flatMap((size) => ["any", "maskable"].map((purpose) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose }))),
});

interface Page {
  deviceId: string;
  /** The device's own address. */
  from: string | undefined;
  visible: boolean;
  close(): void;
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly refused: LanRefusal = "refused",
  ) {
    super(message);
  }
}

/**
 * Has each connection wait until it's known by which network it came. Nothing is read or said before that, not even the certificate: the
 * server's own steps come after it. (`pauseOnConnect` keeps what's sent meanwhile.)
 */
function waitAtTheDoor(server: https.Server, byChosenNetwork: (remote: string) => Promise<boolean>): void {
  const steps = server.listeners("connection") as Array<(this: https.Server, socket: Socket) => void>;
  server.removeAllListeners("connection");
  server.on("connection", (socket: Socket) => {
    // They may leave while they wait.
    const left = () => socket.destroy();
    socket.on("error", left);
    byChosenNetwork(socket.remoteAddress ?? "").then((chosen) => {
      if (!chosen || socket.destroyed) return left();
      socket.off("error", left);
      for (const step of steps) step.call(server, socket);
    }, left);
  });
}

export class LanServer {
  private servers: https.Server[] = [];
  private readonly sockets = new Set<Socket>();
  /** The pages that have a stream open, by the id each made for itself. */
  private readonly pages = new Map<string, Page>();
  private readonly answers = new Map<string, Map<string, Promise<LanAnswer>>>();
  private readonly failures = new Map<string, { since: number; count: number }>();
  private readonly zipped = new Map<string, Promise<Buffer>>();
  private beat: NodeJS.Timeout | undefined;
  private readonly gone = new Set<NodeJS.Timeout>();
  /** Why a request is refused, in words that fit a PC or a server. */
  private readonly refused: Record<LanRefusal, string>;

  constructor(private readonly deps: LanServerDeps) {
    this.refused = deps.command ? refusedBy(deps.command) : REFUSED;
  }

  /** Listens on each address (never on all of them at once: only these are private). The addresses it got. */
  async listen(addresses: readonly string[], port: number, certificates: LanCertificates): Promise<{ address: string; port: number }[]> {
    const got: { address: string; port: number }[] = [];
    const failed: Error[] = [];
    for (const address of addresses) {
      const server = https.createServer(
        { key: certificates.server.key, cert: certificates.server.cert + certificates.authority.cert, minVersion: "TLSv1.2", headersTimeout: 10_000, requestTimeout: 120_000, pauseOnConnect: this.deps.byChosenNetwork !== undefined },
        (req, res) => void this.handle(req, res),
      );
      server.maxConnections = 100;
      server.on("connection", (socket: Socket) => {
        if (!this.allowed(socket)) {
          socket.destroy();
          return;
        }
        this.sockets.add(socket);
        socket.on("close", () => this.sockets.delete(socket));
        // Not a device that has ARIA open already: that's not the one you're adding.
        if (![...this.pages.values()].some((page) => page.from === socket.remoteAddress)) this.deps.pairing.reached();
      });
      // A browser that doesn't take the certificate, or a port scan: nothing to say.
      server.on("tlsClientError", (_error, socket) => socket.destroy());
      if (this.deps.byChosenNetwork) waitAtTheDoor(server, this.deps.byChosenNetwork);
      try {
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject);
          server.listen(port, address, resolve);
        });
        server.removeAllListeners("error");
        server.on("error", (error) => this.deps.log()?.warn(`The server on ${address} had an error: ${error.message}`));
        this.servers.push(server);
        got.push({ address, port: (server.address() as AddressInfo).port });
      } catch (error) {
        failed.push(error as Error);
      }
    }
    if (got.length === 0 && failed[0]) throw failed[0];
    this.beat = setInterval(() => this.deps.stream.beat(), BEAT_MS);
    this.beat.unref();
    return got;
  }

  async close(): Promise<void> {
    clearInterval(this.beat);
    for (const timer of this.gone) clearTimeout(timer);
    this.gone.clear();
    const servers = this.servers;
    this.servers = [];
    for (const page of [...this.pages.values()]) page.close();
    const closed = servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())));
    for (const socket of this.sockets) socket.destroy();
    await Promise.all(closed);
  }

  /** The device was removed, or its access changed: its pages have to come in again. */
  drop(deviceId: string): void {
    this.answers.delete(deviceId);
    for (const page of [...this.pages.values()]) if (page.deviceId === deviceId) page.close();
  }

  connected(deviceId: string): boolean {
    return [...this.pages.values()].some((page) => page.deviceId === deviceId);
  }

  anyone(): boolean {
    return this.pages.size > 0;
  }

  /** Someone looks at ARIA on a device now. */
  watched(): boolean {
    return [...this.pages.values()].some((page) => page.visible);
  }

  private allowed(socket: Socket): boolean {
    const remote = socket.remoteAddress;
    if (!remote || !isPrivateAddress(remote)) return false;
    if (this.deps.allowOwnAddress) return true;
    const plain = remote.replace(/^::ffff:/i, "");
    // Every address of this PC, also one ARIA doesn't answer on: a program can choose which one it comes from.
    const own = plain.startsWith("127.") || this.deps.names().includes(plain) || Object.values(os.networkInterfaces()).some((infos) => infos?.some((info) => info.address === plain));
    return !own || (this.deps.fromYou?.(socket) ?? false);
  }

  // ── requests ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Cache-Control", "no-store");
    try {
      this.checkHost(req);
      const url = new URL(req.url ?? "/", "https://aria.invalid");
      if (!url.pathname.startsWith("/api/")) return await this.file(req, res, url.pathname);
      if (req.method === "GET" && url.pathname === "/api/events") return this.events(req, res, url.searchParams);
      if (req.method !== "POST" || !/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new Refusal(405, this.refused.refused);
      const route = url.pathname.slice("/api/".length);
      if (route === "pair") return await this.pair(req, res);
      if (route === "claim") return await this.claim(req, res);
      const device = this.device(req);
      if (route.startsWith("call/")) return await this.call(req, res, device, route.slice("call/".length));
      if (route === "pin") return await this.pin(req, res, device);
      if (route === "presence") return await this.presence(req, res, device);
      throw new Refusal(404, this.refused.refused);
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (!(error instanceof Refusal)) this.deps.log()?.warn(`A request from a device failed: ${error instanceof Error ? error.message : String(error)}`);
      const refusal = error instanceof Refusal ? error : new Refusal(500, "ARIA couldn't answer.");
      // The rest of a body that's too large isn't read.
      if (refusal.status === 413) res.setHeader("Connection", "close");
      await this.json(req, res, { ok: false, refused: refusal.refused, error: refusal.message } satisfies LanAnswer, refusal.status);
    }
  }

  /** Only for a name or an address of this PC: another website whose name was pointed here isn't answered. */
  private checkHost(req: IncomingMessage): void {
    if (!this.deps.names().includes(hostOf(req))) throw new Refusal(421, this.refused.refused);
  }

  private device(req: IncomingMessage): StoredDevice {
    const from = req.socket.remoteAddress ?? "";
    this.checkFailures(from);
    const token = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? "")?.[1];
    const device = this.deps.devices.byToken(token);
    if (device) return device;
    if (token) this.failed(from);
    throw new Refusal(401, this.refused.unpaired, "unpaired");
  }

  private checkFailures(from: string): void {
    const entry = this.failures.get(from);
    if (entry && this.deps.now() - entry.since < 60_000 && entry.count >= FAILURES) throw new Refusal(429, "Too many tries. Wait a minute.");
  }

  private failed(from: string): void {
    const now = this.deps.now();
    for (const [address, entry] of this.failures) if (now - entry.since >= 60_000) this.failures.delete(address);
    const entry = this.failures.get(from) ?? { since: now, count: 0 };
    entry.count++;
    this.failures.set(from, entry);
  }

  private async body(req: IncomingMessage, limit = BODY_LIMIT): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) throw new Refusal(413, "That's too large to send.");
      chunks.push(chunk);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new Refusal(400, this.refused.refused);
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Refusal(400, this.refused.refused);
    return parsed as Record<string, unknown>;
  }

  private async json(req: IncomingMessage, res: ServerResponse, value: unknown, status = 200): Promise<void> {
    let body = Buffer.from(JSON.stringify(value));
    if (body.length > 1_024 && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
      body = await zip(body);
      res.setHeader("Content-Encoding", "gzip");
    }
    res.writeHead(status, { "Content-Type": "application/json", "Content-Length": body.length });
    res.end(body);
  }

  // ── adding a device ──────────────────────────────────────────────────────────────────────────────────────────────

  private async pair(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const from = req.socket.remoteAddress ?? "";
    this.checkFailures(from);
    const { code, name, timeZone } = await this.body(req, STRANGER_LIMIT);
    if (typeof code !== "string" || code.length > 200 || typeof name !== "string" || name.length > 200) throw new Refusal(400, this.refused.refused);
    const answer = this.deps.pairing.ask(code, name, typeof timeZone === "string" ? timeZone : undefined);
    if (!answer.ok) this.failed(from);
    await this.json(req, res, answer);
  }

  private async claim(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { request } = await this.body(req, STRANGER_LIMIT);
    await this.json(req, res, typeof request === "string" && request.length <= 200 ? this.deps.pairing.claim(request) : { state: "refused" });
  }

  // ── a device's requests ──────────────────────────────────────────────────────────────────────────────────────────

  private async call(req: IncomingMessage, res: ServerResponse, device: StoredDevice, name: string): Promise<void> {
    if (!(ACTION_NAMES as readonly string[]).includes(name)) throw new Refusal(404, this.refused.refused);
    const action = name as ActionName;
    const { input } = await this.body(req, LARGE_BODIES[action]);
    const page = String(req.headers["x-aria-page"] ?? "");
    const refused = this.refusal(device, action, input);
    if (refused) {
      await this.json(req, res, { ok: false, refused, error: this.refused[refused] } satisfies LanAnswer);
      return;
    }
    const id = String(req.headers[CALL_ID_HEADER] ?? "");
    if (!/^[\w-]{8,64}$/.test(id)) throw new Refusal(400, this.refused.refused);
    const answers = this.answers.get(device.id) ?? new Map<string, Promise<LanAnswer>>();
    this.answers.set(device.id, answers);
    let answer = answers.get(id);
    if (!answer) {
      answer = this.run(action, input, { device: device.name, page });
      // Reading twice does no harm, and what's read can be large.
      if (this.deps.actions()[action].fixedLevel !== "look") answers.set(id, answer);
      for (const old of answers.keys()) {
        if (answers.size <= ANSWERS_KEPT) break;
        answers.delete(old);
      }
    }
    const value = await answer;
    this.deps.stream.mark(page);
    await this.json(req, res, value);
  }

  /** Whether this device may do this now. An input that isn't valid passes: the action itself says what's wrong with it. */
  private refusal(device: StoredDevice, action: ActionName, input: unknown): LanRefusal | undefined {
    const entry = this.deps.actions()[action];
    let level = entry.fixedLevel;
    if (!level) {
      try {
        level = entry.level(input);
      } catch {
        level = "sensitive";
      }
    }
    if (level === "pc") return "pc";
    if (level === "look") return undefined;
    if (device.access === "look") return "look";
    if (level === "act" || this.deps.devices.unlocked(device.id)) return undefined;
    if (!this.deps.devices.hasPin()) return "no_pin";
    return device.pinLocked ? "pin_locked" : "pin";
  }

  private async run(action: ActionName, input: unknown, asker: Asker): Promise<LanAnswer> {
    const { stream } = this.deps;
    // What was done from where, and never what was in it.
    if (this.deps.actions()[action].fixedLevel !== "look" && action !== "setUiState") this.deps.log()?.info(`${asker.device}: ${action}`);
    try {
      const value = await this.does(action, input, asker);
      return { ok: true, seq: stream.last, ...(value === undefined ? {} : { value }) };
    } catch (error) {
      return { ok: false, seq: stream.last, error: forHost(this.deps.command, error instanceof Error ? error.message : String(error)) };
    }
  }

  private does(action: ActionName, input: unknown, asker: Asker): unknown {
    const { stream } = this.deps;
    const { page } = asker;
    // Which screen is open is each device's own business: it keeps that itself.
    if (action === "setUiState") return undefined;
    if (action === "releaseConductorTranscript") stream.follow(page, "no inspector");
    // Before the read: a step that comes while it's read isn't lost.
    if (action === "getConductorTranscript") stream.follow(page, "inspector");
    const taskId = (input as { taskId?: unknown } | undefined)?.taskId;
    if (action === "getTranscript" && typeof taskId === "string") stream.follow(page, { taskId });
    const answer = this.deps.actions()[action].run(input, asker);
    // Every answer about the devices goes without the code for adding one.
    return LAN_ANSWERS.has(action) ? Promise.resolve(answer as LanState | Promise<LanState>).then(forDevices) : answer;
  }

  private async pin(req: IncomingMessage, res: ServerResponse, device: StoredDevice): Promise<void> {
    const { pin } = await this.body(req);
    if (device.access === "look") throw new Refusal(403, this.refused.look, "look");
    const answer = typeof pin === "string" && pin.length <= 20 ? this.deps.devices.tryPin(device.id, pin) : "wrong";
    if (answer === "locked") this.deps.changed();
    await this.json(req, res, { answer });
  }

  private async presence(req: IncomingMessage, res: ServerResponse, device: StoredDevice): Promise<void> {
    const { visible, trusts } = await this.body(req);
    const page = this.pages.get(String(req.headers["x-aria-page"] ?? ""));
    if (typeof trusts === "boolean" && this.deps.devices.says(device.id, trusts)) this.deps.changed();
    if (page && page.deviceId === device.id && page.visible !== (visible === true)) {
      page.visible = visible === true;
      this.deps.changed();
    }
    await this.json(req, res, {});
  }

  private events(req: IncomingMessage, res: ServerResponse, query: URLSearchParams): void {
    const device = this.device(req);
    const id = String(req.headers["x-aria-page"] ?? "");
    if (!/^[\w-]{8,64}$/.test(id)) throw new Refusal(400, this.refused.refused);
    // Another device can't take this one's place under the same id.
    if (this.pages.has(id) && this.pages.get(id)!.deviceId !== device.id) throw new Refusal(409, this.refused.refused);
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    res.writeHead(200, { "Content-Type": "application/x-ndjson", "X-Accel-Buffering": "no" });
    this.deps.devices.cameBy(device.id, hostOf(req), /Android|iPhone|iPad|Mobile/.test(req.headers["user-agent"] ?? ""));
    const trusts = query.get("trusts");
    if (trusts === "1" || trusts === "0") this.deps.devices.says(device.id, trusts === "1");
    const after = Number(query.get("after") ?? Number.NaN);
    const page: Page = { deviceId: device.id, from: req.socket.remoteAddress, visible: query.get("visible") === "1", close: () => res.destroy() };
    this.pages.set(id, page);
    const leave = this.deps.stream.connect(
      id,
      { write: (text) => (res.write(text), res.writableLength < BEHIND_LIMIT), end: () => res.destroy() },
      { run: query.get("run") ?? undefined, after: Number.isSafeInteger(after) ? after : undefined, tasks: (query.get("tasks") ?? "").split(",").filter(Boolean).slice(0, 50), inspecting: query.get("inspecting") === "1", toasts: query.get("toasts") === "1" },
    );
    res.on("close", () => {
      leave();
      if (this.pages.get(id) === page) {
        this.pages.delete(id);
        this.leftBehind(id, device.name);
      }
      this.deps.changed();
    });
    this.deps.changed();
  }

  /** A page that doesn't come back can't close its inspector anymore. A phone in a pocket for a moment does come back. */
  private leftBehind(id: string, device: string): void {
    const timer = setTimeout(() => {
      this.gone.delete(timer);
      if (!this.pages.has(id)) void this.deps.actions().releaseConductorTranscript.run(undefined, { device, page: id });
    }, GONE_MS);
    timer.unref();
    this.gone.add(timer);
  }

  /** A server's page says whose it is: it has words of its own, also before a device is let in. */
  private read(file: string): Buffer {
    const { command } = this.deps;
    if (!command || path.extname(file) !== ".html") return readFileSync(file);
    return Buffer.from(readFileSync(file, "utf8").replace(/<html\b/, `<html data-server="${command}"`));
  }

  // ── the web client's files ───────────────────────────────────────────────────────────────────────────────────────

  private async file(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    if (req.method !== "GET" && req.method !== "HEAD") throw new Refusal(405, this.refused.refused);
    if (pathname === "/aria-ca.crt") {
      const certificate = Buffer.from(this.deps.authorityCert());
      res.writeHead(200, { "Content-Type": "application/x-x509-ca-cert", "Content-Disposition": 'attachment; filename="aria-ca.crt"', "Content-Length": certificate.length });
      res.end(req.method === "HEAD" ? undefined : certificate);
      return;
    }
    if (pathname === "/manifest.webmanifest") {
      res.writeHead(200, { "Content-Type": TYPES[".webmanifest"]! });
      res.end(req.method === "HEAD" ? undefined : JSON.stringify(manifest(this.deps.appName)));
      return;
    }
    const root = path.resolve(this.deps.webRoot);
    let name: string;
    try {
      name = decodeURIComponent(pathname === "/" ? "/web.html" : pathname);
    } catch {
      throw new Refusal(400, this.refused.refused);
    }
    const file = path.join(root, name);
    const type = TYPES[path.extname(file).toLowerCase()];
    // The window's own page isn't one of these: it needs the window.
    if (!type || name.includes("\0") || !file.startsWith(root + path.sep) || path.basename(file) === "index.html") throw new Refusal(404, "Not found");
    let size: number;
    try {
      const stat = statSync(file);
      if (!stat.isFile()) throw new Error("not a file");
      size = stat.size;
    } catch {
      throw new Refusal(404, "Not found");
    }
    res.setHeader("Content-Type", type);
    if (path.extname(file) === ".html") res.setHeader("Content-Security-Policy", PAGE_POLICY);
    // Their names change with what's in them.
    else if (name.startsWith("/assets/")) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    if (/^(text|application)\//.test(type) && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
      // Once per file: they don't change while ARIA runs.
      const ready = this.zipped.get(file) ?? zip(this.read(file));
      this.zipped.set(file, ready);
      const body = await ready;
      res.writeHead(200, { "Content-Encoding": "gzip", "Content-Length": body.length });
      res.end(body);
      return;
    }
    if (path.extname(file) === ".html") {
      res.end(this.read(file));
      return;
    }
    res.writeHead(200, { "Content-Length": size });
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }
}
