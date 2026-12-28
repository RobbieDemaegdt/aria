/** ARIA's certificate on another device (D113): whether its browser recognizes the PC, what the device is, and its steps. */
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveBeside } from "../src/main/save-file";
import { AndroidGuide, CertificateSteps, keptStep } from "../src/renderer/src/web/Certificate";
import { deviceKind, isFirefox, type DeviceKind } from "../src/renderer/src/web/deviceKind";
import { askBrowser } from "../src/renderer/src/web/trust";

describe("whether the browser recognizes the PC", () => {
  const error = (name: string) => Object.assign(new Error(name), { name });
  const worker = (register: () => Promise<unknown>, update: () => Promise<unknown> = async () => undefined) => ({ register: async () => (await register(), { update }) });

  it("is a yes only when the PC gave the service worker just now", async () => {
    expect(await askBrowser(worker(async () => undefined))).toBe("yes");
    // Kept from an earlier visit, and the PC is gone or has another certificate.
    expect(await askBrowser(worker(async () => undefined, () => Promise.reject(error("TypeError"))))).toBe("unknown");
  });
  it("is a no when the browser refuses the certificate, and no answer is no no", async () => {
    expect(await askBrowser(worker(() => Promise.reject(error("SecurityError"))))).toBe("no");
    expect(await askBrowser(worker(() => Promise.reject(error("TypeError"))))).toBe("unknown");
    expect(await askBrowser(undefined)).toBe("unknown");
  });
});

describe("the steps", () => {
  const CHROME = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36";
  it("knows the device by its browser, and a Samsung by its model", () => {
    const kinds: Array<[DeviceKind, string, Parameters<typeof deviceKind>[1]?]> = [
      ["android", CHROME],
      ["android", CHROME, { model: "Pixel 9" }],
      ["samsung", CHROME, { model: "SM-S931B" }],
      ["samsung", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36"],
      ["android", "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0"],
      ["ios", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"],
      ["ios", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15", { touchPoints: 5 }],
      ["mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"],
      ["windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36 Edg/146.0.0.0", { touchPoints: 10 }],
      ["other", "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0"],
    ];
    for (const [kind, agent, more] of kinds) expect(deviceKind(agent, more), `${agent} ${JSON.stringify(more)}`).toBe(kind);
    expect(isFirefox(CHROME)).toBe(false);
  });
  it("names the right choice on every phone, and closing the browser on every device", () => {
    const guide = (kind: "android" | "samsung") => [0, 1, 2, 3].map((step) => renderToStaticMarkup(<AndroidGuide kind={kind} start={step} />)).join("");
    const text = (kind: DeviceKind, firefox = false) => renderToStaticMarkup(<CertificateSteps kind={kind} firefox={firefox} />) + (kind === "android" || kind === "samsung" ? guide(kind) : "");
    for (const kind of ["android", "samsung", "ios", "windows", "mac", "other"] as const) {
      expect(text(kind), kind).toMatch(/(Close|Quit) [^.]*browser/);
      // Whatever the browser does with the download, there's another way.
      expect(text(kind), kind).toContain("Save the certificate…");
    }
    for (const kind of ["android", "samsung"] as const) expect(text(kind), kind).toContain("CA certificate");
    expect(text("android")).toContain("Encryption &amp; credentials");
    expect(text("samsung")).toContain("Install from device storage");
    expect(text("ios")).toContain("Certificate Trust Settings");
    expect(text("windows")).toContain("Trusted Root Certification Authorities");
    expect(text("android", true)).toContain("Firefox may go on warning");
    expect(text("windows", true)).not.toContain("Firefox may go on warning");
  });
  it("on Android, says not to open the file before the tap, and that the message about it is normal after it", () => {
    for (const kind of ["android", "samsung"] as const) {
      const steps = [0, 1, 2, 3].map((step) => renderToStaticMarkup(<AndroidGuide kind={kind} start={step} />));
      expect(steps[0], kind).toContain("Only download it, don&#x27;t open it.");
      expect(steps[1], kind).toMatch(/Can&#x27;t install CA certificates.*That&#x27;s normal, and the file is saved/s);
      expect(steps[2], kind).toContain("aria-ca.crt");
      expect(steps[3], kind).toContain("certificate-still-warns");
      steps.forEach((html, i) => expect(html, kind).toContain(`Step ${i + 1} of 4`));
      expect(steps[0], kind).not.toContain("certificate-back");
    }
    expect(renderToStaticMarkup(<CertificateSteps kind="windows" />)).not.toContain("Can&#x27;t install CA certificates");
  });
  it("starts at the step it was at, and at the first with anything else", () => {
    expect(["0", "1", "2", "3"].map(keptStep)).toEqual([0, 1, 2, 3]);
    for (const other of [null, undefined, "", "4", "-1", "1.5", "x"]) expect(keptStep(other), String(other)).toBe(0);
  });
  it("saves the file from the page, but opens it from the PC on an iPhone", () => {
    expect(renderToStaticMarkup(<CertificateSteps kind="android" />)).toContain("certificate-loading");
    expect(renderToStaticMarkup(<CertificateSteps kind="android" />)).not.toContain('href="/aria-ca.crt"');
    expect(renderToStaticMarkup(<CertificateSteps kind="ios" />)).toMatch(/<a href="\/aria-ca.crt" (?!download)/);
  });
});

describe("saving the certificate on the PC", () => {
  let folder: string;
  beforeEach(() => void (folder = mkdtempSync(path.join(os.tmpdir(), "aria-save-"))));
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it("never writes over a file that's there, and doesn't pile up copies", () => {
    const downloads = path.join(folder, "Downloads");
    const first = saveBeside(downloads, "aria-ca.crt", "mine");
    expect(first).toBe(path.join(downloads, "aria-ca.crt"));
    expect(saveBeside(downloads, "aria-ca.crt", "mine")).toBe(first);
    writeFileSync(first, "of ARIA Preview");
    mkdirSync(path.join(downloads, "aria-ca (1).crt"));
    expect(saveBeside(downloads, "aria-ca.crt", "mine")).toBe(path.join(downloads, "aria-ca (2).crt"));
    expect(readFileSync(first, "utf8")).toBe("of ARIA Preview");
    expect(readdirSync(downloads)).toHaveLength(3);
  });
});
