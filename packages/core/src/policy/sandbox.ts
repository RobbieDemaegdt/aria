/**
 * The runtime sandbox for a worker (D20; spike 10, docs/spike-notes.md "Worker sandbox"). What a task may write, read
 * and reach, and the shell setup that makes git and lockfile installs work inside it.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { hostShell, type HostShell } from "../util/host.ts";
import { pathKey } from "../util/paths.ts";
import { hostPathsOf, insideDir } from "../util/places.ts";
import type { WorkerSandbox } from "../runtime/types.ts";
import { ghConfigFile } from "./aliases.ts";

const run = promisify(execFile);

/** ARIA's own folders next to the worktrees (short paths, D14). */
export interface AriaDirs {
  base: string;
  /** Package caches tasks share (never the user's own: a task could plant code in the user's builds through them). */
  cache: string;
  /** The runtime's temp folder: the sandbox grants the runtime's temp, so it isn't the user's %TEMP%. */
  tmp: string;
  /** Pasted clipboard attachments saved by ARIA (granted per-file only to the tasks or chats that attach them). */
  attachments: string;
  /** The shell init script (read-only in the sandbox), and the shell it's for. */
  sandbox: string;
  shell: HostShell;
  initScript: string;
  /**
   * gh's config folder in the sandbox (`GH_CONFIG_DIR`): empty, and read-only since it's in `sandbox`. gh reads its
   * sign-in (`hosts.yml`) from its config folder when it starts, and the user's is a credential location the sandbox
   * never opens: pointed there, gh stopped with "Access is denied" and the task asked the user to change the sandbox.
   * Here gh starts and says it isn't signed in (docs/sandbox-access-plan.md, A2). Read-only, so a task can't leave
   * aliases or a sign-in in it for the next task.
   */
  ghConfig: string;
}

export function ariaDirs(worktreeRoot: string, shell: HostShell = hostShell()): AriaDirs {
  const base = path.join(worktreeRoot, ".aria");
  const sandbox = path.join(base, "sandbox");
  return {
    base,
    cache: path.join(base, "cache"),
    tmp: path.join(base, "tmp"),
    attachments: path.join(base, "attachments"),
    sandbox,
    shell,
    initScript: path.join(sandbox, shell === "bash" ? "aria-env.sh" : "aria-env.ps1"),
    ghConfig: path.join(sandbox, "gh"),
  };
}

const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`;
const bashQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

/** The user's NuGet packages folder, used read-only as a fallback so restores don't download what's already there. */
function userNugetPackages(): string {
  return process.env.NUGET_PACKAGES || path.join(os.homedir(), ".nuget", "packages");
}

/**
 * The shell lines that point each tool's caches and per-user state at ARIA's folder (not the user's own), and keep
 * `gh` non-interactive without overriding `GH_CONFIG_DIR` (so inside the sandbox `%APPDATA%\GitHub CLI` remains ACL-blocked
 * and triggers `requestSandboxBypass`, while approved unsandboxed `gh` commands use the user's real GitHub sign-in).
 */
export function sandboxEnvLines(cache: string, shell: HostShell = hostShell()): string[] {
  const nuget = userNugetPackages();
  const set = (name: string, value: string) => (shell === "bash" ? `export ${name}=${bashQuote(value)}` : `$env:${name} = ${psQuote(value)}`);
  return [
    set("GH_PROMPT_DISABLED", "1"),
    set("GH_NO_UPDATE_NOTIFIER", "1"),
    set("GH_SPINNER_DISABLED", "1"),
    set("npm_config_cache", path.join(cache, "npm")),
    set("npm_config_store_dir", path.join(cache, "pnpm")),
    set("YARN_CACHE_FOLDER", path.join(cache, "yarn")),
    set("YARN_GLOBAL_FOLDER", path.join(cache, "yarn-berry")),
    set("NUGET_PACKAGES", path.join(cache, "nuget", "packages")),
    set("NUGET_HTTP_CACHE_PATH", path.join(cache, "nuget", "http")),
    set("NUGET_PLUGINS_CACHE_PATH", path.join(cache, "nuget", "plugins")),
    ...(existsSync(nuget) ? [set("NUGET_FALLBACK_PACKAGES", nuget)] : []),
    set("RestoreIgnoreFailedSources", "true"),
    // The .NET CLI keeps its first-run and tool state under this instead of the user's profile.
    set("DOTNET_CLI_HOME", path.join(cache, "dotnet")),
    set("DOTNET_NOLOGO", "true"),
    set("DOTNET_CLI_TELEMETRY_OPTOUT", "true"),
    set("DOTNET_SKIP_FIRST_TIME_EXPERIENCE", "true"),
    set("DOTNET_ADD_GLOBAL_TOOLS_TO_PATH", "false"),
    set("DOTNET_GENERATE_ASPNET_CERTIFICATE", "false"),
    set("PIP_CACHE_DIR", path.join(cache, "pip")),
    set("CARGO_HOME", path.join(cache, "cargo")),
    set("GOMODCACHE", path.join(cache, "go", "mod")),
    set("GOCACHE", path.join(cache, "go", "build")),
  ];
}

/**
 * The shell lines that make the sandbox's Windows PowerShell 5.1 read text as UTF-8. Left alone, it reads a file
 * without a byte-order mark as Windows-1252 and decodes git's and node's output with the console's OEM code page, so a
 * script that reads a file and writes it back turns `→` into `â†’` (R1). Write cmdlets keep their defaults: in 5.1
 * their `UTF8` adds a byte-order mark. `$global:` because the runtime may run this script in a scope of its own;
 * the console encoding can't be set without a console, which the next command then does without.
 */
export function sandboxEncodingLines(): string[] {
  return [
    "$global:PSDefaultParameterValues['Get-Content:Encoding'] = 'UTF8'",
    "try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }",
    "$global:OutputEncoding = New-Object System.Text.UTF8Encoding $false",
  ];
}

/**
 * Writes the folders and the init script every sandboxed shell command runs first: the tools use ARIA's caches, a
 * private feed outside the allowed hosts gives a warning instead of failing every restore (MSBuild reads environment
 * variables as properties), and Windows PowerShell reads files and command output as UTF-8, which bash does anyway.
 */
export function prepareAriaDirs(dirs: AriaDirs): void {
  // Yours only, on a system other people may use too. (Windows goes by the folder's own rights.)
  for (const dir of [dirs.base, dirs.cache, dirs.tmp, dirs.attachments, dirs.sandbox, dirs.ghConfig]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const bash = dirs.shell === "bash";
  const lines = ["# Written by ARIA for sandboxed tasks (D20). Changes are overwritten.", ...sandboxEnvLines(dirs.cache, dirs.shell), ...(bash ? [] : sandboxEncodingLines()), ""];
  const text = lines.join(bash ? "\n" : "\r\n");
  if (!existsSync(dirs.initScript) || readFileSync(dirs.initScript, "utf8") !== text) writeFileSync(dirs.initScript, text);
}

/** A read grant this wide would show a task far more than toolchains: a drive root, the user's profile or above it. */
export function tooBroad(dir: string): boolean {
  const p = hostPathsOf(dir);
  const resolved = p.resolve(dir);
  if (p.parse(resolved).root === resolved) return true;
  // A Windows path on Linux: nothing of this machine.
  if (p !== path) return false;
  const toHome = path.relative(resolved, path.resolve(os.homedir()));
  return toHome === "" || (!toHome.startsWith("..") && !path.isAbsolute(toHome));
}

/**
 * Normalizes and validates local paths (files or directories) configured or provided for sandbox read access.
 * Rejects non-absolute paths, paths that don't exist, and paths that are too broad (e.g. drive roots or home directory).
 */
export function sanitizeAllowedPaths(
  paths: readonly string[] = [],
  exists: (p: string) => boolean = existsSync,
): string[] {
  const out = new Map<string, string>();
  for (const raw of paths) {
    const trimmed = raw?.trim().replace(/^"(.*)"$/, "$1");
    if (!trimmed || !hostPathsOf(trimmed).isAbsolute(trimmed) || tooBroad(trimmed) || !exists(trimmed)) continue;
    out.set(pathKey(trimmed), hostPathsOf(trimmed).resolve(trimmed));
  }
  return [...out.values()];
}

/**
 * Scans a brief or message for candidate absolute file or directory paths.
 * Matches quoted Windows/POSIX paths, or unquoted Windows drive paths.
 */
export function extractBriefPaths(text: string): string[] {
  const candidates: string[] = [];
  const quoted = /["`']([a-zA-Z]:[\\/][^"'`\r\n<>|*?]+|\/(?:Users|home|tmp|var|opt|etc)[\\/][^"'`\r\n<>|*?]+)["`']/g;
  for (const match of text.matchAll(quoted)) {
    if (match[1]) candidates.push(match[1].trim());
  }
  const win = /\b([a-zA-Z]:[\\/][^\s"'`\r\n<>|*?]+)/g;
  for (const match of text.matchAll(win)) {
    if (match[1]) {
      const clean = match[1].replace(/[.,;:!?)]+$/, "").trim();
      candidates.push(clean);
    }
  }
  const posix = /(?:^|[\s(])(\/(?:Users|home|tmp|var|opt|etc)[\\/][^\s"'`\r\n<>|*?]+)/g;
  for (const match of text.matchAll(posix)) {
    if (match[1]) {
      const clean = match[1].replace(/[.,;:!?)]+$/, "").trim();
      candidates.push(clean);
    }
  }
  return [...new Set(candidates)];
}

/** Where credentials live, from the user's profile. */
const CREDENTIAL_LOCATIONS = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".copilot",
  ".git-credentials",
  ".netrc",
  "_netrc",
  ".npmrc",
  ".pypirc",
  ".config/gh",
  ".config/git",
  ".config/google-chrome",
  ".mozilla",
  "AppData/Roaming/GitHub CLI",
  "AppData/Roaming/NuGet",
  "AppData/Roaming/Microsoft/Credentials",
  "AppData/Roaming/Microsoft/Protect",
  "AppData/Roaming/Mozilla/Firefox",
  "AppData/Local/Microsoft/Credentials",
  "AppData/Local/Google/Chrome/User Data",
  "AppData/Local/Microsoft/Edge/User Data",
  "Library/Keychains",
  "Library/Application Support/Google/Chrome",
];

/** More of them on Linux: keyrings, password stores, other browsers and cloud tools, and what you typed in a shell. */
const LINUX_CREDENTIAL_LOCATIONS = [
  ".local/share/keyrings",
  ".local/share/kwalletd",
  ".password-store",
  ".local/share/pass",
  ".pki",
  ".terraform.d",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  ".m2/settings.xml",
  ".gradle/gradle.properties",
  ".config/gcloud",
  ".config/op",
  ".config/doctl",
  ".config/rclone",
  ".config/containers",
  ".config/chromium",
  ".config/BraveSoftware",
  ".config/microsoft-edge",
  ".config/vivaldi",
  ".config/opera",
  ".config/1Password",
  ".config/Bitwarden",
  ".config/keepassxc",
  ".thunderbird",
  ".var/app",
  "snap",
  ".bash_history",
  ".zsh_history",
  ".python_history",
  ".node_repl_history",
  ".psql_history",
  ".local/share/fish",
  ".local/state",
];
/** Sockets there that do what they're told, for whoever reaches them: Docker's starts a container as root with your files in it. */
const LINUX_SOCKETS = ["/run/user", "/run/docker.sock", "/var/run/docker.sock", "/run/podman", "/run/containerd", "/run/dbus"];

/**
 * The doors of this machine's name service. Copilot's runtime gives a sandbox on Linux the folder `/etc/resolv.conf` leads to, and with
 * `systemd-resolved`, as on Ubuntu, its sockets are in there too. Through those a task without any network could have the machine look up
 * a name, and a name can carry something out.
 */
export function nameServiceDoors(file = "/etc/resolv.conf"): string[] {
  try {
    const dir = path.dirname(realpathSync.native(file));
    return dir === path.dirname(file)
      ? []
      : readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isSocket())
          .map((entry) => path.join(dir, entry.name));
  } catch {
    // No such file: nothing to look names up with.
    return [];
  }
}

const credentialPlaces = (home: string): string[] =>
  [...CREDENTIAL_LOCATIONS, ...(process.platform === "linux" ? LINUX_CREDENTIAL_LOCATIONS : [])].map((place) => path.join(home, place));

/** Whether a read grant here would reach the user's credentials or `protectedDirs`: inside one, or a folder above one. */
export function reachesSecrets(target: string, protectedDirs: readonly string[] = [], home: string = os.homedir()): boolean {
  // Your home and ARIA's folder can be given by a link or a short (8.3) name as well, so their places count under both names.
  const both = (dir: string) => [...new Set([dir, realPath(dir)])];
  const places = [
    ...both(home).flatMap(credentialPlaces),
    ...(process.platform === "linux" ? LINUX_SOCKETS : []),
    ...both(path.dirname(ghConfigFile())),
    ...protectedDirs.flatMap(both),
  ];
  const seen = [path.resolve(target)];
  try {
    // Through a link or a short (8.3) name it's still the same place.
    seen.push(realpathSync.native(target));
  } catch {
    // Not there: its name is all there is to check.
  }
  return seen.some((p) => places.some((place) => insideDir(p, place) || insideDir(place, p)));
}

/**
 * The real existing paths a task may read because they were granted. Resolving the target binds a grant to the checked
 * resource; replacing a symlink changes the identity on the next request.
 */
export function grantablePaths(paths: readonly string[], protectedDirs: readonly string[] = []): string[] {
  return sanitizeAllowedPaths(paths)
    .filter((p) => !reachesSecrets(p, protectedDirs))
    .flatMap((p) => {
      try {
        return [realpathSync.native(p)];
      } catch {
        return [];
      }
    });
}

/** Where a path really is: through a link or a short (8.3) name, the place it leads to; as written when it isn't there. */
export function realPath(target: string): string {
  try {
    return realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
}

/**
 * Whether these words name this path, or a folder it's in. Slashes and letter case don't count; a longer name isn't it.
 * A link or a short (8.3) name in the words names the place it leads to, as `grantablePaths` grants the real path.
 */
export function namesPath(words: string, target: string): boolean {
  const spelled = (text: string) => text.replaceAll("\\", "/").toLowerCase();
  const escaped = spelled(path.resolve(target)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(?<![\\w./-])${escaped}(?![\\w/-]|\\.\\w)`).test(spelled(words))) return true;
  const real = realPath(target);
  return sanitizeAllowedPaths(extractBriefPaths(words)).some((dir) => insideDir(target, dir) || insideDir(real, realPath(dir)));
}

const TOOLCHAIN_VARIABLES = ["DOTNET_ROOT", "JAVA_HOME", "GOROOT", "VIRTUAL_ENV", "CONDA_PREFIX", "NVM_HOME", "NVM_SYMLINK", "PNPM_HOME", "VOLTA_HOME", "PYTHONHOME", "RUSTUP_HOME"];
/**
 * On Linux, the folders in your home that hold a tool and nothing else: a program in their bin needs the rest of them. Any other bin there
 * is granted by itself. `~/.local/bin` is on most people's PATH, and `~/.local` has your keyring and every program's data.
 */
const HOME_TOOLCHAINS = [
  /^\.nvm\/versions\/node\/[^/]+$/,
  /^\.(?:pyenv|rbenv|asdf|volta|bun|deno|dotnet|juliaup|ghcup|sdkman|linuxbrew|nix-profile)(?:\/|$)/,
  /^\.local\/share\/(?:fnm|mise|pnpm|uv|pipx|rtx)\//,
  /^(?:ana|mini)conda3?$/,
  /^(?:mini|mamba)forge(?:-?pypy3?|3)?$/,
];

/**
 * The toolchains a task's commands run, read-only: the folders on PATH (with the install folder above a bin, cmd or
 * Scripts folder, where a tool keeps the rest of itself) and in the usual toolchain variables. The runtime's own
 * dev-tool grants would give these too, but also make some of the user's caches writable (Cargo's among them), where a
 * task could plant code for the user's next build.
 */
export function toolchainPaths(env: NodeJS.ProcessEnv = process.env, protectedDirs: readonly string[] = [], home: string = os.homedir()): string[] {
  const linux = process.platform === "linux";
  const found = new Map<string, string>();
  const add = (value: string | undefined) => {
    const dir = value?.trim().replace(/^"(.*)"$/, "$1");
    if (!dir || !path.isAbsolute(dir) || tooBroad(dir) || !existsSync(dir)) return;
    if (linux && reachesSecrets(dir, protectedDirs, home)) return;
    const resolved = path.resolve(dir);
    found.set(process.platform === "win32" ? resolved.toLowerCase() : resolved, resolved);
  };
  for (const entry of (env.PATH ?? env.Path ?? "").split(path.delimiter)) {
    add(entry);
    const trimmed = entry.trim().replace(/^"(.*)"$/, "$1").replace(/[\\/]+$/, "");
    if (!/[\\/](bin|cmd|scripts)$/i.test(trimmed)) continue;
    const above = path.dirname(trimmed);
    if (!linux || !insideDir(above, home) || HOME_TOOLCHAINS.some((known) => known.test(path.relative(home, above)))) add(above);
  }
  for (const name of TOOLCHAIN_VARIABLES) add(env[name]);
  add(path.join(home, ".rustup"));
  // Nix: every program is a link into its store.
  if (linux && [...found.values()].some((dir) => insideDir(realPath(dir), "/nix"))) add("/nix/store");
  return [...found.values()];
}

/**
 * The user's package caches and tool settings a task may read but never change (a restore's fallback, feeds). Not gh's
 * config: the sandbox's gh reads ARIA's empty one (`AriaDirs.ghConfig`).
 */
function userToolSettings(): string[] {
  const appData = process.env.APPDATA;
  return [
    userNugetPackages(),
    ...(appData ? [path.join(appData, "NuGet")] : []),
    path.join(os.homedir(), ".npmrc"),
  ].filter((p) => existsSync(p));
}

/** Who you are to git, and its settings. On Linux they can be in `~/.config/git` too, next to `credentials`, which isn't one of these. */
function gitSettings(home: string = os.homedir()): string[] {
  const xdg = path.join(process.env.XDG_CONFIG_HOME?.trim() || path.join(home, ".config"), "git");
  return [path.join(home, ".gitconfig"), ...(process.platform === "win32" ? [] : ["config", "ignore", "attributes"].map((name) => path.join(xdg, name)))].filter((p) => existsSync(p));
}

/**
 * The names a grant needs on Linux. Bubblewrap mounts a folder at the name it's given, and programs also use the place it really is, so a
 * folder that's reached through a link is granted by both. Not when the link itself is in another granted folder: it's there already, and
 * Bubblewrap stops at it (`/usr/local/go`, a link to `go1.27.5`, with `/usr/local` granted as well).
 */
export function mountNames(paths: readonly string[], all: readonly string[] = paths): string[] {
  const names = paths.flatMap((name) => {
    const real = realPath(name);
    if (real === path.resolve(name)) return [name];
    const linkIsIn = (other: string) => other !== name && insideDir(name, other) && path.join(realPath(other), path.relative(other, name)) !== real;
    return all.some(linkIsIn) ? [real] : [name, real];
  });
  return [...new Set(names)];
}

/**
 * Copilot CLI plugin, marketplace, skill, and agent directories on disk, plus any explicitly configured plugin/skill/agent
 * directories. Skills and plugin agents read their supporting reference files (`SKILL.md`, templates, docs) from these
 * folders during a turn, while `.copilot/config.json` and `.copilot/mcp-config.json` remain outside the read grant.
 */
export function copilotExtensionReadonlyPaths(
  extraDirs: readonly string[] = [],
  homedir: string = os.homedir(),
  exists: (p: string) => boolean = existsSync,
): string[] {
  const copilotHome = process.env.COPILOT_HOME?.trim() ? path.resolve(process.env.COPILOT_HOME.trim()) : path.join(homedir, ".copilot");
  const candidates = [
    path.join(copilotHome, "installed-plugins"),
    path.join(copilotHome, "marketplaces"),
    path.join(copilotHome, "local-plugins"),
    path.join(copilotHome, "plugins"),
    path.join(copilotHome, "skills"),
    path.join(copilotHome, "agents"),
    ...extraDirs,
  ];
  const out = new Map<string, string>();
  for (const raw of candidates) {
    const dir = raw?.trim().replace(/^"(.*)"$/, "$1");
    if (!dir || !path.isAbsolute(dir) || tooBroad(dir) || !exists(dir)) continue;
    const resolved = path.resolve(dir);
    out.set(process.platform === "win32" ? resolved.toLowerCase() : resolved, resolved);
  }
  return [...out.values()];
}

/** The repository's shared .git folder (`git rev-parse --git-common-dir`). */
export async function gitCommonDir(repoPath: string): Promise<string> {
  const { stdout } = await run("git", ["-C", repoPath, "rev-parse", "--path-format=absolute", "--git-common-dir"], { windowsHide: true });
  return path.resolve(stdout.trim());
}

/**
 * Where a worktree's `.git` link is, the same however its folder is spelled (a short 8.3 name, as TEMP is on GitHub's
 * runners, or a link): git writes the long name. Only the folder is resolved, never the link itself, which a task could
 * point at another worktree's.
 */
const linkKey = (link: string) => {
  const resolved = path.resolve(link);
  let folder = path.dirname(resolved);
  try {
    folder = realpathSync.native(folder);
  } catch {
    // Not there: its name is all there is to compare.
  }
  const key = path.join(folder, path.basename(resolved));
  return process.platform === "win32" ? key.toLowerCase() : key;
};

/**
 * The worktree's own folder in the shared .git (`.git/worktrees/<name>`), found from the repository's side (each one's
 * `gitdir` file names the worktree's `.git` link), not from the link inside the worktree, which the task could have
 * changed while it wasn't sandboxed.
 */
export function worktreeAdminDir(commonDir: string, worktree: string): string | undefined {
  const root = path.join(commonDir, "worktrees");
  if (!existsSync(root)) return undefined;
  const wanted = linkKey(path.join(worktree, ".git"));
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const gitdir = path.join(root, entry.name, "gitdir");
    try {
      const target = readFileSync(gitdir, "utf8").trim();
      // A relative one (worktree.useRelativePaths) is from the worktree's folder here.
      if (linkKey(path.resolve(root, entry.name, target)) === wanted) return path.join(root, entry.name);
    } catch {
      // Not a worktree folder.
    }
  }
  return undefined;
}

/** The runtime's own git (the sandboxed shell uses it; it stops when it can't read its etc/gitconfig). */
function bundledGitDirs(): string[] {
  const local = process.env.LOCALAPPDATA;
  if (!local || !existsSync(local)) return [];
  try {
    return readdirSync(local, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith("github-copilot-git-"))
      .map((d) => path.join(local, d.name));
  } catch {
    return [];
  }
}

/** How the sandbox's shell starts. Bash starts the runtime's own way, which reads none of your files (`--norc --noprofile`). */
const shellStart = ({ shell, initScript }: AriaDirs): Pick<WorkerSandbox, "shell" | "initScript" | "processFlags"> => ({
  shell,
  initScript,
  processFlags: shell === "bash" ? [] : ["-NoProfile", "-NoLogo", "-ExecutionPolicy", "RemoteSigned"],
});

/** What the runtime gets for one task's session (types.ts `WorkerSandbox`). */
export type SandboxSpec = WorkerSandbox;

/** The loopback names the sandbox blocks unless the project allows local connections. */
const LOOPBACK = ["localhost", "127.0.0.1", "::1"] as const;

/**
 * The sandbox for a task's session. Read-write: its worktree, ARIA's caches, and only the parts of the repository's
 * .git a commit needs (objects, its own worktree folder, the aria/ branches and their reflogs). Read-only: the rest
 * of .git (hooks and config would run code on the PC the next time anyone uses git there; commondir, gitdir and the
 * worktree's .git link would point git at another folder), its own worktree config (core.fsmonitor there would run
 * when ARIA's git looks at the worktree), the user's git identity, the toolchains, the user's tool settings and the
 * runtime's own programs its built-in tools run in the sandbox (`runtimeTools`). No automatic dev-tool grants.
 * Network: the allowed hosts only; loopback blocked (Windows filtering needs local-network access, which lets the
 * sandbox's proxy reach this PC's loopback services; docs/spike-notes.md, "Sandbox access (17)"), unless the project
 * allows local connections (`localConnections`, C1 in docs/sandbox-access-plan.md).
 */
export async function sandboxSpec(options: {
  repoPath: string;
  worktree: string;
  dirs: AriaDirs;
  allowedHosts: string[];
  sessionDir?: string;
  extraReadonly?: readonly string[];
  allowedPaths?: readonly string[];
  /**
   * The runtime's own programs its built-in tools run inside the sandbox (`AgentRuntime.sandboxToolPaths`): `grep`
   * and `glob` run its ripgrep, and find nothing when they can't (C3 in docs/sandbox-access-plan.md).
   */
  runtimeTools?: readonly string[];
  nonGit?: boolean;
  /**
   * Workspace sandbox mode (default): filesystem remains confined to the worktree and safe local `.git` refs/logs, while
   * outbound + loopback network (`unfilteredNetwork`) and dev-tool caches (`allowDevToolAccess`) are open directly so
   * `dotnet test` and local dev servers run inside the sandbox without turning it off.
   */
  workspace?: boolean;
  /** ARIA's own folders, which no grant opens. */
  protectedDirs?: readonly string[];
  /** What the task's commands get as their environment: its PATH says where the toolchains are. Unset: ARIA's own. */
  env?: NodeJS.ProcessEnv | undefined;
}): Promise<SandboxSpec> {
  const spec = await sandboxGrants(options);
  if (process.platform === "win32") return spec;
  const all = [...spec.readwrite, ...spec.readonly];
  // With the internet open a task may look up names, and on Fedora this is how. Without it, or with a list of hosts, nothing gets out this way.
  const denied = options.workspace === true ? [] : nameServiceDoors();
  return { ...spec, readwrite: mountNames(spec.readwrite, all), readonly: mountNames(spec.readonly, all), ...(denied.length > 0 ? { denied } : {}) };
}

async function sandboxGrants(options: Parameters<typeof sandboxSpec>[0]): Promise<SandboxSpec> {
  const { worktree, dirs, sessionDir, extraReadonly, allowedPaths } = options;
  const workspace = options.workspace === true;
  const blockedHosts = workspace ? [] : [...LOOPBACK];
  const workspaceFlags = workspace ? { unfilteredNetwork: true, allowDevToolAccess: true } : {};
  const runtimeTools = sanitizeAllowedPaths(options.runtimeTools ?? []);
  if (options.nonGit) {
    return {
      readwrite: [
        worktree,
        dirs.cache,
        ...(sessionDir ? [sessionDir] : []),
      ],
      readonly: [
        ...gitSettings(),
        ...bundledGitDirs(),
        dirs.sandbox,
        ...toolchainPaths(options.env, options.protectedDirs),
        ...userToolSettings(),
        ...copilotExtensionReadonlyPaths(extraReadonly),
        ...runtimeTools,
        ...sanitizeAllowedPaths(allowedPaths ?? []),
      ],
      allowedHosts: options.allowedHosts,
      blockedHosts,
      ...workspaceFlags,
      ...shellStart(dirs),
    };
  }
  const common = await gitCommonDir(options.repoPath);
  const admin = worktreeAdminDir(common, worktree);
  if (!admin) throw new Error(`couldn't find the worktree's folder in ${common}, so the task can't be sandboxed`);
  const branches = workspace ? path.join(common, "refs", "heads") : path.join(common, "refs", "heads", "aria");
  const reflogs = workspace ? path.join(common, "logs") : path.join(common, "logs", "refs", "heads", "aria");
  const tags = workspace ? path.join(common, "refs", "tags") : undefined;
  for (const dir of [branches, reflogs, path.join(common, "refs", "heads", "aria"), path.join(common, "logs", "refs", "heads", "aria"), ...(tags ? [tags] : [])]) {
    mkdirSync(dir, { recursive: true });
  }
  // Read with extensions.worktreeConfig; made (empty) when missing, so the read-only rule has a file to hold.
  const worktreeConfig = path.join(admin, "config.worktree");
  if (!existsSync(worktreeConfig)) writeFileSync(worktreeConfig, "");
  return {
    readwrite: [
      worktree,
      path.join(common, "objects"),
      admin,
      branches,
      ...(tags ? [tags] : []),
      reflogs,
      dirs.cache,
      ...(sessionDir ? [sessionDir] : []),
    ],
    readonly: [
      common,
      path.join(admin, "commondir"),
      path.join(admin, "gitdir"),
      worktreeConfig,
      path.join(worktree, ".git"),
      ...gitSettings(),
      ...bundledGitDirs(),
      dirs.sandbox,
      ...toolchainPaths(options.env, options.protectedDirs),
      ...userToolSettings(),
      ...copilotExtensionReadonlyPaths(extraReadonly),
      ...runtimeTools,
      ...sanitizeAllowedPaths(allowedPaths ?? []),
    ],
    allowedHosts: options.allowedHosts,
    blockedHosts,
    ...workspaceFlags,
    ...shellStart(dirs),
  };
}
