/**
 * Builds the packages of the system it runs on (`npm run dist`): the installer on Windows, and a .deb, an .rpm and an AppImage on Linux. Or
 * the unpacked app (`npm run pack`, `--dir`). Words after it name the Linux packages to build: `npm run dist -- deb`. `--quick` compresses
 * them less: larger, and made in seconds, for trying them out.
 *
 * Which app depends on the version in package.json (D94): a release (0.5.0) builds ARIA from electron-builder.yml, a pre-release
 * (0.5.0-beta.1) builds ARIA Preview from electron-builder.preview.yml, a separate app that installs next to ARIA.
 */
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { archFromString, build, Platform } from "electron-builder";

const appDir = path.resolve(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(path.join(appDir, "package.json"), "utf8"));
// A pre-release has a hyphen after its numbers (0.5.0-beta.1); build metadata (+…) alone doesn't make one.
const preview = /^\d+\.\d+\.\d+-/.test(version);
const config = preview ? "electron-builder.preview.yml" : "electron-builder.yml";
const dir = process.argv.includes("--dir");
const linux = process.platform === "linux";
const LINUX_TARGETS = ["deb", "rpm", "AppImage"];
const quick = process.argv.includes("--quick");
const named = process.argv.slice(2).filter((word) => !word.startsWith("-"));
for (const word of named) if (!linux || !LINUX_TARGETS.includes(word)) throw new Error(`There's no package called ${word} here.`);

const names = {
  PRODUCT: preview ? "ARIA Preview" : "ARIA",
  PACKAGE: preview ? "aria-preview-desktop" : "aria-desktop",
  ID: preview ? "dev.aria.ARIAPreview" : "dev.aria.ARIA",
  PREVIEW: preview ? "yes" : "no",
};

/** What a Linux package brings to update itself, with this app's own names in it, and what it does when it's taken away. */
function linuxFiles() {
  const out = path.join(appDir, "out", "linux");
  mkdirSync(out, { recursive: true });
  for (const [from, to, mode] of [["aria-update.sh", "aria-update", 0o755], ["update.policy", "update.policy", 0o644]]) {
    const text = readFileSync(path.join(appDir, "linux", from), "utf8").replace(/@([A-Z]+)@/g, (_, name) => names[name]);
    writeFileSync(path.join(out, to), text, { mode });
  }
  // electron-builder's own clean-up, which takes the program's link and its AppArmor profile away. Not when a newer version comes in this one's
  // place: rpm runs the old package's script once the new one is there, and it would take the new one's.
  const [first, ...rest] = readFileSync(templates("after-remove.tpl"), "utf8").split("\n");
  const guard = "# An update: dpkg says so in a word, rpm by how many versions stay.\ncase \"$1\" in upgrade | failed-upgrade | abort-* | [1-9]*) exit 0 ;; esac";
  writeFileSync(path.join(out, "after-remove.tpl"), [first, guard, ...rest].join("\n"));
}

/** One of electron-builder's own templates for Linux. */
const templates = (name) => {
  const lib = createRequire(createRequire(import.meta.url).resolve("electron-builder")).resolve("app-builder-lib");
  return path.join(lib.slice(0, lib.lastIndexOf("app-builder-lib") + "app-builder-lib".length), "templates", "linux", name);
};

/**
 * Nobody but root may change an installed program. Electron's own files come with rights for everyone, and a package keeps what it's given,
 * so any user of the PC could have put another program in ARIA's place.
 */
function closeToOthers(folder) {
  for (const name of [".", ...readdirSync(folder, { recursive: true })]) {
    const file = path.join(folder, name);
    const stat = lstatSync(file);
    if (!stat.isSymbolicLink()) chmodSync(file, stat.isDirectory() || stat.mode & 0o100 ? 0o755 : 0o644);
  }
}

const targets = linux
  ? Platform.LINUX.createTarget(dir ? "dir" : named.length > 0 ? named : LINUX_TARGETS, archFromString(process.arch))
  : Platform.WINDOWS.createTarget(dir ? "dir" : "nsis");
if (linux) linuxFiles();
/** For fpm, which makes the packages: this file, at that place. */
const policy = `out/linux/update.policy=/usr/share/polkit-1/actions/${names.ID}.update.policy`;

process.stdout.write(`Building ${preview ? "ARIA Preview" : "ARIA"} v${version} (${config}${dir ? ", unpacked" : ""})
`);
await build({
  projectDir: appDir,
  config: {
    extends: path.join(appDir, config),
    ...(linux
      ? {
          afterPack: ({ appOutDir }) => closeToOthers(appOutDir),
          // Not in the .yml files: electron-builder adds ARIA Preview's list to ARIA's, and two packages with one file in both can't be
          // installed next to each other.
          deb: { fpm: [policy], ...(quick ? { compression: "gz" } : {}) },
          // Its folders are its own, and go with it. (dpkg sees to that by itself.)
          rpm: { fpm: [`--directories=/opt/${names.PRODUCT}`, policy], ...(quick ? { compression: "gzip" } : {}) },
        }
      : {}),
  },
  targets,
  publish: "never",
});
