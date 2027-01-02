/** The try itself (run.sh), as root in the container: it starts ARIA as the user `sam`, and talks to its window from outside. */
/* global fetch, setTimeout, WebSocket */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import console from "node:console";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import https from "node:https";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const [kind, old, next] = process.argv.slice(2);
const PORT = 9222;
const REPO = "RobbieDemaegdt/aria";
const PACKAGE = "aria-preview-desktop";
const appImage = kind === "appimage";
/** How ARIA is started, and the program that runs then: an AppImage's is in a place made for that one time. */
const command = appImage ? "/home/sam/ARIA Preview.AppImage" : PACKAGE;
const isAria = (exe) => (appImage ? new RegExp(`^/tmp/\\.mount_[^/]+/${PACKAGE}`).test(exe) : exe.startsWith(`/opt/ARIA Preview/${PACKAGE}`));
const step = (text) => console.log(`== ${text}`);

const machine = execFileSync("uname", ["-m"], { encoding: "utf8" }).trim();
const fileName = (version) =>
  appImage ? `ARIA-Preview-${version}-${machine === "x86_64" ? "x86_64" : "arm64"}.AppImage`
  : kind === "deb" ? `${PACKAGE}_${version}_${machine === "x86_64" ? "amd64" : "arm64"}.deb` : `${PACKAGE}-${version}.${machine}.rpm`;
/** The version that's there, as the package manager writes it; of an AppImage, whether it's the next one. */
const written = (version) => (appImage ? version : version.replace("-", "~"));
const installed = () => {
  if (appImage) return readFileSync(command).equals(readFileSync(packageFile)) ? next : old;
  const [program, ...args] = kind === "deb" ? ["dpkg-query", "--showformat=${Version}", "--show", PACKAGE] : ["rpm", "--query", "--queryformat", "%{VERSION}", PACKAGE];
  return execFileSync(program, args, { encoding: "utf8" }).trim();
};

// ── GitHub, made up ──────────────────────────────────────────────────────────

const packageFile = path.join("/packages", fileName(next));
const sha256 = await new Promise((resolve) => {
  const hash = createHash("sha256");
  createReadStream(packageFile).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex")));
});
const github = { sums: `${sha256}  ${fileName(next)}\n`, downloads: 0 };
const base = `https://github.com/${REPO}/releases/download/v${next}`;
https
  .createServer({ key: readFileSync("/own/github.key"), cert: readFileSync("/own/github.crt") }, (request, response) => {
    const url = `https://${request.headers.host}${request.url}`;
    if (url.startsWith(`https://api.github.com/repos/${REPO}/releases`)) {
      const asset = { name: fileName(next), browser_download_url: `${base}/${fileName(next)}`, size: statSync(packageFile).size, digest: `sha256:${sha256}` };
      const release = { tag_name: `v${next}`, name: `ARIA Preview v${next}`, html_url: `https://github.com/${REPO}/releases/tag/v${next}`, draft: false, prerelease: true, assets: [asset] };
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify([release]));
    } else if (url === `${base}/SHA256SUMS`) {
      response.end(github.sums);
    } else if (url === `${base}/${fileName(next)}`) {
      response.writeHead(302, { location: `https://release-assets.githubusercontent.com/${fileName(next)}` }).end();
    } else if (url === `https://release-assets.githubusercontent.com/${fileName(next)}`) {
      github.downloads++;
      response.setHeader("content-length", statSync(packageFile).size);
      createReadStream(packageFile).pipe(response);
    } else {
      response.writeHead(404).end();
    }
  })
  .listen(443, "127.0.0.1");

// ── ARIA ─────────────────────────────────────────────────────────────────────

const HOME = "/home/sam";
const id = (option) => Number(execFileSync("id", [option, "sam"], { encoding: "utf8" }));
const [uid, gid] = [id("-u"), id("-g")];
const own = { uid, gid, cwd: HOME };
execFileSync("mkdir", ["-p", "-m", "700", "/tmp/run-sam"]);
execFileSync("chown", ["sam", "/tmp/run-sam"]);
const env = { HOME, USER: "sam", LOGNAME: "sam", SHELL: "/bin/bash", LANG: "C.UTF-8", PATH: "/usr/bin:/bin", DISPLAY: ":77", XDG_RUNTIME_DIR: "/tmp/run-sam", XDG_CURRENT_DESKTOP: "GNOME", DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/run-sam/bus" };
spawn("Xvfb", [":77", "-screen", "0", "1280x900x24", "-nolisten", "tcp"], { ...own, stdio: "ignore" });
spawn("dbus-daemon", ["--session", "--address=unix:path=/tmp/run-sam/bus", "--nofork"], { ...own, env, stdio: "ignore" });
await sleep(1_000);
const keyring = spawn("gnome-keyring-daemon", ["--unlock", "--foreground", "--components=secrets"], { ...own, env, stdio: ["pipe", "ignore", "ignore"] });
keyring.stdin.end("aria");
await sleep(500);

// Chromium takes the certificate made for this try by its key. It's the only thing here that ARIA on a PC doesn't have.
const key = readFileSync("/own/github.pin", "utf8").trim();
let output = "";
function start() {
  const child = spawn(command, [`--remote-debugging-port=${PORT}`, `--ignore-certificate-errors-spki-list=${key}`, `--user-data-dir=${HOME}/.config/ARIA Preview`], { ...own, env, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
  return child;
}

/** Runs `code` in ARIA's window and gives what it says. */
async function inWindow(code) {
  const pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = pages.find((p) => p.type === "page");
  if (!page) throw new Error("There's no window yet.");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("The window doesn't answer."));
  });
  try {
    return await new Promise((resolve, reject) => {
      // Said here, or the whole try waits until CI ends it, without a word.
      setTimeout(() => reject(new Error(`ARIA didn't answer to ${code}.`)), 60_000).unref();
      socket.onmessage = ({ data }) => {
        const { id, result } = JSON.parse(data);
        if (id !== 1) return;
        if (result.exceptionDetails) reject(new Error(result.exceptionDetails.exception?.description ?? "It failed in the window."));
        else resolve(result.result.value);
      };
      socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `(async () => (${code}))()`, awaitPromise: true, returnByValue: true } }));
    });
  } finally {
    socket.close();
  }
}

/** A program as the user, and what it ended with. */
const inUser = (program, ...args) => new Promise((resolve) => spawn(program, args, { ...own, env, stdio: "ignore" }).once("exit", resolve));

async function until(what, look, ms = 60_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const found = await look();
      if (found) return found;
      last = undefined;
    } catch (error) {
      last = error;
    }
    await sleep(250);
  }
  throw new Error(`Waited too long for ${what}.${last ? ` ${last.message}` : ""}`);
}

/** ARIA's own process: the one that isn't a helper of Chromium's. */
function running() {
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      if (!isAria(readlinkSync(`/proc/${pid}/exe`))) continue;
      if (!readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("--type=")) return { pid: Number(pid), exe: readlinkSync(`/proc/${pid}/exe`) };
    } catch {
      // It ended while we looked.
    }
  }
  return undefined;
}

const state = () => inWindow("window.aria.getState()");
async function healthy(version) {
  await until("ARIA's window", async () => (await state()).status.state !== "starting");
  const now = await state();
  assert.equal(now.appVersion, version);
  assert.equal(now.pc.keys.state, "keyring", "the keyring keeps ARIA's key");
  assert.equal(now.pc.windowSandbox, undefined, "the window has Chromium's sandbox");
  assert.equal(now.pc.quickPromptCommand, `${appImage ? `'${command}'` : PACKAGE} --quick-prompt`);
  assert.equal(now.canInstallUpdates, true);
  const { checks } = await inWindow("window.aria.runDoctor()");
  const sandbox = checks.find((check) => check.id === "sandbox");
  assert.equal(sandbox.status, "ok", `the tasks' sandbox works: ${sandbox.summary} ${sandbox.remediation ?? ""}`);
}

/** What must not be installed, by the program that installs as root. */
async function refusals() {
  step("nobody can be asked for a password, so nothing is installed");
  await inWindow("window.aria.installUpdate({})");
  const failed = await until("ARIA to say why not", async () => ((s) => s.phase === "failed" && s)((await state()).updateStatus));
  assert.match(failed.reason, /couldn't ask for an administrator's password\. In a terminal .* sudo (apt|dnf) install '/);
  assert.equal(installed(), written(old));

  // From here on the desktop's answer is yes, for this one action and this user.
  writeFileSync("/etc/polkit-1/rules.d/10-aria-try.rules", 'polkit.addRule(function (action, subject) { if (action.id === "dev.aria.ARIAPreview.update" && subject.user === "sam") return polkit.Result.YES; });\n', { mode: 0o644 });
  await sleep(1_500);

  step("a package that isn't GitHub's isn't installed, and ARIA goes on");
  const right = github.sums;
  github.sums = right.replace(/^./, (c) => (c === "0" ? "1" : "0"));
  await inWindow("window.aria.installUpdate({})");
  await until("ARIA to refuse it", async () => /isn't the package GitHub has/.test((await state()).updateStatus.reason ?? ""));
  assert.equal(installed(), written(old));
  github.sums = right;

  step("the program that installs as root takes nothing but a newer version of this app");
  const helper = "/opt/ARIA Preview/resources/aria-update";
  const good = [next, packageFile, "1"];
  /** Asks it as root itself, so nothing but the program is in the way, and gives what it ended with. */
  const ended = async (...args) => {
    const child = spawn(helper, args, { stdio: ["ignore", "ignore", "ignore"], env: { PATH: "/usr/bin:/bin" } });
    return new Promise((resolve) => child.once("exit", resolve));
  };
  assert.equal(await ended(), 10);
  assert.equal(await ended("99.0.1", ...good.slice(1)), 10, "a version of ARIA, the other app");
  assert.equal(await ended("99.0.0-beta.2/../../x", ...good.slice(1)), 10, "not a version");
  assert.equal(await ended(next, "../package", "1"), 10, "not a file's whole path");
  assert.equal(await ended(next, packageFile, "1; id"), 10, "not a process");
  assert.equal(await ended(...good, "http://x -o /etc/passwd"), 10, "not a proxy");
  assert.equal(await ended(old, ...good.slice(1)), 11, "the version that's there");
  assert.equal(await ended("98.9.9-beta.9", ...good.slice(1)), 11, "an older one");
  assert.equal(await ended("99.0.0-beta.3", ...good.slice(1)), 12, "one GitHub doesn't have");
  // GitHub itself would have to have the wrong package under this name.
  const oldFile = path.join("/packages", fileName(old));
  github.sums = `${execFileSync("sha256sum", [oldFile], { encoding: "utf8" }).split(" ")[0]}  ${fileName(next)}\n`;
  assert.equal(await ended(next, oldFile, "1"), 14, "another version's package");
  github.sums = right;
  assert.equal(await inUser(helper, ...good), 10, "and without root it does nothing");
  assert.equal(installed(), written(old));
  assert.deepEqual(readdirSync("/var/cache").filter((name) => name.startsWith("aria-update")), [], "it cleans up after itself");
}

try {
  step(`ARIA Preview ${old} starts, with its keys and the sandbox`);
  assert.equal(installed(), written(old));
  start();
  // A new installation asks where ARIA runs, and until you say so there's nothing of it.
  const app = await until("the first question", () => inWindow("window.ariaApp.state()"));
  assert.deepEqual([app.first, app.here.on, existsSync(`${HOME}/.config/ARIA Preview/aria.db`)], [true, false, false]);
  assert.equal(await inWindow('window.ariaApp.do({ do: "choose", what: "here" })'), null);
  await healthy(old);

  step("it finds the next version");
  const found = await inWindow("window.aria.checkForUpdates()");
  assert.equal(found.status, "available", JSON.stringify(found));
  assert.equal(found.update.installerName, fileName(next));
  if (!appImage) {
    // ARIA is another package, which can be there too: nothing of this one may have a name that's ARIA's.
    const [lister, ...how] = kind === "deb" ? ["dpkg", "--listfiles"] : ["rpm", "--query", "--list"];
    const files = execFileSync(lister, [...how, PACKAGE], { encoding: "utf8" }).trim().split("\n").filter((file) => file !== "/." && !statSync(file).isDirectory());
    assert.ok(files.length > 100);
    assert.deepEqual(files.filter((file) => !/^\/opt\/ARIA Preview\/|aria-preview-desktop|dev\.aria\.ARIAPreview/.test(file)), [], "each file has ARIA Preview's name");
    await refusals();
  }

  step(`it installs ${next} and starts again`);
  const before = running();
  await inWindow("window.aria.installUpdate({})");
  await until("the new version", () => installed() === written(next), 120_000);
  const after = await until("ARIA to come back", () => ((now) => now && now.pid !== before.pid && now)(running()));
  assert.ok(!after.exe.includes("(deleted)"), "it's the new program that runs");
  // The old package's clean-up runs after the new one is there, on Fedora.
  if (!appImage) assert.ok(existsSync(`/usr/bin/${PACKAGE}`), "the command is still there");
  assert.equal(github.downloads, 1, "the download was kept through both tries");

  step(`ARIA Preview ${next} works`);
  process.kill(after.pid);
  await until("ARIA to stop", () => !running());
  start();
  await healthy(next);
  assert.equal((await inWindow("window.ariaApp.state()")).first, false, "it asks only once");
  assert.equal((await state()).updateStatus.phase, "idle");
  assert.equal(statSync(`${HOME}/.config/ARIA Preview`).mode & 0o777, 0o700);

  if (!appImage) {
    step("taking it away leaves nothing of it behind, and your data stays");
    process.kill(running().pid);
    await until("ARIA to stop", () => !running());
    execFileSync(kind === "deb" ? "apt-get" : "dnf", ["remove", "-y", PACKAGE], { stdio: "ignore" });
    for (const file of ["/opt/ARIA Preview", `/usr/bin/${PACKAGE}`, "/usr/share/applications/dev.aria.ARIAPreview.desktop"]) assert.ok(!existsSync(file), `${file} is gone`);
    assert.ok(existsSync(`${HOME}/.config/ARIA Preview/aria.db`));
  }
  console.log("All of it works.");
  process.exit(0);
} catch (error) {
  console.error(error);
  console.error("── what ARIA printed ──\n", output.slice(-3_000));
  for (const file of ["/var/log/aria-update.log", `${HOME}/.config/ARIA Preview/logs/aria.log`]) if (existsSync(file)) console.error(`── ${file} ──\n`, readFileSync(file, "utf8").slice(-3_000));
  process.exit(1);
}
