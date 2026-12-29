import { describe, expect, it } from "vitest";
import { aesCipher, newKey } from "../src/util/cipher.ts";

describe("ARIA's own encryption", () => {
  it("gives back what went in, and never the same bytes twice", () => {
    const key = newKey();
    const cipher = aesCipher(() => key);
    for (const text of ["", "sk-1", "héé 🔑", "x".repeat(100_000)]) {
      const blob = cipher.encryptString(text);
      expect(cipher.decryptString(blob)).toBe(text);
      expect(cipher.encryptString(text).equals(blob)).toBe(false);
    }
  });

  it("refuses what was changed, cut off, or made with another key", () => {
    const key = newKey();
    const cipher = aesCipher(() => key);
    const blob = cipher.encryptString("sk-1");
    for (let i = 0; i < blob.length; i++) {
      const changed = Buffer.from(blob);
      changed[i]! ^= 1;
      expect(() => cipher.decryptString(changed), `byte ${i}`).toThrow();
      expect(() => cipher.decryptString(blob.subarray(0, i)), `${i} bytes`).toThrow();
    }
    const other = newKey();
    expect(() => aesCipher(() => other).decryptString(blob)).toThrow();
  });

  it("isn't there without a whole key", () => {
    for (const key of [undefined, Buffer.alloc(0), Buffer.alloc(16)]) {
      const cipher = aesCipher(() => key);
      expect(cipher.isEncryptionAvailable()).toBe(false);
      expect(() => cipher.encryptString("x")).toThrow("ARIA doesn't have its key.");
    }
  });
});
