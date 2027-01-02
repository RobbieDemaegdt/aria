/**
 * The one key your keys and tokens are encrypted with (docs/linux-plan.md, "Secrets"). A server has no keyring: systemd has the key, and
 * hands it to ARIA as a file only ARIA can read, outside its data folder. So a copy of that folder tells nobody your keys.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { aesCipher, newKey, type SecretCipher } from "@aria/core";

/** As install.sh makes it: 32 bytes in base64, on one line. */
export function readKey(file: string): Buffer {
  const text = readFileSync(file, "utf8").trim();
  const key = Buffer.from(text, "base64");
  if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== text.replace(/=+$/, "")) throw new Error(`${file} isn't a key of ARIA's.`);
  return key;
}

export interface ServiceKey {
  cipher: SecretCipher;
  /** Why there's none, for the log. ARIA runs without it, and keeps no keys. */
  problem?: string;
}

/** `file`: where systemd put it. Without one, `own` is a folder for a development run, which makes a key of its own there. */
export function serviceKey(file: string | undefined, own?: string): ServiceKey {
  let key: Buffer | undefined;
  let problem: string | undefined;
  try {
    if (file) key = readKey(file);
    else if (own) {
      const kept = path.join(own, "development.key");
      if (!existsSync(kept)) writeFileSync(kept, `${newKey().toString("base64")}\n`, { mode: 0o600, flag: "wx" });
      chmodSync(kept, 0o600);
      key = readKey(kept);
    } else problem = "systemd gave ARIA no key.";
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  return {
    cipher: { ...aesCipher(() => key), why: (what) => (key ? undefined : `ARIA can't ${what}: it has no key on this server. ${problem ?? ""} Run the installer again to put that right.`) },
    ...(problem ? { problem } : {}),
  };
}
