/**
 * Adding an ARIA elsewhere, as a phone's browser would: it shows its certificate, takes the code, and asks there whether to let this app in.
 * With the fingerprint from the link nobody in between can play that ARIA. Without one, you compare it. No Electron import.
 */
import { X509Certificate } from "node:crypto";
import http from "node:http";
import { isIP } from "node:net";
import tls from "node:tls";
import { isPrivateAddress } from "@aria/core";
import type { LanClaimAnswer, LanPairAnswer } from "@aria/protocol";
import { isThatAria, parseCertificate } from "./trust.ts";

const PATIENCE_MS = 10_000;

/** Where an ARIA can be: in your own network or VPN, by address or by its `.local` name. Its origin, or why not. */
export function addressOf(text: string): string {
  const typed = text.trim();
  const full = /^[a-z]+:\/\//i.test(typed) ? typed : `https://${typed}`;
  const url = URL.canParse(full) ? new URL(full) : undefined;
  if (!url || url.protocol !== "https:" || url.username || url.password || !url.hostname) throw new Error("That isn't an address of an ARIA. One looks like https://192.168.1.5:47800.");
  if (!(isIP(url.hostname) ? isPrivateAddress(url.hostname) : url.hostname.endsWith(".local"))) {
    throw new Error("ARIA is only reached in your own network or over your VPN, by an address such as 192.168.1.5 or a name that ends in .local.");
  }
  return url.origin;
}

const portOf = (url: URL) => Number(url.port || 443);

function unreachable(error: NodeJS.ErrnoException, address: string): Error {
  const { host } = new URL(address);
  if (error.code === "ECONNREFUSED") return new Error(`Nothing answers at ${host}. Does ARIA run there, with access from other devices on?`);
  if (error.code === "ENOTFOUND" || error.code === "EAI_AGAIN") return new Error(`This computer can't find ${host}. Try its address, such as 192.168.1.5, in place of the name.`);
  return new Error(`${host} can't be reached. Is this computer on the same network, or on your VPN?`);
}

export interface Met {
  /** Its authority's certificate (PEM), to know it by from now on. */
  authority: string;
  fingerprint: string;
  /** What that computer is called. */
  name: string;
}

/**
 * A connection to an ARIA, once it's sure that it is one, and which. `known`: only the one with this authority. Nothing is sent before that.
 *
 * The check is ARIA's own (trust.ts), not the TLS library's: Electron's (BoringSSL) refuses every certificate of an authority that's limited to
 * private addresses, as ARIA's is, with "unsupported name constraint type". That the other side has the certificate's key is TLS's to
 * check, and it does so either way.
 */
function connect(address: string, known: X509Certificate | undefined, now: number): Promise<{ socket: tls.TLSSocket; authority: X509Certificate }> {
  const url = new URL(address);
  const { hostname } = url;
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: hostname, port: portOf(url), minVersion: "TLSv1.2", rejectUnauthorized: false, ...(isIP(hostname) ? {} : { servername: hostname }) });
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    const refused = (error: NodeJS.ErrnoException) => fail(unreachable(error, address));
    socket.setTimeout(PATIENCE_MS, () => refused(Object.assign(new Error(), { code: "ETIMEDOUT" })));
    socket.on("error", refused);
    socket.once("secureConnect", () => {
      const shown = socket.getPeerCertificate(true);
      const authority = known ?? (shown.issuerCertificate?.raw && parseCertificate(shown.issuerCertificate.raw));
      if (!authority || !NAMED.test(authority.subject) || !isThatAria(shown.raw && parseCertificate(shown.raw), authority, hostname, now)) {
        fail(new Error(known ? `Something else answers at ${url.host} than the ARIA you met there.` : `What answers at ${url.host} isn't an ARIA.`));
        return;
      }
      resolve({ socket, authority });
    });
  });
}

const NAMED = /^CN=ARIA on (.+)$/;

/** Looks who answers there. Whatever it says, it's an ARIA's certificate for this address. */
export async function meet(address: string, now = Date.now()): Promise<Met> {
  const { socket, authority } = await connect(address, undefined, now);
  socket.destroy();
  return { authority: authority.toString(), fingerprint: authority.fingerprint256, name: NAMED.exec(authority.subject)![1]! };
}

/** One request to an ARIA you know by its authority. */
export async function post<Answer>(address: string, authority: string, route: string, body: unknown, now = Date.now()): Promise<Answer> {
  const { host } = new URL(address);
  const { socket } = await connect(address, new X509Certificate(authority), now);
  const text = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = http.request(
      { method: "POST", path: `/api/${route}`, createConnection: () => socket, headers: { host, connection: "close", "content-type": "application/json", "content-length": Buffer.byteLength(text) } },
      (response) => {
        let said = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          said += chunk;
          // An answer is small. More than this isn't one, and the app doesn't go on reading it.
          if (said.length > 100_000) request.destroy(new Error(`${host} gave an answer this app doesn't understand.`));
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(said) as Answer);
          } catch {
            reject(new Error(`${host} gave an answer this app doesn't understand.`));
          }
        });
      },
    );
    request.on("error", (error: NodeJS.ErrnoException) => reject(unreachable(error, address)));
    request.end(text);
  });
}

/** Gives the code. The digits are to compare with those on the other side. */
export async function giveCode(address: string, authority: string, { code, name, timeZone }: { code: string; name: string; timeZone?: string }): Promise<{ request: string; digits: string }> {
  const answer = await post<LanPairAnswer | { ok: false; error: string }>(address, authority, "pair", { code, name, ...(timeZone ? { timeZone } : {}) });
  if (!answer.ok) throw new Error(answer.error);
  if (typeof answer.request !== "string" || !/^\d{4}$/.test(answer.digits)) throw new Error("That ARIA gave an answer this app doesn't understand.");
  return { request: answer.request, digits: answer.digits };
}

/** Waits until you let it in on the other side, and gives the key. */
export async function waitForKey(address: string, authority: string, request: string, { stopped, everyMs = 1_000, forMs = 5 * 60_000 }: { stopped: () => boolean; everyMs?: number; forMs?: number }): Promise<string | undefined> {
  for (const end = Date.now() + forMs; Date.now() < end; ) {
    await new Promise((resolve) => setTimeout(resolve, everyMs));
    if (stopped()) return undefined;
    let answer: LanClaimAnswer;
    try {
      answer = await post<LanClaimAnswer>(address, authority, "claim", { request });
    } catch {
      // Not reachable just now: it asks again.
      continue;
    }
    if (answer.state === "allowed" && /^[\w-]{20,100}$/.test(answer.token)) return answer.token;
    if (answer.state === "refused") break;
  }
  throw new Error("It wasn't let in on the other side, or it took too long. Start adding a device there again.");
}
