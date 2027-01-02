/**
 * Adding a device (D109). It takes both sides: the device gives a code that only the PC's screen shows, and you click Allow
 * on the PC, next to four digits that both show. Outside of an open Add a device dialog there is nothing to try.
 */
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { LanClaimAnswer, LanLink, LanPairAnswer, LanPairing } from "@aria/protocol";
import { isTimeZone } from "../util/time-zone.ts";

export const PAIRING_MS = 5 * 60_000;
const TRIES = 5;
/** No letters or digits that look alike. */
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const SHORT_LENGTH = 8;

const equal = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};
/** As typed: letter case, spaces and dashes don't matter. */
const plain = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");

interface Request {
  id: string;
  name: string;
  digits: string;
  /** Where it is, as its clock says. */
  timeZone?: string;
  /** What the device asks again with; the window never sees it. */
  claim: string;
}

interface Open {
  code: string;
  shortCode: string;
  expiresAt: number;
  wrong: number;
  replaces?: LanPairing["replaces"];
  reached?: boolean;
  request?: Request;
  ended?: LanPairing["ended"];
  added?: LanPairing["added"];
}

/** What a device says about itself, as text for a list: one line, no control characters. */
const cleanName = (name: string) => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40) || "A device";

export class Pairing {
  private current: Open | undefined;
  /** Allowed, and its token on the way: also once you closed the dialog. */
  private handing: (Request & { token: string }) | undefined;

  constructor(
    private readonly now: () => number,
    private readonly changed: () => void,
    /** A server's command: the code comes from there. */
    private readonly command?: string,
  ) {}

  /** `replaces`: the device whose place the new one takes. */
  open(replaces?: LanPairing["replaces"]): void {
    const short = Array.from({ length: SHORT_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]!).join("");
    this.handing = undefined;
    this.current = { code: randomBytes(24).toString("base64url"), shortCode: `${short.slice(0, 4)}-${short.slice(4)}`, expiresAt: this.now() + PAIRING_MS, wrong: 0, ...(replaces ? { replaces } : {}) };
    this.changed();
  }

  /** A device connected. Nothing more is known of it, and a browser that stops at its warning gets no further than this. */
  reached(): void {
    const open = this.live();
    if (!open || open.reached || open.request) return;
    open.reached = true;
    this.changed();
  }

  /** Whose place the device that's being added takes. */
  get replaces(): LanPairing["replaces"] {
    return this.current?.replaces;
  }

  close(): void {
    if (!this.current) return;
    this.current = undefined;
    this.changed();
  }

  /** What the dialog shows; `links` makes the addresses with the code in them. */
  view(links: (code: string) => LanLink[]): LanPairing | undefined {
    const open = this.live() ?? this.current;
    if (!open) return undefined;
    const { request } = open;
    return {
      links: links(open.code),
      shortCode: open.shortCode,
      expiresAt: open.expiresAt,
      ...(open.replaces ? { replaces: open.replaces } : {}),
      ...(open.reached ? { reached: true } : {}),
      ...(request ? { request: { id: request.id, name: request.name, digits: request.digits, ...(request.timeZone ? { timeZone: request.timeZone } : {}) } } : {}),
      ...(open.ended ? { ended: open.ended } : {}),
      ...(open.added ? { added: open.added } : {}),
    };
  }

  /** A device gives a code. */
  ask(code: string, name: string, timeZone?: string): LanPairAnswer {
    const open = this.live();
    const no = (error: string) => ({ ok: false as const, error });
    if (!open) return no(this.command ? `Run sudo ${this.command} devices add on the server first, and use the code it shows.` : "Open Add a device on the PC first, and use the code it shows.");
    if (open.request) return no("Another device is being added. Try again in a moment.");
    if (!equal(code, open.code) && !equal(plain(code), plain(open.shortCode))) {
      if (++open.wrong >= TRIES) open.ended = "tries";
      this.changed();
      if (this.command) return no(open.ended ? `Too many wrong codes. Run sudo ${this.command} devices add on the server again.` : "That isn't the code the server shows.");
      return no(open.ended ? "Too many wrong codes. Start Add a device on the PC again." : "That isn't the code on the PC's screen.");
    }
    const request: Request = { id: randomUUID(), name: cleanName(name), digits: String(randomInt(10_000)).padStart(4, "0"), claim: randomBytes(24).toString("base64url"), ...(timeZone && isTimeZone(timeZone) ? { timeZone } : {}) };
    open.request = request;
    this.changed();
    return { ok: true, request: request.claim, digits: request.digits };
  }

  /** The device asks whether you've decided. Its token is given once. */
  claim(claim: string): LanClaimAnswer {
    if (this.handing && equal(claim, this.handing.claim)) {
      const { token, name } = this.handing;
      this.handing = undefined;
      return { state: "allowed", token, name };
    }
    const waiting = this.live()?.request;
    return waiting && equal(claim, waiting.claim) ? { state: "waiting" } : { state: "refused" };
  }

  /** Your click on the PC. `add` makes the device; the code is used up either way. */
  decide(requestId: string, allow: boolean, add: (name: string) => { id: string; token: string }): void {
    const open = this.live();
    const request = open?.request;
    if (!open || !request || request.id !== requestId) throw new Error("That device isn't waiting anymore. Start Add a device again.");
    if (!allow) {
      this.close();
      return;
    }
    const { id, token } = add(request.name);
    this.handing = { ...request, token };
    delete open.request;
    open.added = { id, name: request.name };
    this.changed();
  }

  /** The dialog, while a code works. */
  private live(): Open | undefined {
    const open = this.current;
    if (!open || open.added || open.ended) return undefined;
    if (this.now() >= open.expiresAt) {
      open.ended = "expired";
      return undefined;
    }
    return open;
  }
}
