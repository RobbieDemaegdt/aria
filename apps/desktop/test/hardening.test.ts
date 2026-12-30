import { describe, expect, it } from "vitest";
import { allowsPermission } from "../src/main/hardening";

describe("allowsPermission", () => {
  it("gives the microphone and nothing else", () => {
    expect(allowsPermission("media", ["audio"])).toBe(true);
    expect(allowsPermission("media", ["video"])).toBe(false);
    expect(allowsPermission("media", ["audio", "video"])).toBe(false);
    expect(allowsPermission("media", [])).toBe(false);
    expect(allowsPermission("media")).toBe(false);
    for (const other of ["geolocation", "notifications", "clipboard-read", "openExternal", "fileSystem", "hid", "serial", "usb"]) {
      expect(allowsPermission(other)).toBe(false);
    }
  });
});
