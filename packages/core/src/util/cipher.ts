/**
 * ARIA's own encryption, for where the system has none that answers at once: on Linux, where a keyring can be locked or missing. One
 * key opens everything; where that key is kept is up to who uses this.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** What Electron's `safeStorage` gives, and all that's used of it. */
export type SecretCipher = {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(data: Buffer): string;
  /** Why it isn't available, in words for you, when there's more to say than that. `what`: "store the cloud voice API key". */
  why?(what: string): string | undefined;
};

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/** The first byte says how the rest was made, for a later way. */
const FORM = 1;

export const newKey = (): Buffer => randomBytes(KEY_BYTES);

/** AES-256-GCM: what was changed on disk, or made with another key, doesn't decrypt. */
export function aesCipher(key: () => Buffer | undefined): SecretCipher {
  const need = (): Buffer => {
    const now = key();
    if (now?.length !== KEY_BYTES) throw new Error("ARIA doesn't have its key.");
    return now;
  };
  return {
    isEncryptionAvailable: () => key()?.length === KEY_BYTES,
    encryptString(text) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv("aes-256-gcm", need(), nonce, { authTagLength: TAG_BYTES });
      const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([Buffer.from([FORM]), nonce, cipher.getAuthTag(), data]);
    },
    decryptString(data) {
      const start = 1 + NONCE_BYTES + TAG_BYTES;
      if (data[0] !== FORM || data.length < start) throw new Error("That isn't something ARIA encrypted.");
      const decipher = createDecipheriv("aes-256-gcm", need(), data.subarray(1, 1 + NONCE_BYTES), { authTagLength: TAG_BYTES });
      decipher.setAuthTag(data.subarray(1 + NONCE_BYTES, start));
      return Buffer.concat([decipher.update(data.subarray(start)), decipher.final()]).toString("utf8");
    },
  };
}
