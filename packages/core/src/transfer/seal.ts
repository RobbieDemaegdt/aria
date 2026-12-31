/**
 * The keys in a settings file, locked with your passphrase (docs/settings-transfer-plan.md, "Keys and tokens"). The key made of it seals
 * them with ARIA's own cipher (util/cipher.ts). ARIA doesn't keep the passphrase, and can't open the file without it.
 */
import { createHash, randomBytes, scrypt } from "node:crypto";
import { MIN_PASSPHRASE } from "@aria/protocol";
import { aesCipher } from "../util/cipher.ts";
import { canonical } from "./merge-lists.ts";

/** In characters as you see them. */
const MAX_PASSPHRASE = 1_000;
/** The work each try costs whoever guesses: about a third of a second and 128 MB. It's the file's version that says it, never the file. */
const WORK = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 } as const;

export interface Sealed {
  salt: string;
  sealed: string;
}

export function passphraseProblem(passphrase: string): string | undefined {
  const length = [...passphrase].length;
  if (length < MIN_PASSPHRASE) return `Use at least ${MIN_PASSPHRASE} characters for the passphrase: whoever has the file can try as many as they like.`;
  return length > MAX_PASSPHRASE ? `Keep the passphrase to ${MAX_PASSPHRASE} characters.` : undefined;
}

/** The same key for the same passphrase on every keyboard: an é can be one character or two. Not on the thread the window waits for. */
const keyOf = (passphrase: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(passphrase.normalize("NFKC"), salt, 32, WORK, (error, key) => (error ? reject(error) : resolve(key))));

export async function seal(value: object, passphrase: string): Promise<Sealed> {
  const salt = randomBytes(16);
  const key = await keyOf(passphrase, salt);
  return { salt: salt.toString("base64"), sealed: aesCipher(() => key).encryptString(JSON.stringify(value)).toString("base64") };
}

/** What was sealed; undefined with another passphrase, or when the sealed text isn't what it was. */
export async function unseal({ salt, sealed }: Sealed, passphrase: string): Promise<unknown> {
  const key = await keyOf(passphrase, Buffer.from(salt, "base64"));
  try {
    return JSON.parse(aesCipher(() => key).decryptString(Buffer.from(sealed, "base64"))) as unknown;
  } catch {
    return undefined;
  }
}

/** Of everything in the file but the sealed part, which has this in it: who doesn't know the passphrase can't change the rest unseen. */
export const fingerprintOf = ({ keys: _keys, ...rest }: { keys?: unknown }): string => createHash("sha256").update(canonical(rest)).digest("hex");
