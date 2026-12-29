/**
 * What the runtime's process gets of ARIA's environment. Each command of a task gets it too, also in the sandbox.
 */

import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";

/** Which account the runtime uses is the CLI's sign-in, not a token that happens to be there. */
const STRIPPED_KEYS = new Set(["GH_TOKEN", "GITHUB_TOKEN", "GH_HOST", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "COPILOT_GITHUB_TOKEN"]);

/** Your session, the network and the place of things: what a program on Linux expects to find. */
const LINUX_SESSION = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "COLORTERM", "LANG", "LANGUAGE", "TZ", "PWD",
  "TMPDIR", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "DESKTOP_SESSION",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "FTP_PROXY",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GIT_SSL_CAINFO",
  "EDITOR", "VISUAL", "PAGER", "LESS", "NO_COLOR", "FORCE_COLOR", "CI", "SOURCE_DATE_EPOCH",
  "LD_LIBRARY_PATH", "PKG_CONFIG_PATH", "CPATH", "LIBRARY_PATH", "CC", "CXX", "CFLAGS", "CXXFLAGS", "LDFLAGS", "MAKEFLAGS",
  "NODE_OPTIONS", "NODE_PATH", "NODE_ENV", "MANPATH", "INFOPATH",
]);
/** And the toolchains' own, each a family of names. */
const LINUX_FAMILIES =
  /^(?:LC|XDG|DOTNET|NUGET|MSBUILD|JAVA|JDK|MAVEN|M2|GRADLE|KOTLIN|SDKMAN|ANDROID|GO|GOPATH|GOROOT|CARGO|RUST|RUSTUP|PYENV|PYTHON|VIRTUAL_ENV|CONDA|PIP|UV|POETRY|PIPX|NVM|FNM|VOLTA|NPM_CONFIG|PNPM|YARN|BUN|DENO|COREPACK|RBENV|RUBY|GEM|BUNDLE|PHP|COMPOSER|ASDF|MISE|HOMEBREW|NIX|CMAKE|NINJA|LLVM|CLANG|PLAYWRIGHT|PUPPETEER|CYPRESS|TEXMF|QT|GTK)(?:_|$)|^(?:GOFLAGS|GOPROXY|GOPRIVATE|GOBIN|GOCACHE|GOMODCACHE|GOTOOLCHAIN|GONOSUMDB|GOSUMDB|GONOPROXY)$/;
/** A name that says it's a secret isn't passed on, whatever family it's of (`NPM_CONFIG__AUTH`, `CARGO_REGISTRY_TOKEN`). */
const SECRET_NAME = /TOKEN|SECRET|PASSW|PASSPHRASE|CREDENTIAL|_AUTH(?:$|_)|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY/;

/** The variable that names more variables for tasks (`ARIA_PASS_ENV=MY_FEED,ACME_*`), for the ones ARIA doesn't know. */
export const PASS_ENV = "ARIA_PASS_ENV";

/** Whether `name` is one of the names in this list, where `*` at the end stands for anything. */
const named = (list: string | undefined, name: string): boolean =>
  (list ?? "")
    .split(/[\s,;:]+/)
    .filter(Boolean)
    .some((entry) => (entry.endsWith("*") && entry.length > 1 ? name.startsWith(entry.slice(0, -1)) : entry === name));

/** Where a toolchain is, by its variable. */
const PLACE_NAME = /(?:_HOME|_ROOT|_DIR|_INSTALL|_PREFIX|^GOPATH|^GOROOT|^VIRTUAL_ENV)$/;
/** A folder by the place it really is; anything else as it is. */
const realFolder = (value: string): string => {
  if (!value.startsWith("/")) return value;
  try {
    return realpathSync.native(value);
  } catch {
    return value;
  }
};

/**
 * The environment for the runtime's process. Everywhere without GitHub's tokens and without COPILOT_* (there when ARIA is started from a
 * Copilot app or its shell), so the runtime signs in as the CLI's user. On Linux it's a list of what's known besides, since ARIA's own
 * environment there can hold what no task should see: a service's credentials, or whatever a login shell exports.
 *
 * And on Linux folders are given by the place they really are. In the default sandbox the runtime mounts each folder on PATH itself, and
 * Bubblewrap can't mount one whose name leads through a link in another mounted folder (`/usr/local/go`).
 */
export function runtimeEnv(source: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (STRIPPED_KEYS.has(upper) || upper.startsWith("COPILOT_")) continue;
    if (platform === "linux") {
      const known = (LINUX_SESSION.has(upper) || LINUX_FAMILIES.test(upper)) && !SECRET_NAME.test(upper);
      if (!known && !named(source[PASS_ENV], key)) continue;
    }
    env[key] = platform === "linux" && PLACE_NAME.test(key) ? realFolder(value) : value;
  }
  if (platform === "linux") {
    // The sandbox needs `iptables`, and Debian leaves the folder it's in off a normal user's PATH.
    const folders = [...(env.PATH ?? "/usr/local/bin:/usr/bin:/bin").split(":"), "/usr/sbin", "/sbin"];
    env.PATH = [...new Set(folders.filter(Boolean).map(realFolder))].join(":");
    // Or the runtime runs `bash -l` when it starts, and gives every command what your profile exports (`loginEnvironment`).
    env.COPILOT_DISABLE_LOGIN_SHELL_ENV = "1";
  }
  return env;
}

/** Set while ARIA asks your shell, so what you don't want then can stay out of it (`[ -n "$ARIA_READS_ENVIRONMENT" ] || tmux`). */
const READING = "ARIA_READS_ENVIRONMENT";
/** Asked twice within this time, your shell isn't started again: the desktop app needs it too, just before the engine. */
const FRESH_MS = 60_000;
let lastRead: { at: number; env: Promise<NodeJS.ProcessEnv> } | undefined;

/**
 * What your own shell adds to this environment: more folders on PATH, where a toolchain is. A program started from the desktop's menu, or as
 * a service, doesn't have that by itself. It's the shell as in a terminal, so `~/.profile` and `~/.bashrc` both count: that's where `nvm`
 * and the like put themselves, and Ubuntu's `~/.bashrc` stops at once for any other shell. Copilot's runtime would ask a shell itself and
 * pass on everything it says, so on Linux ARIA asks, and gives the runtime `runtimeEnv` of the answer. When your shell says nothing, or not
 * in time, the environment stays as it was.
 */
export function loginEnvironment(source: NodeJS.ProcessEnv = process.env, timeoutMs = 10_000): Promise<NodeJS.ProcessEnv> {
  if (source !== process.env) return readEnvironment(source, timeoutMs);
  if (!lastRead || Date.now() - lastRead.at > FRESH_MS) lastRead = { at: Date.now(), env: readEnvironment({ ...source }, timeoutMs) };
  return lastRead.env;
}

async function readEnvironment(source: NodeJS.ProcessEnv, timeoutMs: number): Promise<NodeJS.ProcessEnv> {
  const shell = source.SHELL?.startsWith("/") ? source.SHELL : "/bin/bash";
  // What it prints of its own comes before the first NUL.
  const ask = (...how: string[]) => ownSession(shell, [...how, "-c", "printf '\\0'; command env -0"], { ...source, [READING]: "1" }, timeoutMs);
  let said = await ask("-i", "-l");
  // A `~/.bashrc` that waits for you, or can't do without a terminal.
  if (!said.includes("\0")) said = await ask("-l");
  const env: NodeJS.ProcessEnv = { ...source };
  for (const pair of said.split("\0").slice(1)) {
    const at = pair.indexOf("=");
    const name = pair.slice(0, at);
    // Not what's only this shell's own.
    if (at > 0 && /^[A-Za-z_]\w*$/.test(name) && !["_", "SHLVL", "PWD", "OLDPWD", READING].includes(name)) env[name] = pair.slice(at + 1);
  }
  return env;
}

/** What a program says, in a session of its own: a shell as in a terminal would take over the one ARIA was started from. */
function ownSession(program: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(program, args, { env, detached: true, stdio: ["ignore", "pipe", "ignore"] });
    const said: Buffer[] = [];
    let size = 0;
    let code: number | null = null;
    const answer = () => {
      clearTimeout(timer);
      child.stdout.destroy();
      endGroup(child.pid);
      resolve(code === 0 ? Buffer.concat(said).toString("utf8") : "");
    };
    const timer = setTimeout(answer, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= 4 * 1024 * 1024) said.push(chunk);
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve("");
    });
    child.on("exit", (its) => {
      code = its;
      // What it left running can hold on to the answer's other end.
      endGroup(child.pid);
    });
    child.on("close", answer);
  });
}

function endGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Nothing of it is left.
  }
}
