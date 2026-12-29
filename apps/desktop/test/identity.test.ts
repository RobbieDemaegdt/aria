/**
 * The app's identity is written in a few places that must agree: `identity.ts`, `index.ts`, the two electron-builder files,
 * `scripts/dist.mjs`, the installer workflow. There are two apps (D94): ARIA, and ARIA Preview, built from a pre-release.
 * These tests read the files, so a name changed in one place and not the others fails here, whatever the name is.
 */
import { LAN_PORT, LAN_PREVIEW_PORT } from "@aria/core";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { installerNameFor } from "@aria/core";
import { describe, expect, it } from "vitest";
import { dropDevSwitches } from "../src/main/hardening";
import { APP_ID, appIdentity, PREVIEW_APP_ID, PREVIEW_PRODUCT_NAME, PRODUCT_NAME, userDataDir } from "../src/main/identity";

const appDir = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(appDir, "..", "..");
const read = (...p: string[]) => readFileSync(path.join(repoRoot, ...p), "utf8");
const builder = read("apps", "desktop", "electron-builder.yml");
const previewBuilder = read("apps", "desktop", "electron-builder.preview.yml");
const dist = read("apps", "desktop", "scripts", "dist.mjs");
const indexTs = read("apps", "desktop", "src", "main", "index.ts");
const installer = read(".github", "workflows", "installer.yml");
/** A value of a key in an electron-builder file, at any depth (or undefined when it has none). */
const value = (file: string, key: string): string | undefined => {
  const m = new RegExp(`^\\s*${key}:\\s*(.+?)\\s*$`, "m").exec(file);
  return m?.[1]!.replace(/^["']|["']$/g, "");
};
const yml = (key: string): string => {
  const v = value(builder, key);
  if (v === undefined) throw new Error(`electron-builder.yml has no ${key}`);
  return v;
};
/** ARIA Preview's value: its own where it sets one, else electron-builder.yml's (`extends`). */
const previewYml = (key: string): string => value(previewBuilder, key) ?? yml(key);
/** What `${productName}`, `${version}` and `${ext}` make of an artifact name. */
const artifact = (pattern: string, productName: string, version: string) =>
  pattern.replace("${productName}", productName).replace("${version}", version).replace("${ext}", "exe");

describe("what each app is called, in every place that says it", () => {
  it("has one product name and one app id for ARIA, the same in electron-builder.yml", () => {
    expect(yml("appId")).toBe(APP_ID);
    expect(yml("productName")).toBe(PRODUCT_NAME);
    expect(yml("executableName")).toBe(PRODUCT_NAME);
    expect(yml("shortcutName")).toBe(PRODUCT_NAME);
    expect(yml("uninstallDisplayName")).toBe(PRODUCT_NAME);
  });

  it("has ARIA Preview's own, in electron-builder.preview.yml, on top of everything else of ARIA's", () => {
    expect(value(previewBuilder, "extends")).toBe("./electron-builder.yml");
    expect(previewYml("appId")).toBe(PREVIEW_APP_ID);
    expect(previewYml("productName")).toBe(PREVIEW_PRODUCT_NAME);
    expect(previewYml("executableName")).toBe(PREVIEW_PRODUCT_NAME);
    expect(previewYml("shortcutName")).toBe(PREVIEW_PRODUCT_NAME);
    expect(previewYml("uninstallDisplayName")).toBe(PREVIEW_PRODUCT_NAME);
    expect(PREVIEW_APP_ID).not.toBe(APP_ID);
    expect(PREVIEW_PRODUCT_NAME).not.toBe(PRODUCT_NAME);
    // Only what makes it another app: the rest (files, fuses, NSIS options) is ARIA's.
    expect(previewBuilder).not.toMatch(/^files:|^electronFuses:|^asar/m);
  });

  it("knows which app a version is, and gives each its own download folder", () => {
    expect(appIdentity("0.5.0")).toEqual({ edition: "stable", productName: PRODUCT_NAME, appId: APP_ID, downloadFolder: "ARIA-update", lanPort: LAN_PORT, linuxId: "dev.aria.ARIA", linuxName: "aria-desktop" });
    expect(appIdentity("0.5.0-beta.1")).toEqual({ edition: "preview", productName: PREVIEW_PRODUCT_NAME, appId: PREVIEW_APP_ID, downloadFolder: "ARIA-Preview-update", lanPort: LAN_PREVIEW_PORT, linuxId: "dev.aria.ARIAPreview", linuxName: "aria-preview-desktop" });
  });

  it("uses the identity of the running version in index.ts, and nowhere sets the data folder or the id another way", () => {
    expect(indexTs).toContain("const identity = appIdentity(appVersion);");
    expect(indexTs).toContain("app.setName(identity.productName);");
    expect(indexTs).toContain("app.setAppUserModelId(identity.appId);");
    expect(indexTs).toContain('app.setPath("userData", userDataDir(app.getPath("appData"), identity.productName, process.env));');
    expect(indexTs.match(/setPath\("userData"/g)).toHaveLength(1);
    expect(indexTs.match(/setAppUserModelId\(/g)).toHaveLength(1);
    expect(indexTs.match(/setName\(/g)).toHaveLength(1);
    expect(indexTs).not.toContain(APP_ID);
  });

  it("names each installer as the updater looks for it, and builds a pre-release from ARIA Preview's file", () => {
    expect(artifact(yml("artifactName"), yml("productName"), "0.5.0")).toBe(installerNameFor("0.5.0"));
    expect(artifact(previewYml("artifactName"), previewYml("productName"), "0.5.0-beta.1")).toBe(installerNameFor("0.5.0-beta.1"));
    expect(dist).toContain('preview ? "electron-builder.preview.yml" : "electron-builder.yml"');
  });

  it("finds and uploads the installer the workflow built, whichever app it is", () => {
    const globs = [...installer.matchAll(/apps\/desktop\/dist\/([^"'\s]*)/g)].map((m) => m[1]!);
    expect(globs.length).toBeGreaterThanOrEqual(2);
    for (const glob of globs.filter((g) => /\.exe/.test(g))) expect(glob).toMatch(/^\$(?:env:INSTALLER|\{\{ needs\.resolve\.outputs\.installer \}\})-/);
    const prefixes = [...installer.matchAll(/"(ARIA[A-Za-z-]*-Setup)"/g)].map((m) => m[1]!);
    expect(new Set(prefixes)).toEqual(new Set(["ARIA-Setup", "ARIA-Preview-Setup"]));
    expect(installerNameFor("0.5.0").startsWith("ARIA-Setup-")).toBe(true);
    expect(installerNameFor("0.5.0-beta.1").startsWith("ARIA-Preview-Setup-")).toBe(true);
  });

  it("keeps the workspace packages out of the installer, whatever their scope is called", () => {
    const rootPkg = JSON.parse(read("package.json")) as { workspaces: string[] };
    const scopes = new Set<string>();
    let workspaces = 0;
    for (const pattern of rootPkg.workspaces) {
      const dir = pattern.replace(/\/\*$/, "");
      for (const entry of readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
        if (!entry.isDirectory() || !existsSync(path.join(repoRoot, dir, entry.name, "package.json"))) continue;
        const pkg = JSON.parse(read(dir, entry.name, "package.json")) as { name: string };
        workspaces++;
        const scope = /^(@[^/]+)\//.exec(pkg.name)?.[1];
        if (scope) scopes.add(scope);
      }
    }
    expect(workspaces).toBe(4);
    expect([...scopes]).toHaveLength(1);
    const scope = [...scopes][0]!;
    expect(builder).toContain(`"!node_modules/${scope}/**"`);
    expect(builder).toContain(`"!**/node_modules/${scope}/**"`);
  });
});

describe("userDataDir: where everything the app stores goes", () => {
  const appData = path.join("C:", "Users", "sam", "AppData", "Roaming");

  it("is <appData>\\<product name> on every start", () => {
    expect(userDataDir(appData, PRODUCT_NAME, {})).toBe(path.join(appData, PRODUCT_NAME));
    expect(path.basename(userDataDir(appData, PRODUCT_NAME, {}))).toBe(yml("productName"));
    expect(userDataDir(appData, "Two Words", {})).toBe(path.join(appData, "Two Words"));
  });

  it("lets a test name the data folder, or the folder it goes under, and the first wins", () => {
    // A folder of this system: `D:\\tmp` on Windows, `/tmp` on Linux.
    const drive = process.platform === "win32" ? "D:" : "/";
    const dir = path.join(drive, "tmp", "data");
    expect(userDataDir(appData, PRODUCT_NAME, { ARIA_DATA_DIR: dir })).toBe(dir);
    expect(userDataDir(appData, PRODUCT_NAME, { ARIA_APPDATA_DIR: path.join(drive, "tmp", "appdata") })).toBe(path.join(drive, "tmp", "appdata", PRODUCT_NAME));
    expect(userDataDir(appData, PRODUCT_NAME, { ARIA_DATA_DIR: dir, ARIA_APPDATA_DIR: path.join(drive, "tmp", "appdata") })).toBe(dir);
    expect(userDataDir(appData, PRODUCT_NAME, { ARIA_DATA_DIR: "", ARIA_APPDATA_DIR: "" })).toBe(path.join(appData, PRODUCT_NAME));
  });

  it("is never moved by a packaged build's environment (both switches are dropped first)", () => {
    const env: NodeJS.ProcessEnv = { ARIA_DATA_DIR: "D:\\elsewhere", ARIA_APPDATA_DIR: "D:\\elsewhere", PATH: "C:\\bin" };
    dropDevSwitches(true, env);
    expect(env).toEqual({ PATH: "C:\\bin" });
    expect(userDataDir(appData, PRODUCT_NAME, env)).toBe(path.join(appData, PRODUCT_NAME));
  });

  it("refuses a product name that isn't a plain folder name", () => {
    for (const bad of ["", ".", "..", "a\\b", "a/b", "C:", "..\\x", "a*b", 'a"b']) expect(() => userDataDir(appData, bad, {})).toThrow(/can't be the name of a data folder/);
  });
});
