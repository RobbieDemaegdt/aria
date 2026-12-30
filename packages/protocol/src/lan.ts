/**
 * Using ARIA from other devices on the network (docs/lan-access-plan.md, D109): what the PC's window shows and asks, and what
 * goes between the PC and a device next to the actions themselves.
 */
import { z } from "zod";

/** `full`: everything but what needs the PC itself, sensitive changes with the PIN. `look`: only reads. */
export type DeviceAccess = "full" | "look";

export interface LanDevice {
  id: string;
  name: string;
  access: DeviceAccess;
  addedAt: number;
  lastSeenAt: number;
  /** It has ARIA open now. */
  connected: boolean;
  /** Too many wrong PINs: sensitive changes stay off for it until you allow them again at the PC. */
  pinLocked: boolean;
  /** The address (or name) it knows this PC by, when the PC doesn't have it now: from there it can't get in. */
  lostHost?: string;
  /** Whether its browser trusts ARIA's certificate, as the device itself says: something to show, never a reason to allow anything. */
  trusts?: boolean;
}

/** One way to reach this PC, as a link with the code for adding a device in it. */
export interface LanLink {
  link: string;
  /** The address or the name in it. */
  host: string;
  /** What Windows calls the network adapter with this address. None: it's the PC's name. */
  adapter?: string;
  /** The same for ARIA's app on another computer: with the certificate's fingerprint, so nothing has to be trusted by hand (in-app.ts). */
  appLink?: string;
}

/** A network a server is on, by the name the system gives it (`wg0`). Without an address it isn't there now. */
export interface LanNetwork {
  name: string;
  address?: string;
  /** ARIA answers on it. */
  chosen: boolean;
}

/** Add a device, while its dialog is open on the PC. */
export interface LanPairing {
  /** For the QR code: the PC's addresses, the likeliest first, then its name, which many phones can't find (D112). */
  links: LanLink[];
  /** For a device without a camera: typed on the page at the link's address. */
  shortCode: string;
  expiresAt: number;
  /** Add again: the device whose place the new one takes, and what it may do then. */
  replaces?: { id: string; name: string; access: DeviceAccess };
  /** A device connected since the code is there. Its browser may still be at the warning about the certificate. */
  reached?: boolean;
  /** A device that gave the code and waits for your Allow. */
  request?: { id: string; name: string; digits: string; timeZone?: string };
  /** Why the dialog can't go on: the code's time is over, or too many wrong ones came in. */
  ended?: "expired" | "tries";
  /** The device that was added. */
  added?: { id: string; name: string };
}

export interface LanState {
  enabled: boolean;
  /** Listening, and where: by address, the likeliest first, then by name. Without `enabled`, neither. */
  addresses: string[];
  /** Why it isn't listening although it's on. */
  problem?: string;
  hasPin: boolean;
  /** The PC doesn't go to sleep by itself while this is on. */
  keepAwake: boolean;
  /** A server only: what it can answer on, and what you chose. A PC answers on every private network. */
  networks?: LanNetwork[];
  devices: LanDevice[];
  pairing?: LanPairing;
  /** The certificate a phone can install: its name and SHA-256 fingerprint. */
  certificate?: { name: string; fingerprint: string };
}

/** What Check found (Customize › General › Devices), one line each. */
export interface LanCheckItem {
  id: "listening" | "network" | "firewall";
  ok: boolean;
  text: string;
  /** Allow in Windows Firewall would help. */
  fix?: "firewall";
}

const deviceId = z.string().min(1).max(100);
export const PIN_PATTERN = /^\d{6,12}$/;
export const DeviceIdInput = z.object({ deviceId });
/** With a device: the new one takes its place. */
export const OpenPairingInput = z.object({ deviceId: deviceId.optional() });
export const SetLanAccessInput = z.object({
  enabled: z.boolean().optional(),
  keepAwake: z.boolean().optional(),
  /** A server only. */
  networks: z.array(z.string().min(1).max(64)).max(16).optional(),
});
export const SetLanPinInput = z.object({ pin: z.string().regex(PIN_PATTERN, "A PIN has 6 to 12 digits").nullable() });
export const SetTimeZoneInput = z.object({ timeZone: z.string().min(1).max(64).nullable() });
export const SetDeviceAccessInput = z.object({ deviceId, access: z.enum(["full", "look"]) });
export const DecidePairingInput = z.object({ requestId: z.string().min(1).max(100), allow: z.boolean(), access: z.enum(["full", "look"]).optional() });

/** The PC's folders, picked from another device: where you are, and what's in it. Without a path: where to start. */
export interface PcFolders {
  path?: string;
  /** One up, when that can be opened too. */
  parent?: string;
  folders: Array<{ path: string; name: string; repo: boolean }>;
}
export const ListPcFoldersInput = z.object({ path: z.string().min(1).max(1_000).optional() });
export const PcFolderInput = z.object({ path: z.string().min(1).max(1_000) });
/** A tracker config's text, read from a file on a device. As large as a file may be. */
export const ImportTrackerTextInput = z.object({ text: z.string().max(256 * 1_024), replace: z.boolean().optional() });

// ── between the PC and a device ─────────────────────────────────────────────────────────────────────────────────────

/** The header with a call's id: asked again with the same id, the PC answers without doing it again. */
export const CALL_ID_HEADER = "x-aria-call";

/** Why a call was refused, for what the device does next. */
export type LanRefusal =
  /** Not paired, or not anymore. */
  | "unpaired"
  /** A Look only device. */
  | "look"
  /** Something that can only be done at the PC. */
  | "pc"
  /** A sensitive change: the PIN first. */
  | "pin"
  | "pin_locked"
  /** A sensitive change, and there's no PIN set at the PC yet. */
  | "no_pin"
  /** Too much, too often, or not a request ARIA knows. */
  | "refused";

export type LanAnswer =
  /** `seq`: the last event that came before this answer. */
  | { ok: true; seq: number; value?: unknown }
  /** The action itself failed, as it would in the window. */
  | { ok: false; seq: number; error: string }
  | { ok: false; refused: LanRefusal; error: string };

/** One line of the event stream. */
export type LanStreamMessage =
  /** First of all: which run of ARIA this is, and where its events are. `reset`: some were missed, so read everything again. */
  | { kind: "hello"; run: string; seq: number; reset: boolean }
  | { kind: "event"; seq: number; event: unknown }
  /** Events up to here that aren't for this device, so an answer that waits for them can go on. */
  | { kind: "seq"; seq: number };

export type LanPairAnswer = { ok: true; request: string; digits: string } | { ok: false; error: string };
export type LanClaimAnswer = { state: "waiting" } | { state: "allowed"; token: string; name: string } | { state: "refused" };
