/**
 * Tries the sandbox on Linux (docs/linux-plan.md, "The sandbox"). The runtime says whether the programs for it are installed. Whether the
 * system lets them work here (user namespaces, `/dev/net/tun`), and whether the folders ARIA grants can be mounted, shows only when a
 * command runs. So ARIA runs one at each start, and looks at what it could do and what it couldn't. Only then the sandbox counts as there.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SandboxedCommand, SandboxedResult } from "../runtime/types.ts";
import { sandboxSpec, type AriaDirs } from "./sandbox.ts";

export interface SandboxSupport {
  supported: boolean;
  /** Why not, for you. */
  reason?: string;
  /** What to do about it, when ARIA knows. */
  fix?: string;
  /** What the system said, for the log. */
  detail?: string;
}

const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

/** The file of the runtime's own program: the one that starts its commands. Undefined when it can't be told. */
export async function runtimeProgram(run: (request: SandboxedCommand) => Promise<SandboxedResult>, workingDirectory: string): Promise<string | undefined> {
  try {
    const { output } = await run({ workingDirectory, command: "readlink /proc/$PPID/exe", timeoutMs: 5000 });
    return output.split("\n").find((line) => line.startsWith("/"))?.trim();
  } catch {
    return undefined;
  }
}

/** The commands that install programs, by what this system has. Undefined when ARIA doesn't know it. */
function installCommand(exists: (file: string) => boolean = existsSync): string | undefined {
  const packages = "bubblewrap slirp4netns iptables util-linux";
  if (exists("/usr/bin/apt")) return `sudo apt install ${packages}`;
  if (exists("/usr/bin/dnf")) return `sudo dnf install ${packages}`;
  if (exists("/usr/bin/pacman")) return `sudo pacman -S ${packages}`;
  if (exists("/usr/bin/zypper")) return `sudo zypper install ${packages}`;
  if (exists("/sbin/apk")) return `sudo apk add ${packages}`;
  return undefined;
}

/**
 * The line that lets Copilot's runtime make sandboxes on Ubuntu, whose AppArmor doesn't let programs do that unless it knows them (as it
 * knows Flatpak). It's for this one program, and holds for what it starts: the runtime has `unshare` set up a sandbox's network, and
 * Ubuntu's own profiles for `unshare` and Bubblewrap don't allow that. A folder named by a version stands for every version, so an update
 * doesn't undo it. The CI job for the sandbox runs this line on a real Ubuntu.
 */
export function allowOnUbuntu(program: string): string {
  const file = program
    .split("/")
    .map((part) => (/^v?\d+\.\d+\.\d+(?:[-+.][\w.-]+)?$/.test(part) ? "*" : part.replace(/[\\*?[\]{}^",]/g, "\\$&")))
    .join("/");
  const profile = ["abi <abi/4.0>,", "include <tunables/global>", `profile aria-copilot-runtime "${file}" flags=(unconfined) { userns, }`];
  return `printf '%s\\n' ${profile.map(quote).join(" ")} | sudo tee /etc/apparmor.d/aria-copilot-runtime && sudo systemctl reload apparmor`;
}

/** What a sandbox that doesn't work here means, from what the runtime or Bubblewrap said. */
export function explainSandbox(said: string, { exists, program }: { exists?: (file: string) => boolean; program?: string | undefined } = {}): SandboxSupport {
  const detail = said.replace(/\s+/g, " ").trim().slice(0, 600);
  const no = (reason: string, fix?: string): SandboxSupport => ({ supported: false, reason, ...(fix ? { fix } : {}), ...(detail ? { detail } : {}) });
  const install = installCommand(exists);
  const again = "then choose Reconnect or start ARIA again";
  // "sandbox networking requires 'slirp4netns' on PATH: No such file or directory". It says so for one of them at a time.
  const missing = /requires (?:[\w-]+ )?'([\w.-]+)' on PATH/i.exec(said)?.[1] ?? (/(?:bwrap|bubblewrap)[^.]*(?:not found|not installed|isn't installed|could not be found)|install bubblewrap/i.test(said) ? "bwrap" : undefined);
  if (missing) {
    const name = missing === "bwrap" ? "Bubblewrap, which makes the sandbox," : `\`${missing}\`, which the sandbox needs for its network,`;
    return no(`${name} isn't installed`, install ? `Run \`${install}\`, ${again}.` : `Install ${missing === "bwrap" ? "Bubblewrap, slirp4netns and iptables" : missing}, ${again}.`);
  }
  if (/\/dev\/net\/tun/.test(said)) {
    return no("The sandbox has no network: `/dev/net/tun` is closed to you, which is usual in a container", `Open it to the user ARIA runs as, ${again}.`);
  }
  if (/uid map|gid map|user namespace|new namespace|unshare|setns|max_user_namespaces|RTM_NEWADDR|apparmor|userns/i.test(said)) {
    return no(
      "This system doesn't let programs make sandboxes for normal users",
      program ? `On Ubuntu that's AppArmor. This allows it for Copilot's runtime, and for no other program: \`${allowOnUbuntu(program)}\`, ${again}.` : "On Ubuntu that's AppArmor, which can allow it for a single program.",
    );
  }
  return no(detail ? `A command in the sandbox didn't run: ${detail.slice(0, 200)}` : "A command in the sandbox didn't run");
}

/**
 * Why no sandbox can be made here, asked of Bubblewrap itself: the runtime only says that its network didn't start when Bubblewrap ended
 * before that. Undefined when Bubblewrap works and the network's device is open, so something else is wrong.
 */
export async function diagnoseSandbox(env: NodeJS.ProcessEnv = process.env, program?: string): Promise<SandboxSupport | undefined> {
  const said = await new Promise<string | undefined>((resolve) => {
    execFile("bwrap", ["--unshare-user", "--unshare-pid", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "true"], { env, timeout: 10_000 }, (error, _stdout, stderr) =>
      resolve(error ? (("code" in error && error.code === "ENOENT") ? "requires 'bwrap' on PATH" : stderr || error.message) : undefined),
    );
  });
  if (said !== undefined) return explainSandbox(said, { program });
  try {
    accessSync("/dev/net/tun", constants.R_OK | constants.W_OK);
  } catch {
    return explainSandbox("/dev/net/tun can't be opened");
  }
  return undefined;
}

/** Runs one command in the sandbox a task gets, next to a file it mustn't read and a folder it mustn't write. */
export async function trySandbox(
  dirs: AriaDirs,
  run: (request: SandboxedCommand) => Promise<SandboxedResult>,
  options: { runtimeTools?: readonly string[]; protectedDirs?: readonly string[]; env?: NodeJS.ProcessEnv | undefined } = {},
): Promise<SandboxSupport> {
  const trial = path.join(dirs.base, "trial");
  const inside = path.join(trial, "inside");
  const outside = path.join(trial, "outside");
  const secret = randomUUID();
  const mark = randomUUID();
  try {
    rmSync(trial, { recursive: true, force: true });
    for (const dir of [inside, outside]) mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(outside, "secret"), secret);
    const sandbox = await sandboxSpec({ repoPath: inside, worktree: inside, dirs, allowedHosts: [], nonGit: true, workspace: true, ...options });
    const result = await run({
      sandbox,
      workingDirectory: inside,
      command: `cat ${quote(path.join(outside, "secret"))}; echo x > ${quote(path.join(outside, "written"))}; echo ${mark} > ran && echo ${mark}`,
    });
    // It got out: worse than no sandbox, since ARIA would ask about less.
    if (result.output.includes(secret) || existsSync(path.join(outside, "written"))) {
      return { supported: false, reason: "The sandbox here doesn't keep a command in its folder, so ARIA doesn't use it", detail: result.output.replaceAll(secret, "[the file]").slice(0, 600) };
    }
    const ran = path.join(inside, "ran");
    if (result.output.includes(mark) && existsSync(ran) && readFileSync(ran, "utf8").trim() === mark) return { supported: true };
    const program = await runtimeProgram(run, inside);
    const why = (await diagnoseSandbox(options.env, program)) ?? explainSandbox(result.output, { program });
    return { ...why, detail: result.output.replace(/\s+/g, " ").trim().slice(0, 600) || why.detail || "" };
  } catch (error) {
    return explainSandbox(error instanceof Error ? error.message : String(error));
  } finally {
    rmSync(trial, { recursive: true, force: true });
  }
}
