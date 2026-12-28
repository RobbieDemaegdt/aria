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
}

/** Add a device, while its dialog is open on the PC. */
export interface LanPairing {
  /** The link in the QR code: the address, with a code that works once. */
  link: string;
  /** The same with this PC's IP address, for a phone that can't find the PC by its name. */
  addressLink?: string;
  /** For a device without a camera: typed on the page at `link`'s address. */
  shortCode: string;
  expiresAt: number;
  /** A device that gave the code and waits for your Allow. */
  request?: { id: string; name: string; digits: string };
  /** Why the dialog can't go on: the code's time is over, or too many wrong ones came in. */
  ended?: "expired" | "tries";
  /** The device that was added. */
  added?: { id: string; name: string };
}

export interface LanState {
  enabled: boolean;
  /** Listening, and where; the first is the one to use. Without `enabled`, neither. */
  addresses: string[];
  /** Why it isn't listening although it's on. */
  problem?: string;
  hasPin: boolean;
  /** The PC doesn't go to sleep by itself while this is on. */
  keepAwake: boolean;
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
export const SetLanAccessInput = z.object({ enabled: z.boolean().optional(), keepAwake: z.boolean().optional() });
export const SetLanPinInput = z.object({ pin: z.string().regex(PIN_PATTERN, "A PIN has 6 to 12 digits").nullable() });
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
