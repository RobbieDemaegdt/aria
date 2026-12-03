/**
 * Builds the Windows installer (`npm run dist`) or the unpacked app (`npm run pack`, `--dir`). Which app depends on the
 * version in package.json (D94): a release (0.5.0) builds ARIA from electron-builder.yml, a pre-release (0.5.0-beta.1)
 * builds ARIA Preview from electron-builder.preview.yml, a separate app that installs next to ARIA.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { build, Platform } from "electron-builder";

const appDir = path.resolve(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(path.join(appDir, "package.json"), "utf8"));
// A pre-release has a hyphen after its numbers (0.5.0-beta.1); build metadata (+…) alone doesn't make one.
const preview = /^\d+\.\d+\.\d+-/.test(version);
const config = preview ? "electron-builder.preview.yml" : "electron-builder.yml";
const dir = process.argv.includes("--dir");

process.stdout.write(`Building ${preview ? "ARIA Preview" : "ARIA"} v${version} (${config}${dir ? ", unpacked" : ""})
`);
await build({
  projectDir: appDir,
  config: path.join(appDir, config),
  targets: Platform.WINDOWS.createTarget(dir ? "dir" : "nsis"),
  publish: "never",
});
