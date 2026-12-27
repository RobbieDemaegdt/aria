/**
 * ARIA's own certificates for HTTPS on the local network (docs/lan-access-plan.md, D109). One authority per PC, made once,
 * which you can install on a phone; and the server's certificate, signed by it, made again when the PC's addresses change.
 *
 * The authority is limited to this PC's name and to private addresses (X.509 name constraints), so even someone with its
 * key can't use it to imitate a website to a phone that trusts it.
 *
 * Node can read certificates but not make them. What's here is only their fixed layout (DER, RFC 5280); the keys, the
 * hashes and the signatures are Node's.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from "node:crypto";
import { isIPv4 } from "node:net";

const DAY = 86_400_000;
const AUTHORITY_DAYS = 3_650;
/** Browsers refuse a server certificate that's valid for much longer than a year. */
const SERVER_DAYS = 397;
/** A new one is made this long before the last one ends. */
const RENEW_DAYS = 30;

/** What's kept (encrypted: it has the keys). PEM text. */
export interface LanCertificates {
  authority: { key: string; cert: string };
  server: { key: string; cert: string };
}

// ── DER ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  if (body.length < 0x80) return Buffer.concat([Buffer.from([tag, body.length]), body]);
  const size: number[] = [];
  for (let n = body.length; n > 0; n = Math.floor(n / 256)) size.unshift(n % 256);
  return Buffer.concat([Buffer.from([tag, 0x80 | size.length, ...size]), body]);
}
const sequence = (...parts: Buffer[]) => der(0x30, ...parts);
const set = (...parts: Buffer[]) => der(0x31, ...parts);
const octets = (body: Buffer) => der(0x04, body);
const bits = (body: Buffer, unused = 0) => der(0x03, Buffer.from([unused]), body);
const utf8 = (text: string) => der(0x0c, Buffer.from(text, "utf8"));
const TRUE = Buffer.from([0x01, 0x01, 0xff]);

function integer(value: Buffer): Buffer {
  let at = 0;
  while (at < value.length - 1 && value[at] === 0) at++;
  const trimmed = value.subarray(at);
  return der(0x02, trimmed[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), trimmed]) : trimmed);
}

function oid(dotted: string): Buffer {
  const [first, second, ...rest] = dotted.split(".").map(Number) as [number, number, ...number[]];
  const bytes = [first * 40 + second];
  for (const part of rest) {
    const groups = [part & 0x7f];
    for (let n = part >>> 7; n > 0; n >>>= 7) groups.unshift((n & 0x7f) | 0x80);
    bytes.push(...groups);
  }
  return der(0x06, Buffer.from(bytes));
}

/** UTCTime until 2049, GeneralizedTime after, as RFC 5280 wants it. */
function time(at: number): Buffer {
  const text = new Date(at).toISOString().replace(/[-:T]|\.\d+/g, "");
  return Number(text.slice(0, 4)) < 2050 ? der(0x17, Buffer.from(text.slice(2))) : der(0x18, Buffer.from(text));
}

const ECDSA_SHA256 = sequence(oid("1.2.840.10045.4.3.2"));
const commonName = (name: string) => sequence(set(sequence(oid("2.5.4.3"), utf8(name))));
const extension = (id: string, value: Buffer, critical = false) => sequence(oid(id), ...(critical ? [TRUE] : []), octets(value));

const dnsName = (name: string) => der(0x82, Buffer.from(name, "ascii"));
const ipBytes = (address: string) => Buffer.from(address.split(".").map(Number));
const ipName = (address: string) => der(0x87, ipBytes(address));

/** The private IPv4 ranges, as address and mask: what a name constraint for addresses is made of. */
const PRIVATE_RANGES: ReadonlyArray<[string, string]> = [
  ["10.0.0.0", "255.0.0.0"],
  ["172.16.0.0", "255.240.0.0"],
  ["192.168.0.0", "255.255.0.0"],
  ["169.254.0.0", "255.255.0.0"],
  ["127.0.0.0", "255.0.0.0"],
];

/** Whether an address is one of a home or office network (or this PC itself), not of the internet. IPv4 only. */
export function isPrivateAddress(address: string): boolean {
  const plain = address.replace(/^::ffff:/i, "");
  if (!isIPv4(plain)) return false;
  const bytes = ipBytes(plain);
  return PRIVATE_RANGES.some(([range, mask]) => ipBytes(mask).every((m, i) => (bytes[i]! & m) === ipBytes(range)[i]));
}

interface CertificateFields {
  subject: string;
  issuer: string;
  days: number;
  now: number;
  publicKey: KeyObject;
  extensions: Buffer[];
  signWith: KeyObject;
}

const publicKeyInfo = (key: KeyObject): Buffer => key.export({ type: "spki", format: "der" });
const publicKeyOf = (key: KeyObject): KeyObject => createPublicKey(key);
/** The key's id: SHA-1 of its bits, which is what RFC 5280 suggests. A name for it, not a protection. */
const keyId = (key: KeyObject): Buffer => createHash("sha1").update(publicKeyInfo(key).subarray(-65)).digest();

function certificate(fields: CertificateFields): string {
  const serial = randomBytes(16);
  serial[0]! &= 0x7f;
  serial[0]! |= 0x40;
  const body = sequence(
    der(0xa0, integer(Buffer.from([2]))),
    integer(serial),
    ECDSA_SHA256,
    commonName(fields.issuer),
    // A day back, for a phone whose clock is behind.
    sequence(time(fields.now - DAY), time(fields.now + fields.days * DAY)),
    commonName(fields.subject),
    publicKeyInfo(fields.publicKey),
    der(0xa3, sequence(...fields.extensions)),
  );
  const signed = sequence(body, ECDSA_SHA256, bits(sign("sha256", body, fields.signWith)));
  return `-----BEGIN CERTIFICATE-----\n${signed.toString("base64").replace(/.{64}/g, "$&\n").trimEnd()}\n-----END CERTIFICATE-----\n`;
}

const newKey = (): KeyObject => generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
const pem = (key: KeyObject): string => key.export({ type: "pkcs8", format: "pem" }) as string;

/** The authority's name, as a phone lists it. Plain characters only: Node shows others in a form of its own. */
const authorityName = (pcName: string) => `ARIA on ${pcName.replace(/[^A-Za-z0-9 ._-]/g, "").trim().slice(0, 40) || "this PC"}`;

function makeAuthority(pcName: string, host: string | undefined, now: number): LanCertificates["authority"] {
  const key = newKey();
  const name = authorityName(pcName);
  const permitted = [
    // With no name for this PC, none is allowed: a constraint needs a name to be one.
    sequence(dnsName(host ?? "aria.invalid")),
    ...PRIVATE_RANGES.map(([range, mask]) => sequence(der(0x87, ipBytes(range), ipBytes(mask)))),
  ];
  const cert = certificate({
    subject: name,
    issuer: name,
    days: AUTHORITY_DAYS,
    now,
    publicKey: publicKeyOf(key),
    signWith: key,
    extensions: [
      // An authority, but one that can't make others.
      extension("2.5.29.19", sequence(TRUE, integer(Buffer.from([0]))), true),
      // keyCertSign and cRLSign.
      extension("2.5.29.15", bits(Buffer.from([0x06]), 1), true),
      extension("2.5.29.30", sequence(der(0xa0, ...permitted)), true),
      extension("2.5.29.14", octets(keyId(publicKeyOf(key)))),
    ],
  });
  return { key: pem(key), cert };
}

function makeServer(authority: LanCertificates["authority"], host: string | undefined, addresses: readonly string[], now: number): LanCertificates["server"] {
  const key = newKey();
  const authorityKey = createPrivateKey(authority.key);
  const cert = certificate({
    subject: host ?? addresses[0] ?? "ARIA",
    issuer: new X509Certificate(authority.cert).subject.replace(/^CN=/, ""),
    days: SERVER_DAYS,
    now,
    publicKey: publicKeyOf(key),
    signWith: authorityKey,
    extensions: [
      extension("2.5.29.19", sequence(), true),
      // digitalSignature.
      extension("2.5.29.15", bits(Buffer.from([0x80]), 7), true),
      // For a server only.
      extension("2.5.29.37", sequence(oid("1.3.6.1.5.5.7.3.1"))),
      extension("2.5.29.17", sequence(...(host ? [dnsName(host)] : []), ...addresses.map(ipName))),
      extension("2.5.29.35", sequence(der(0x80, keyId(publicKeyOf(authorityKey))))),
      extension("2.5.29.14", octets(keyId(publicKeyOf(key)))),
    ],
  });
  return { key: pem(key), cert };
}

const lasts = (cert: X509Certificate, now: number) => Date.parse(cert.validTo) - now > RENEW_DAYS * DAY && Date.parse(cert.validFrom) <= now;

function parsed(pemText: string | undefined): X509Certificate | undefined {
  try {
    return pemText ? new X509Certificate(pemText) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The certificates to use now: the ones that are kept, as long as they're good, and new ones where they aren't. The authority
 * is made again only when it has to be (it ends, or this PC got another name), since phones have to install a new one.
 */
export function currentCertificates(kept: LanCertificates | null | undefined, pc: { name: string; host: string | undefined; addresses: readonly string[] }, now: number): { certificates: LanCertificates; changed: boolean; newAuthority: boolean } {
  const { name, host, addresses } = pc;
  // From a file or a keychain, so it can be anything.
  const authorityCert = parsed(kept?.authority?.cert);
  const authorityOk = authorityCert !== undefined && lasts(authorityCert, now) && authorityCert.subject === `CN=${authorityName(name)}` && constrainedTo(authorityCert, host);
  const authority = authorityOk ? kept!.authority : makeAuthority(name, host, now);
  const serverCert = authorityOk ? parsed(kept!.server?.cert) : undefined;
  const serverOk =
    serverCert !== undefined &&
    lasts(serverCert, now) &&
    serverCert.checkIssued(authorityCert!) &&
    (host === undefined || serverCert.checkHost(host) !== undefined) &&
    addresses.every((address) => serverCert.checkIP(address) !== undefined);
  if (authorityOk && serverOk) return { certificates: kept!, changed: false, newAuthority: false };
  return { certificates: { authority, server: makeServer(authority, host, addresses, now) }, changed: true, newAuthority: !authorityOk };
}

const constrainedTo = (authority: X509Certificate, host: string | undefined) => authority.raw.includes(dnsName(host ?? "aria.invalid"));

/** The authority's fingerprint, for the PC's window and the phone's certificate screen to be held next to each other. */
export const fingerprint = (certPem: string): string => new X509Certificate(certPem).fingerprint256;
