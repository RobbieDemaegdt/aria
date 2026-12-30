/**
 * The devices that may use ARIA over the network (D109), and the PIN for sensitive changes. A device proves itself with a
 * random token it got when it was added. Only the token's hash is kept, and only a slow hash of the PIN, so ARIA's database
 * lets nobody in.
 */
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import type { DeviceAccess, LanDevice } from "@aria/protocol";

/** What's kept per device. */
export interface StoredDevice {
  id: string;
  name: string;
  tokenHash: string;
  access: DeviceAccess;
  addedAt: number;
  lastSeenAt: number;
  /** The PC's name or address it last came in by. Its browser keeps the token for that one only. */
  host?: string;
  /** A phone or a tablet, as its browser says. */
  mobile?: boolean;
  /** Whether its browser trusts ARIA's certificate, as it says. */
  trusts?: boolean;
  pinLocked?: boolean;
}

export interface LanStored {
  enabled: boolean;
  keepAwake?: boolean;
  devices: StoredDevice[];
  pin?: { salt: string; hash: string };
  /** A server: the networks (`wg0`, `eth0`) ARIA answers on, by name, so another address does no harm. */
  networks?: string[];
  /** Linux: the networks `ufw` got ARIA's rule for (`192.168.1.0/24 47800`), which only an administrator can read there. */
  firewallNetworks?: string[];
}

export interface LanSettings {
  read(): LanStored;
  write(next: LanStored): void;
}

/** A device that wasn't used for this long has to be added again. */
const UNUSED_DAYS = 90;
/** When a device was last there is written at most this often. */
const SEEN_EVERY_MS = 60_000;
const PIN_TRIES = 5;
/** Sensitive changes need no PIN for this long after a right one. */
export const UNLOCKED_MS = 10 * 60_000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** N, r and p as Node's defaults, spelled out: a change to them would lock the PIN out. */
const hashPin = (pin: string, salt: string) => scryptSync(pin, Buffer.from(salt, "hex"), 32, { N: 16_384, r: 8, p: 1 }).toString("hex");

export type PinAnswer = "right" | "wrong" | "locked" | "none";

export class LanDevices {
  /** Until when a device may make sensitive changes. Not kept: a restart asks for the PIN again. */
  private readonly unlockedUntil = new Map<string, number>();
  private readonly wrongPins = new Map<string, number>();

  constructor(
    private readonly settings: LanSettings,
    private readonly now: () => number,
  ) {}

  /** `names`: what the PC is called on the network now; nothing while ARIA doesn't listen, when no device gets in anyway. */
  list(connected: (id: string) => boolean, names?: readonly string[]): LanDevice[] {
    return this.current().map((d) => {
      const lost = d.host !== undefined && names !== undefined && !names.includes(d.host);
      return { id: d.id, name: d.name, access: d.access, addedAt: d.addedAt, lastSeenAt: d.lastSeenAt, connected: connected(d.id), pinLocked: d.pinLocked === true, ...(lost ? { lostHost: d.host! } : {}), ...(d.trusts === undefined ? {} : { trusts: d.trusts }) };
    });
  }

  /** Adds a device. Its token is given out here, once. */
  add(name: string, access: DeviceAccess): { id: string; token: string } {
    const token = randomBytes(32).toString("base64url");
    const id = randomUUID();
    const at = this.now();
    this.change((devices) => [...devices, { id, name, tokenHash: hashToken(token), access, addedAt: at, lastSeenAt: at }]);
    return { id, token };
  }

  /** The device this token belongs to; noted as seen. */
  byToken(token: string | undefined): StoredDevice | undefined {
    if (!token) return undefined;
    const hash = hashToken(token);
    const device = this.current().find((d) => same(d.tokenHash, hash));
    if (device && this.now() - device.lastSeenAt > SEEN_EVERY_MS) this.update(device.id, { lastSeenAt: this.now() });
    return device;
  }

  /** By which of the PC's names it came in, and whether it's a phone. */
  cameBy(id: string, host: string, mobile: boolean): void {
    const device = this.byId(id);
    if (device && (device.host !== host || device.mobile !== mobile)) this.update(id, { host, mobile });
  }

  /** It says whether its browser trusts the certificate. True: that's news. */
  says(id: string, trusts: boolean): boolean {
    if (this.byId(id)?.trusts === trusts) return false;
    this.update(id, { trusts });
    return true;
  }

  /** The certificate is another one now, so nobody trusts it yet. */
  forgetTrust(): void {
    if (this.current().some((d) => d.trusts !== undefined)) this.change((devices) => devices.map(({ trusts: _old, ...rest }) => rest));
  }

  /** Where a link for your phone should go: as the phone that was here last came in, or else as any device did. */
  linkHost(names: readonly string[]): string | undefined {
    const able = this.current().filter((d) => d.host !== undefined && names.includes(d.host));
    const last = (devices: StoredDevice[]) => devices.sort((a, b) => b.lastSeenAt - a.lastSeenAt)[0]?.host;
    return last(able.filter((d) => d.mobile)) ?? last(able);
  }

  byId(id: string): StoredDevice | undefined {
    return this.current().find((d) => d.id === id);
  }

  remove(id: string): void {
    this.forgetPin(id);
    this.change((devices) => devices.filter((d) => d.id !== id));
  }

  setAccess(id: string, access: DeviceAccess): void {
    this.forgetPin(id);
    this.update(id, { access });
  }

  // ── the PIN ────────────────────────────────────────────────────────────────────────────────────────────────────

  hasPin(): boolean {
    return this.settings.read().pin !== undefined;
  }

  /** Sets another PIN, or none. Every device has to give the new one. */
  setPin(pin: string | null): void {
    this.unlockedUntil.clear();
    this.wrongPins.clear();
    const { pin: _old, ...rest } = this.settings.read();
    if (pin === null) {
      this.settings.write(rest);
      return;
    }
    const salt = randomBytes(16).toString("hex");
    this.settings.write({ ...rest, pin: { salt, hash: hashPin(pin, salt) } });
  }

  unlocked(id: string): boolean {
    return (this.unlockedUntil.get(id) ?? 0) > this.now();
  }

  /** A device gave the PIN. Five wrong ones in a row, and only the PC can let it try again. */
  tryPin(id: string, pin: string): PinAnswer {
    const kept = this.settings.read().pin;
    if (!kept) return "none";
    if (this.byId(id)?.pinLocked) return "locked";
    if (same(hashPin(pin, kept.salt), kept.hash)) {
      this.wrongPins.delete(id);
      this.unlockedUntil.set(id, this.now() + UNLOCKED_MS);
      return "right";
    }
    const wrong = (this.wrongPins.get(id) ?? 0) + 1;
    this.wrongPins.set(id, wrong);
    if (wrong < PIN_TRIES) return "wrong";
    this.forgetPin(id);
    this.update(id, { pinLocked: true });
    return "locked";
  }

  /** At the PC: it may try the PIN again. */
  allowPin(id: string): void {
    this.forgetPin(id);
    this.update(id, { pinLocked: false });
  }

  private forgetPin(id: string): void {
    this.unlockedUntil.delete(id);
    this.wrongPins.delete(id);
  }

  /** Without the ones that weren't used for too long. */
  private current(): StoredDevice[] {
    const oldest = this.now() - UNUSED_DAYS * 86_400_000;
    return this.settings.read().devices.filter((d) => d.lastSeenAt > oldest);
  }

  private change(next: (devices: StoredDevice[]) => StoredDevice[]): void {
    this.settings.write({ ...this.settings.read(), devices: next(this.current()) });
  }

  private update(id: string, patch: Partial<StoredDevice>): void {
    this.change((devices) => devices.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  }
}
