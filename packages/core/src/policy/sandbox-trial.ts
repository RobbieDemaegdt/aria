/**
 * Tries the sandbox on Linux (docs/linux-plan.md, "The sandbox"). The runtime says whether the programs for it are installed. Whether the
 * system lets them work here (user namespaces, `/dev/net/tun`), and whether the folders ARIA grants can be mounted, shows only when a
 * command runs. So ARIA runs one at each start, and looks at what it could do and what it couldn't. Only then the sandbox counts as there.
 */
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { installCommand } from "../util/install.ts";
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

const SANDBOX_PACKAGES = "bubblewrap slirp4netns iptables iproute2 util-linux";
/** Where `iptables` alone can be the older kind, which the sandbox's network can't use. */
const NEWER_IPTABLES = { "/usr/bin/dnf": "bubblewrap slirp4netns iptables-nft iproute util-linux", "/usr/bin/zypper": "bubblewrap slirp4netns iptables-backend-nft iproute2 util-linux" };

const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

/** The file of the runtime's own program: the one that starts its commands. Undefined when it can't be told. */
async function runtimeProgram(run: Run, workingDirectory: string): Promise<string | undefined> {
  try {
    const { output } = await run({ workingDirectory, command: "readlink /proc/$PPID/exe", timeoutMs: 5000 });
    return output.split("\n").find((line) => line.startsWith("/"))?.trim();
  } catch {
    return undefined;
  }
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

/** The program the runtime says it can't find: "sandbox networking requires 'slirp4netns' on PATH: No such file". It names one at a time. */
const missingProgram = (said: string): string | undefined =>
  /requires (?:[\w-]+ )?'([\w.-]+)'(?: on PATH|, which was not found on PATH)/i.exec(said)?.[1] ??
  /(?:^|[\s:'"`])(slirp4netns|iptables|ip|unshare)(?:['"`]?\s*:\s*(?:command\s+)?not found|\b[^\n]*(?:command\s+not\s+found|not\s+found|exit(?:ed)?(?: with)? (?:status|code):?\s*127))/i.exec(said)?.[1] ??
  (/(?:bwrap|bubblewrap)[^.]*(?:not found|not installed|isn't installed|could not be found)|install bubblewrap/i.test(said) ? "bwrap" : undefined);

/** What a sandbox that doesn't work here means, from what the runtime or Bubblewrap said. */
export function explainSandbox(said: string, { exists, program }: { exists?: (file: string) => boolean; program?: string | undefined } = {}): SandboxSupport {
  const detail = said.replace(/\s+/g, " ").trim().slice(0, 600);
  const no = (reason: string, fix?: string): SandboxSupport => ({ supported: false, reason, ...(fix ? { fix } : {}), ...(detail ? { detail } : {}) });
  const install = installCommand(SANDBOX_PACKAGES, exists, NEWER_IPTABLES);
  const again = "then choose Reconnect or start ARIA again";
  const missing = missingProgram(said);
  if (missing) {
    const name = missing === "bwrap" ? "Bubblewrap, which makes the sandbox," : `\`${missing}\`, which the sandbox needs for its network,`;
    return no(`${name} isn't installed`, install ? `Run \`${install}\`, ${again}.` : `Install ${missing === "bwrap" ? "Bubblewrap, slirp4netns, iptables and iproute2" : missing}, ${again}.`);
  }
  if (/\/dev\/net\/tun/.test(said)) {
    return no("The sandbox has no network: `/dev/net/tun` is closed to you, which is usual in a container", `Open it to the user ARIA runs as, ${again}.`);
  }
  // Before the namespaces, which it speaks of too: "'iptables' resolves to the legacy backend … Select the nf_tables backend".
  if (/iptables[\s\S]*legacy|nf_tables backend/i.test(said)) {
    return no(
      "The sandbox's network needs the newer kind of `iptables` (nf_tables), and this system uses the older one",
      `Run \`${install ? `${install} && ` : ""}sudo update-alternatives --set iptables "$(command -v iptables-nft)"\`, ${again}.`,
    );
  }
  if (/uid map|gid map|user namespace|new namespace|unshare|setns|max_user_namespaces|RTM_NEWADDR|apparmor|userns/i.test(said)) {
    const why = "This system doesn't let programs make sandboxes for normal users";
    // An AppImage's programs are in another folder each time it starts, so a line for this one wouldn't hold.
    if (program && /\/\.mount_[^/]+\//.test(program)) return no(why, "Install ARIA's .deb instead of the AppImage: it brings the line that allows it.");
    return no(
      why,
      program ? `On Ubuntu that's AppArmor. This allows it for Copilot's runtime, and for no other program: \`${allowOnUbuntu(program)}\`, ${again}.` : "On Ubuntu that's AppArmor, which can allow it for a single program.",
    );
  }
  return no(detail ? `A command in the sandbox didn't run: ${detail.slice(0, 200)}` : "A command in the sandbox didn't run");
}

type Run = (request: SandboxedCommand) => Promise<SandboxedResult>;

/**
 * Why no sandbox can be made here. A missing program the runtime names itself. For anything else it only says that its network didn't
 * start, so ARIA has Bubblewrap make the smallest sandbox there is and listens to that. The runtime starts it, not ARIA: on Ubuntu the one
 * may be allowed to and the other not. `said`: what the runtime said; `folder`: where to run that.
 */
export async function whyNoSandbox(said: string, run: Run, folder: string): Promise<SandboxSupport> {
  if (missingProgram(said)) return explainSandbox(said);
  const program = await runtimeProgram(run, folder);
  const asked = await run({ workingDirectory: folder, command: "bwrap --unshare-user --unshare-pid --unshare-net --ro-bind / / --dev /dev --proc /proc true", timeoutMs: 10_000 }).catch(() => undefined);
  if (asked && !asked.ok) return explainSandbox(/not found/.test(asked.output) ? "requires 'bwrap' on PATH" : asked.output, { program });
  try {
    accessSync("/dev/net/tun", constants.R_OK | constants.W_OK);
  } catch {
    return explainSandbox("/dev/net/tun can't be opened");
  }
  return explainSandbox(said, { program });
}

/** Runs one command in the sandbox a task gets, next to a file it mustn't read and a folder it mustn't write. */
export async function trySandbox(
  dirs: AriaDirs,
  run: Run,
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
    const wrote = () => existsSync(ran) && readFileSync(ran, "utf8").trim() === mark;
    if (result.output.includes(mark)) {
      // The command wrote the file in its worktree (the mark it printed comes after that write), and that worktree is a bind mount, so
      // the host holds the same file. On some filesystems, under load, the host sees the write a moment after the command ends (seen on
      // Fedora's overlay in CI). Give it that moment before deciding the sandbox couldn't write in its own folder.
      for (let waited = 0; waited < 2_000 && !wrote(); waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
      if (wrote()) return { supported: true };
    }
    return { ...(await whyNoSandbox(result.output, run, inside)), detail: result.output.replace(/\s+/g, " ").trim().slice(0, 600) };
  } catch (error) {
    return explainSandbox(error instanceof Error ? error.message : String(error));
  } finally {
    rmSync(trial, { recursive: true, force: true });
  }
}
