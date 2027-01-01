/**
 * Using ARIA from other devices on the network (docs/lan-access-plan.md, D109): the switch, the devices, and the server that
 * follows them. Off, nothing listens. No Electron in here: the shell gives it a place for its secrets, the web client's
 * folder and what it needs of Windows.
 */
import os from "node:os";
import { appLink, type DeviceAccess, type EngineEvent, type LanCheckItem, type LanLink, type LanNetwork, type LanState } from "@aria/protocol";
import type { ActionTable, LanControl } from "../api/actions.ts";
import type { Logger } from "../util/logger.ts";
import { currentCertificates, fingerprint, type LanCertificates } from "./certificates.ts";
import { LanDevices, type LanSettings } from "./devices.ts";
import { allowScript, checkScript, localName, offeredNetworks, pcAddresses, readCheck, routedAddress, type PcAddress } from "./network.ts";
import type { Ends } from "./own-machine.ts";
import { Pairing } from "./pairing.ts";
import { forDevices, LanServer } from "./server.ts";
import { EventStream } from "./stream.ts";

/** ARIA's port, and ARIA Preview's next to it: fixed, since the address in a phone's browser has it. */
export const LAN_PORT = 47_800;
export const LAN_PREVIEW_PORT = 47_801;
/** How often ARIA looks whether this PC's addresses changed (another Wi-Fi, a cable). */
const LOOK_MS = 30_000;

/** Encrypted: these hold the keys. Throws without a keychain. */
export interface LanSecretStore {
  read(): LanCertificates | undefined;
  write(certificates: LanCertificates): void;
}

/** What Check needs of Windows. */
export interface LanSystem {
  /** ARIA's own program, which the firewall's rules are about. */
  program: string;
  /** Runs a script in PowerShell and gives its output. */
  run(script: string): Promise<string>;
  /** The same as administrator: Windows asks. Rejects when it's refused. */
  runElevated(script: string): Promise<void>;
}

/** Where ARIA answers, which is what a firewall has to let in. */
export interface FirewallQuestion {
  port: number;
  addresses: readonly string[];
}

/** This system's own firewall. */
export interface Firewall {
  /** What it does with other devices, in words. Undefined when it didn't say anything ARIA understands. Only reads. */
  check(question: FirewallQuestion): Promise<LanCheckItem[] | undefined>;
  /** Makes ARIA's one rule, after the system asked for an administrator. Rejects when it's refused. */
  allow(question: FirewallQuestion): Promise<void>;
  /** Said when `check` fails. */
  unreadable: string;
}

/** Windows Firewall, by PowerShell. */
export function windowsFirewall(system: LanSystem): Firewall {
  return {
    check: async () => readCheck(await system.run(checkScript(system.program))),
    allow: ({ port }) => system.runElevated(allowScript(system.program, port)),
    unreadable: "ARIA couldn't read Windows' network and firewall settings.",
  };
}

export interface LanAccessOptions {
  settings: LanSettings;
  secrets: LanSecretStore;
  actions: () => ActionTable;
  webRoot: string;
  /** ARIA, or ARIA Preview. */
  appName?: string;
  port: number;
  /** To the PC's window. */
  emit: (event: EngineEvent) => void;
  /** Whether the PC should stay awake, whenever that changes: a sleeping PC can't answer. */
  keepAwake?: (on: boolean) => void;
  /** Someone looks at ARIA on another device, or nobody does anymore. */
  watched: (watched: boolean) => void;
  log: () => Logger | undefined;
  firewall?: Firewall | undefined;
  now?: () => number;
  /** A server, which can be on more networks than you'd think: it answers only on those you chose. A PC answers on all that are private. */
  choosesNetworks?: boolean;
  /** A server's own command (`aria`): what's decided at a PC's window is decided there, and what devices are told says so. */
  command?: string | undefined;
  /** Whether anything on the network answers for this machine's name (`my-server.local`): Avahi does on Linux. Without it, yes. */
  answersToName?: () => boolean;
  /** Whether a connection from this very machine is yours, and not a task's. Without it none is (own-machine.ts). */
  fromYou?: ((ends: Ends) => boolean) | undefined;
  /** For tests: which addresses to listen on, and to answer this PC itself. */
  addresses?: () => PcAddress[];
  /** The address this machine answers somebody from (network.ts). */
  routedFrom?: (remote: string) => Promise<string | undefined>;
  hostname?: string;
  allowOwnAddress?: boolean;
}

const noNetwork = (chosen: readonly string[], command = "aria"): string =>
  chosen.length === 0 ? `No network is chosen yet for ARIA to answer on. On the server: sudo ${command} listen` : `${chosen.join(" and ")} ${chosen.length === 1 ? "isn't" : "aren't"} there now. ARIA looks again every half a minute.`;

export class LanAccess implements LanControl {
  private readonly devices: LanDevices;
  private readonly pairing: Pairing;
  private readonly stream = new EventStream();
  private readonly server: LanServer;
  private readonly now: () => number;
  private listening: { address: string; port: number }[] = [];
  /** This PC's addresses at the last look, the likeliest first. */
  private found: PcAddress[] = [];
  /** The networks a server can choose from, at the last look. */
  private offered: PcAddress[] = [];
  /** The addresses it listens on, in no order that means anything, or "off"; nothing before the first look. */
  private listeningFor: string | undefined;
  private authorityCert: string | undefined;
  private problem: string | undefined;
  private wasWatched = false;
  private wasAwake = false;
  private look: NodeJS.Timeout | undefined;
  /** One change of the server at a time. */
  private busy: Promise<unknown> = Promise.resolve();
  private stopped = false;

  constructor(private readonly options: LanAccessOptions) {
    this.now = options.now ?? Date.now;
    this.devices = new LanDevices(options.settings, this.now);
    this.pairing = new Pairing(this.now, () => this.tell(), options.command);
    this.server = new LanServer({
      actions: options.actions,
      devices: this.devices,
      pairing: this.pairing,
      stream: this.stream,
      webRoot: options.webRoot,
      appName: options.appName ?? "ARIA",
      command: options.command,
      authorityCert: () => this.authorityCert ?? "",
      names: () => this.names(),
      ...(options.allowOwnAddress ? { allowOwnAddress: true } : {}),
      ...(options.fromYou ? { fromYou: options.fromYou } : {}),
      ...(options.choosesNetworks ? { byChosenNetwork: (remote: string) => this.byChosenNetwork(remote) } : {}),
      changed: () => this.changed(),
      log: options.log,
      now: this.now,
    });
  }

  /** Once ARIA's settings can be read. */
  async start(): Promise<void> {
    this.look = setInterval(() => void this.follow(), LOOK_MS);
    this.look.unref();
    await this.follow();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.look);
    await this.follow();
  }

  /** Whether ARIA is open on a device now, so what's said aloud there is worth making. */
  anyone(): boolean {
    return this.server.anyone();
  }

  /** Opens a card on your phone, at the address the phone was added with. Nothing when no device can open it. */
  link({ cardId, taskId }: { cardId?: string | undefined; taskId?: string | undefined }): string | undefined {
    const port = this.listening[0]?.port;
    const host = this.devices.linkHost(this.names());
    if (port === undefined || host === undefined) return undefined;
    const target = new URLSearchParams({ ...(cardId ? { card: cardId } : {}), ...(taskId ? { task: taskId } : {}) }).toString();
    return `https://${host}:${port}/${target ? `#${target}` : ""}`;
  }

  /** Each event of the engine, for the devices. */
  publish(event: EngineEvent): void {
    if (this.listening.length > 0) this.stream.publish(event);
  }

  // ── what the window asks ───────────────────────────────────────────────────────────────────────────────────────

  state(): LanState {
    const { enabled, keepAwake = false } = this.options.settings.read();
    const pairing = this.pairing.view((code) => this.links(code));
    return {
      enabled,
      addresses: this.urls(),
      ...(enabled && this.problem ? { problem: this.problem } : {}),
      hasPin: this.devices.hasPin(),
      keepAwake,
      devices: this.devices.list((id) => this.server.connected(id), this.listening.length > 0 ? this.names() : undefined),
      ...(pairing ? { pairing } : {}),
      ...(this.options.choosesNetworks ? { networks: this.networks() } : {}),
      ...(this.authorityCert ? { certificate: { name: `ARIA on ${this.pcName}`, fingerprint: fingerprint(this.authorityCert) } } : {}),
    };
  }

  /** A server's networks: those there are, and those you chose that aren't there now. */
  private networks(): LanNetwork[] {
    const chosen = this.options.settings.read().networks ?? [];
    const here = this.offered.map(({ adapter, address }) => ({ name: adapter, address, chosen: chosen.includes(adapter) }));
    return [...here, ...chosen.filter((name) => !here.some((network) => network.name === name)).map((name) => ({ name, chosen: true }))];
  }

  async set({ enabled, keepAwake, networks }: { enabled?: boolean | undefined; keepAwake?: boolean | undefined; networks?: string[] | undefined }): Promise<LanState> {
    if (networks && !this.options.choosesNetworks) throw new Error("ARIA answers on every private network of this PC.");
    this.options.settings.write({
      ...this.options.settings.read(),
      ...(enabled === undefined ? {} : { enabled }),
      ...(keepAwake === undefined ? {} : { keepAwake }),
      ...(networks === undefined ? {} : { networks: [...new Set(networks)] }),
    });
    if (enabled === false) this.pairing.close();
    await this.follow();
    return this.told();
  }

  setPin(pin: string | null): LanState {
    this.devices.setPin(pin);
    return this.told();
  }

  /** `replaces`: a device that's added again, because it can't find the PC anymore. */
  openPairing(replaces?: string): LanState {
    if (this.listening.length === 0) throw new Error(this.problem ?? "Turn on access from other devices first.");
    const device = replaces === undefined ? undefined : this.devices.byId(replaces);
    if (replaces !== undefined && !device) throw new Error("That device isn't on the list anymore. Add it as a new one.");
    this.pairing.open(device && { id: device.id, name: device.name, access: device.access });
    return this.state();
  }

  closePairing(): LanState {
    this.pairing.close();
    return this.state();
  }

  decidePairing(requestId: string, allow: boolean, access?: DeviceAccess): LanState {
    const { replaces } = this.pairing;
    this.pairing.decide(requestId, allow, (name) => this.devices.add(name, access ?? replaces?.access ?? "full"));
    return allow && replaces ? this.remove(replaces.id) : this.state();
  }

  setAccess(deviceId: string, access: DeviceAccess): LanState {
    this.devices.setAccess(deviceId, access);
    return this.told();
  }

  allowPin(deviceId: string): LanState {
    this.devices.allowPin(deviceId);
    return this.told();
  }

  remove(deviceId: string): LanState {
    this.devices.remove(deviceId);
    // After the answer, when the device removes itself.
    setImmediate(() => this.server.drop(deviceId));
    return this.told();
  }

  private question(): FirewallQuestion {
    return { port: this.options.port, addresses: this.reachable().map((r) => r.address) };
  }

  private listeningItem(): LanCheckItem {
    return this.listening.length > 0
      ? { id: "listening", ok: true, text: `ARIA answers at ${this.urls().join(" and ")}.` }
      : { id: "listening", ok: false, text: this.problem ?? "Access from other devices is off." };
  }

  async check(): Promise<LanCheckItem[]> {
    const listening = this.listeningItem();
    const { firewall } = this.options;
    if (!firewall) return [listening];
    let said: LanCheckItem[] | undefined;
    try {
      said = await firewall.check(this.question());
    } catch (error) {
      this.options.log()?.warn(`Checking the network and the firewall failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return [listening, ...(said ?? [{ id: "firewall" as const, ok: false, text: firewall.unreadable, fix: "firewall" as const }])];
  }

  /** The same for the doctor, which doesn't wait long for Windows. */
  async view(waitMs = 10_000): Promise<{ enabled: boolean; added: number; hasPin: boolean; items: LanCheckItem[] }> {
    const { enabled, devices, hasPin } = this.state();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<LanCheckItem[]>((resolve) => {
      timer = setTimeout(() => resolve([this.listeningItem()]), waitMs);
    });
    const items = enabled ? await Promise.race([this.check(), late]) : [];
    clearTimeout(timer);
    return { enabled, added: devices.length, hasPin, items };
  }

  async allowFirewall(): Promise<LanCheckItem[]> {
    const { firewall } = this.options;
    if (!firewall) throw new Error("ARIA doesn't know this system's firewall.");
    await firewall.allow(this.question());
    return this.check();
  }

  certificate(): string {
    // Kept from before, also while its network isn't there.
    const cert = this.authorityCert ?? this.options.secrets.read()?.authority?.cert;
    if (!cert) throw new Error("Turn on access from other devices first: ARIA makes its certificate then.");
    return cert;
  }

  // ── the server ─────────────────────────────────────────────────────────────────────────────────────────────────

  private get hostname(): string {
    return this.options.hostname ?? os.hostname();
  }

  private get pcName(): string {
    return this.hostname.split(".")[0]!;
  }

  /** Its name, where devices can find it by that. */
  private get host(): string | undefined {
    return (this.options.answersToName?.() ?? true) ? localName(this.hostname) : undefined;
  }

  /** Makes the server fit the switch and this PC's addresses. */
  private follow(): Promise<void> {
    const next = this.busy.then(() => this.fit());
    this.busy = next;
    return next;
  }

  /** The network an answer to `remote` leaves by is the one it came from, as far as this machine knows, and it has to be one you chose. */
  private async byChosenNetwork(remote: string): Promise<boolean> {
    const own = await (this.options.routedFrom ?? routedAddress)(remote.replace(/^::ffff:/i, ""));
    if (own === undefined) return false;
    if (this.found.some(({ address }) => address === own)) return true;
    // Another address on the same network, which ARIA doesn't answer on itself. (A second one can be called `eth0:1`.)
    const card = (name: string) => name.split(":")[0]!;
    const chosen = new Set((this.options.settings.read().networks ?? []).map(card));
    return Object.entries(os.networkInterfaces()).some(([name, infos]) => chosen.has(card(name)) && infos?.some(({ address }) => address === own));
  }

  private async fit(): Promise<void> {
    const settings = this.options.settings.read();
    const on = !this.stopped && settings.enabled;
    const awake = on && settings.keepAwake === true;
    if (awake !== this.wasAwake) {
      this.wasAwake = awake;
      this.options.keepAwake?.(awake);
    }
    const { choosesNetworks } = this.options;
    // Off, a server still says what there is to choose from.
    const all = (on || choosesNetworks) && !this.stopped ? await (this.options.addresses?.() ?? pcAddresses()) : [];
    this.offered = choosesNetworks ? offeredNetworks(all) : [];
    const found = !on ? [] : choosesNetworks ? this.offered.filter(({ adapter }) => settings.networks?.includes(adapter)) : all;
    const addresses = found.map((f) => f.address);
    const wanted = on ? [...addresses].sort().join(",") : "off";
    const before = JSON.stringify([this.urls(), this.problem]);
    this.found = found;
    // Again after a problem, which can be over by now.
    if (wanted === this.listeningFor && !this.problem) {
      // Another order (a VPN that came or went) changes what's shown first, and cuts nobody off.
      if (JSON.stringify([this.urls(), this.problem]) !== before) this.tell();
      return;
    }
    await this.server.close();
    this.listening = [];
    this.problem = undefined;
    this.listeningFor = wanted;
    if (on) {
      try {
        if (addresses.length === 0) throw new Error(choosesNetworks ? noNetwork(settings.networks ?? [], this.options.command) : "This PC isn't on a network.");
        this.listening = await this.server.listen(addresses, this.options.port, this.certificates(addresses));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        this.problem =
          code === "EADDRINUSE" ? `Another program uses port ${this.options.port} on this PC.` : code === "EACCES" ? `${process.platform === "win32" ? "Windows" : "This PC"} doesn't let ARIA use port ${this.options.port}.` : error instanceof Error ? error.message : String(error);
      }
    }
    if (JSON.stringify([this.urls(), this.problem]) === before) return;
    this.options.log()?.info(this.listening.length > 0 ? `Other devices reach ARIA at ${this.urls().join(", ")}` : (this.problem ?? "Access from other devices is off"));
    this.changed();
  }

  private certificates(addresses: readonly string[]): LanCertificates {
    const { certificates, changed, newAuthority } = currentCertificates(this.options.secrets.read(), { name: this.pcName, host: localName(this.hostname), addresses }, this.now());
    if (changed) this.options.secrets.write(certificates);
    if (newAuthority) {
      this.options.log()?.info("Made this PC's certificate authority for other devices");
      this.devices.forgetTrust();
    }
    this.authorityCert = certificates.authority.cert;
    return certificates;
  }

  /** The addresses it listens on, the likeliest first. */
  private reachable(): PcAddress[] {
    return this.found.filter(({ address }) => this.listening.some((l) => l.address === address));
  }

  /** What this PC is called on the network: its addresses, then its name, which many phones can't find (D112). */
  private names(): string[] {
    return [...this.reachable().map((r) => r.address), ...(this.host ? [this.host] : [])];
  }

  private urls(): string[] {
    const port = this.listening[0]?.port;
    if (port === undefined) return [];
    return this.names().map((name) => `https://${name}:${port}`);
  }

  private links(code: string): LanLink[] {
    const port = this.listening[0]?.port;
    if (port === undefined) return [];
    const print = this.authorityCert && fingerprint(this.authorityCert);
    const link = (host: string) => {
      const plain = `https://${host}:${port}/#add=${code}`;
      return { link: plain, host, ...(print ? { appLink: appLink(plain, print) } : {}) };
    };
    return [...this.reachable().map(({ address, adapter }) => ({ ...link(address), adapter })), ...(this.host ? [link(this.host)] : [])];
  }

  /** The window and the devices learn how things are. The code for adding a device stays on the PC. */
  private tell(): void {
    const lan = this.state();
    this.options.emit({ type: "lan", lan });
    this.publish({ type: "lan", lan: forDevices(lan) });
  }

  private told(): LanState {
    this.tell();
    return this.state();
  }

  private changed(): void {
    const watched = this.server.watched();
    if (watched !== this.wasWatched) {
      this.wasWatched = watched;
      this.options.watched(watched);
    }
    if (!this.stopped) this.tell();
  }
}
