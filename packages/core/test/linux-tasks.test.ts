/**
 * Tasks on Linux (docs/linux-plan.md, Phase B): their shell and its settings, what they get of the environment, what their sandbox grants,
 * and what ARIA says when a sandbox doesn't work. What a real sandbox lets through is in test-real/, which CI runs on Linux.
 */
import childProcess from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterAll, describe, expect, it } from "vitest";
import { workerBuiltins } from "../src/integrations/scope.ts";
import { nameTrouble } from "../src/policy/sandbox-names.ts";
import { allowOnUbuntu, explainSandbox, trySandbox, whyNoSandbox } from "../src/policy/sandbox-trial.ts";
import { ariaDirs, mountNames, nameServiceDoors, prepareAriaDirs, reachesSecrets, sandboxSpec, toolchainPaths } from "../src/policy/sandbox.ts";
import { loginEnvironment, runtimeEnv } from "../src/runtime/environment.ts";
import type { SandboxedCommand } from "../src/runtime/types.ts";
import { environmentRules } from "../src/tasks/brief.ts";
import { hostShell } from "../src/util/host.ts";
import { endTree, OWN_GROUP } from "../src/util/processes.ts";

const linux = process.platform === "linux";
const temps: string[] = [];
const temp = () => {
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "aria-linux-")));
  temps.push(dir);
  return dir;
};
afterAll(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("the shell of a task", () => {
  it("is PowerShell on Windows and bash elsewhere, with its own tools, and never the one that types into a running command", () => {
    expect([hostShell("win32"), hostShell("linux"), hostShell("darwin")]).toEqual(["powershell", "bash", "bash"]);
    for (const shell of ["powershell", "bash"] as const) {
      const other = shell === "bash" ? "powershell" : "bash";
      expect(workerBuiltins(shell)).toEqual(expect.arrayContaining([shell, `read_${shell}`, `stop_${shell}`, `list_${shell}`, "view", "edit"]));
      expect(workerBuiltins(shell).filter((name) => name.includes(other) || (name.startsWith("write_") && name !== "write_agent"))).toEqual([]);
    }
  });

  it("gets a brief about the shell it has", () => {
    const windows = environmentRules(true, { shell: "powershell", searchTools: false });
    expect(windows).toMatch(/PowerShell 5\.1[\s\S]*Get-ChildItem[\s\S]*Set-Content/);
    const bash = environmentRules(true, { shell: "bash", searchTools: false });
    expect(bash).toMatch(/run in bash[\s\S]*find \. -name[\s\S]*Files are UTF-8/);
    expect(bash).not.toMatch(/PowerShell|Get-ChildItem|Set-Content/);
    expect(environmentRules(false, { shell: "bash" })).toContain("run in bash");
    expect(environmentRules(false, { shell: "powershell" })).not.toContain("shell in this folder");
  });

  it.runIf(linux)("starts with a script that sets ARIA's caches, whatever the folder is called", async () => {
    const root = path.join(temp(), "it's $HOME `here`");
    const dirs = ariaDirs(root, "bash");
    prepareAriaDirs(dirs);
    const { stdout } = await execa("/bin/bash", ["--norc", "--noprofile", "-c", `. "$1" && printf '%s\\n' "$npm_config_cache" "$CARGO_HOME" "$GH_PROMPT_DISABLED"`, "x", dirs.initScript]);
    expect(stdout.split("\n")).toEqual([path.join(dirs.cache, "npm"), path.join(dirs.cache, "cargo"), "1"]);
    expect(readFileSync(dirs.initScript, "utf8")).not.toContain("\r");
    // Yours only.
    for (const dir of [dirs.base, dirs.cache, dirs.tmp, dirs.sandbox]) expect(statSync(dir).mode & 0o077, dir).toBe(0);
  });

  it("starts the runtime's own way in bash, and as before in PowerShell", async () => {
    const base = temp();
    const spec = async (shell: "bash" | "powershell") => {
      const dirs = ariaDirs(path.join(base, shell), shell);
      prepareAriaDirs(dirs);
      return sandboxSpec({ repoPath: base, worktree: base, dirs, allowedHosts: [], nonGit: true });
    };
    expect(await spec("bash")).toMatchObject({ shell: "bash", processFlags: [], initScript: expect.stringMatching(/aria-env\.sh$/) });
    expect(await spec("powershell")).toMatchObject({ shell: "powershell", processFlags: ["-NoProfile", "-NoLogo", "-ExecutionPolicy", "RemoteSigned"], initScript: expect.stringMatching(/aria-env\.ps1$/) });
  });
});

describe("the environment of a task", () => {
  const mine = {
    PATH: "/usr/bin:/bin", HOME: "/home/sam", LANG: "nl_BE.UTF-8", LC_TIME: "nl_BE.UTF-8", TZ: "Europe/Brussels", HTTPS_PROXY: "http://proxy:3128", no_proxy: "localhost", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
    JAVA_HOME: "/opt/none", DOTNET_ROOT: "/usr/share/none", NVM_DIR: "/home/sam/.nvm", GOPROXY: "direct", npm_config_registry: "https://npm.example.com",
  };
  const secrets = {
    ACME_DEPLOY: "x", CREDENTIALS_DIRECTORY: "/run/credentials/aria", NOTIFY_SOCKET: "/run/systemd/notify", AWS_SECRET_ACCESS_KEY: "x", OPENAI_API_KEY: "x", DATABASE_URL: "x", SSH_AUTH_SOCK: "/tmp/ssh/agent",
    NPM_CONFIG__AUTH: "x", npm_config__authToken: "x", CARGO_REGISTRY_TOKEN: "x", GRADLE_ENCRYPTION_KEY_PASSWORD: "x", UV_INDEX_ACME_PASSWORD: "x", DOTNET_API_KEY: "x", GH_TOKEN: "x", GITHUB_TOKEN: "x", COPILOT_GITHUB_TOKEN: "x", BASH_ENV: "/tmp/x", ELECTRON_RUN_AS_NODE: "1",
  };

  it("is a list of what's known on Linux, without anything that's called a secret", () => {
    const env = runtimeEnv({ ...mine, ...secrets }, "linux");
    expect(env).toMatchObject({ ...mine, PATH: expect.stringMatching(/^\/usr\/bin/) });
    expect(Object.keys(env).filter((name) => name in secrets)).toEqual([]);
  });

  it("has the variables you name besides, also with a * at the end", () => {
    const env = runtimeEnv({ ...mine, ...secrets, ACME_FEED: "f", ARIA_PASS_ENV: "ACME_*, DATABASE_URL" }, "linux");
    expect(env).toMatchObject({ ACME_FEED: "f", ACME_DEPLOY: "x", DATABASE_URL: "x" });
    expect(env).not.toHaveProperty("AWS_SECRET_ACCESS_KEY");
    // GitHub's tokens never: the runtime would sign in with them.
    expect(runtimeEnv({ ...secrets, ARIA_PASS_ENV: "GH_TOKEN GITHUB_* *" }, "linux")).not.toHaveProperty("GH_TOKEN");
  });

  it("stays as it was on Windows: all of it but GitHub's tokens", () => {
    const env = runtimeEnv({ ...mine, ...secrets }, "win32");
    expect(env).toMatchObject({ ...mine, ACME_DEPLOY: "x" });
    expect(env).not.toHaveProperty("GH_TOKEN");
    expect(env).not.toHaveProperty("COPILOT_DISABLE_LOGIN_SHELL_ENV");
  });

  it("keeps the runtime from reading your profile, and finds the system's own programs", () => {
    const env = runtimeEnv(mine, "linux");
    expect(env.COPILOT_DISABLE_LOGIN_SHELL_ENV).toBe("1");
    if (linux) expect(env.PATH!.split(":")).toContain(realpathSync("/usr/sbin"));
  });

  it.runIf(linux)("names folders by the place they are, each once", () => {
    const base = temp();
    mkdirSync(path.join(base, "go1.27", "bin"), { recursive: true });
    symlinkSync("go1.27", path.join(base, "go"));
    const env = runtimeEnv({ PATH: `${base}/go/bin:${base}/go1.27/bin:${base}/missing`, GOROOT: `${base}/go`, GOFLAGS: `${base}/go` }, "linux");
    expect(env.PATH!.split(":").filter((dir) => dir.startsWith(base))).toEqual([`${base}/go1.27/bin`, `${base}/missing`]);
    expect(env.GOROOT).toBe(`${base}/go1.27`);
    expect(env.GOFLAGS).toBe(`${base}/go`);
  });

  describe.runIf(linux)("from your login shell", () => {
    const shell = (script: string) => {
      const file = path.join(temp(), "shell");
      writeFileSync(file, `#!/bin/bash\n${script}\n`);
      chmodSync(file, 0o755);
      return file;
    };

    it("adds what your profile sets, also when that prints something or a value has lines", async () => {
      const SHELL = shell(`echo "Welcome back"; export PATH="/opt/tool/bin:$PATH" NOTE=$'two\\nlines'; shift; exec /bin/bash --norc --noprofile "$@"`);
      const env = await loginEnvironment({ PATH: "/usr/bin:/bin", SHELL, KEPT: "yes" });
      expect(env).toMatchObject({ PATH: "/opt/tool/bin:/usr/bin:/bin", NOTE: "two\nlines", KEPT: "yes", SHELL });
      expect(env).not.toHaveProperty("SHLVL");
    });

    it("reads ~/.bashrc as a terminal's shell does, which is where nvm is", async () => {
      const HOME = temp();
      // As Ubuntu makes them, with nvm's lines at the end.
      writeFileSync(path.join(HOME, ".profile"), 'export FROM_PROFILE=1\n[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"\n');
      writeFileSync(path.join(HOME, ".bashrc"), 'case $- in *i*) ;; *) return;; esac\necho hello\nexport PATH="$HOME/.nvm/bin:$PATH" ASKED="$ARIA_READS_ENVIRONMENT"\n(sleep 30 &)\n');
      const env = await loginEnvironment({ PATH: "/usr/bin:/bin", HOME, SHELL: "/bin/bash" });
      // nvm's own folder first, and nothing lost. A machine's /etc/profile can add folders of its own, before or after these.
      const folders = env.PATH!.split(":");
      expect(folders[0]).toBe(`${HOME}/.nvm/bin`);
      expect(folders).toEqual(expect.arrayContaining(["/usr/bin", "/bin"]));
      expect(env).toMatchObject({ FROM_PROFILE: "1", ASKED: "1" });
      expect(env).not.toHaveProperty("ARIA_READS_ENVIRONMENT");
    });

    it("does without ~/.bashrc when that waits for you", async () => {
      const HOME = temp();
      writeFileSync(path.join(HOME, ".profile"), 'export FROM_PROFILE=1\n. "$HOME/.bashrc"\n');
      writeFileSync(path.join(HOME, ".bashrc"), "case $- in *i*) ;; *) return;; esac\nsleep 30\n");
      expect(await loginEnvironment({ PATH: "/usr/bin:/bin", HOME, SHELL: "/bin/bash" }, 1_000)).toMatchObject({ FROM_PROFILE: "1" });
    });

    it("leaves things as they are when your shell fails, isn't there or takes too long", async () => {
      const source = { PATH: "/usr/bin:/bin", KEPT: "yes" };
      for (const SHELL of [shell("exit 3"), "/nowhere/zsh", shell("sleep 30")]) expect(await loginEnvironment({ ...source, SHELL }, 300)).toEqual({ ...source, SHELL });
    });
  });
});

describe.runIf(linux)("what the sandbox grants on Linux", () => {
  it("not the folder above a bin in your home, unless that's a toolchain", () => {
    const home = temp();
    const dir = (name: string) => {
      const full = path.join(home, name);
      mkdirSync(full, { recursive: true });
      return full;
    };
    const bins = [".local/bin", "bin", "projects/tool/bin", ".cargo/bin", ".nvm/versions/node/v24.1.0/bin", ".pyenv/bin", ".pyenv/shims"].map(dir);
    const found = toolchainPaths({ PATH: bins.join(":") }, [], home);
    expect(found).toEqual([...bins.slice(0, 5), path.join(home, ".nvm/versions/node/v24.1.0"), bins[5], path.join(home, ".pyenv"), bins[6]]);
  });

  it("nothing that reaches a keyring, a history, a socket that starts containers, or ARIA's data", () => {
    const home = temp();
    for (const name of [".local/share/keyrings/x", ".password-store/bin", ".config/gcloud/bin", "data/bin", ".config/chromium"]) mkdirSync(path.join(home, name), { recursive: true });
    writeFileSync(path.join(home, ".bash_history"), "");
    for (const name of [".local", ".local/share", ".local/share/keyrings", ".password-store", ".config", ".bash_history", ".config/chromium"]) expect(reachesSecrets(path.join(home, name), [], home), name).toBe(true);
    for (const name of ["/run/user/1000", "/run", "/var/run/docker.sock"]) expect(reachesSecrets(name, [], home), name).toBe(true);
    for (const name of [".local/bin", ".cargo/bin", "projects"]) expect(reachesSecrets(path.join(home, name), [], home), name).toBe(false);
    expect(toolchainPaths({ PATH: [".password-store/bin", ".config/gcloud/bin", "data/bin"].map((name) => path.join(home, name)).join(":") }, [path.join(home, "data")], home)).toEqual([]);
  });

  it("a folder that's reached through a link by both its names, and by the real one where the link is granted already", () => {
    const base = temp();
    for (const name of ["usr/go1.27/bin", "var/home/sam/repo/.git/objects"]) mkdirSync(path.join(base, name), { recursive: true });
    symlinkSync("go1.27", path.join(base, "usr", "go"));
    symlinkSync(path.join("var", "home"), path.join(base, "home"));
    const at = (name: string) => path.join(base, name);
    expect(mountNames([at("usr"), at("usr/go"), at("usr/go/bin")])).toEqual([at("usr"), at("usr/go1.27"), at("usr/go1.27/bin")]);
    expect(mountNames([at("usr/go")])).toEqual([at("usr/go"), at("usr/go1.27")]);
    // The writable part of a folder is writable by both names, too.
    const git = at("home/sam/repo/.git");
    expect(mountNames([path.join(git, "objects")], [git, path.join(git, "objects")])).toEqual([path.join(git, "objects"), at("var/home/sam/repo/.git/objects")]);
    expect(mountNames([at("not-there")])).toEqual([at("not-there")]);
  });
});

describe.runIf(process.platform === "linux")("the machine's name service", () => {
  it("has its doors next to the file /etc/resolv.conf leads to, and none where that's a file of its own", async () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "aria-names-"));
    const [etc, run] = [path.join(base, "etc"), path.join(base, "run")];
    for (const dir of [etc, run]) mkdirSync(dir);
    writeFileSync(path.join(run, "stub-resolv.conf"), "nameserver 127.0.0.53\n");
    const door = createServer();
    await new Promise<void>((resolve) => door.listen(path.join(run, "io.systemd.Resolve"), resolve));
    try {
      const file = path.join(etc, "resolv.conf");
      expect(nameServiceDoors(file)).toEqual([]);
      symlinkSync("../run/stub-resolv.conf", file);
      expect(nameServiceDoors(file)).toEqual([path.join(realpathSync(run), "io.systemd.Resolve")]);
      rmSync(file);
      writeFileSync(file, "nameserver 192.168.1.1\n");
      expect(nameServiceDoors(file)).toEqual([]);
    } finally {
      door.close();
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("looking up names in the sandbox", () => {
  const [stub, network] = ["# made by a program\nnameserver 127.0.0.53\noptions edns0 trust-ad\nsearch .\n", "nameserver 192.168.1.1\n"];
  const ubuntu = "passwd:  files systemd\nhosts:          files mdns4_minimal [NOTFOUND=return] dns\nnetworks: files\n";
  const fedora = "hosts:      files myhostname mdns4_minimal [NOTFOUND=return] resolve [!UNAVAIL=return] dns\n";
  const at = (resolv: string | undefined, nsswitch: string | undefined, { apt = false, service = true } = {}) =>
    nameTrouble({
      read: (file) => {
        const text = file === "/etc/resolv.conf" ? resolv : nsswitch;
        if (text === undefined) throw new Error("ENOENT");
        return text;
      },
      exists: (file) => apt && file === "/usr/bin/apt",
      doors: () => (service ? ["/run/systemd/resolve/io.systemd.Resolve", "/run/systemd/resolve/io.systemd.Resolve.Monitor"] : []),
    });

  it("fails on Ubuntu as it comes, and ARIA says which package solves it", () => {
    const said = at(stub, ubuntu, { apt: true })!;
    expect(said.reason).toContain("this PC's own address (127.0.0.53)");
    expect(said.fix).toContain("`sudo apt install libnss-resolve`");
    expect(at(stub, ubuntu.replace("] dns", "] resolve [!UNAVAIL=return] dns"), { apt: true })).toBeUndefined();
  });

  it("works on Fedora, and where a name server on the network is named", () => {
    expect(at(stub, fedora)).toBeUndefined();
    for (const resolv of [network, stub + network, "nameserver fe80::1%eth0\n"]) expect(at(resolv, ubuntu, { apt: true }), resolv).toBeUndefined();
  });

  it("says something else where that package wouldn't help", () => {
    expect(at(stub, ubuntu)!.fix).toContain("/etc/nsswitch.conf");
    // A name server of your own (dnsmasq), without systemd's.
    for (const resolv of ["nameserver 127.0.0.1\n", "nameserver ::1\n"]) {
      const said = at(resolv, ubuntu, { apt: true, service: false })!;
      expect(said.fix, resolv).toContain("your router");
      expect(said.fix).not.toContain("apt");
    }
    // Asking for it doesn't make it be there.
    expect(at(stub, fedora, { service: false })).toBeDefined();
    // `resolve` in a comment is none.
    expect(at(stub, "hosts: files dns # no resolve\n")).toBeDefined();
  });

  it("isn't spoken of without a network or on a system with other files", () => {
    expect(at("", ubuntu)).toBeUndefined();
    expect(at(undefined, ubuntu)).toBeUndefined();
    expect(at(stub, undefined)).toBeUndefined();
  });

  it("is in the brief of a task that has the internet, so it asks you instead of trying again", () => {
    const trouble = at(stub, ubuntu, { apt: true })!;
    const rules = environmentRules(true, { workspaceSandbox: true, nameTrouble: trouble, shell: "bash" });
    expect(rules).toMatch(/can't look up host names[^\n]*sudo apt install libnss-resolve/);
    expect(environmentRules(true, { workspaceSandbox: true, shell: "bash" })).not.toContain("host names");
    // Strict has no such network, and its hosts are looked up outside.
    expect(environmentRules(true, { nameTrouble: trouble, shell: "bash" })).not.toContain("host names");
    expect(environmentRules(false, { nameTrouble: trouble, shell: "bash" })).not.toContain("host names");
  });
});

describe("a sandbox that doesn't work (what the runtime and Bubblewrap say there)", () => {
  const policy = (why: string) => `Error executing shell command: GenericFailure, Sandboxing is enabled but this policy is not supported on this host: Bubblewrap cannot start sandboxed commands or services with this policy because its private network is unavailable. (${why}) Resolve the reported host requirement before retrying.`;
  const apt = (file: string) => file === "/usr/bin/apt";
  it.each([
    [policy("Bubblewrap: sandbox networking requires 'slirp4netns' on PATH: No such file or directory (os error 2). Install slirp4netns."), /^`slirp4netns`.*isn't installed$/, /sudo apt install bubblewrap slirp4netns iptables iproute2/],
    [policy("Bubblewrap: slirp4netns startup and network rule installation exited during startup (exit status: 127)"), /^`slirp4netns`.*isn't installed$/, /slirp4netns/],
    [policy("Bubblewrap: sandbox networking requires 'iptables' on PATH to enforce proxy-only egress: No such file or directory (os error 2)."), /^`iptables`.*isn't installed$/, /sudo apt install/],
    [policy("Bubblewrap: sandbox networking requires 'ip', which was not found on PATH or in /usr/local/sbin:/usr/sbin:/sbin"), /^`ip`.*isn't installed$/, /iproute2/],
    [policy("Bubblewrap: sandbox networking requires util-linux 'unshare' on PATH: No such file or directory (os error 2)"), /^`unshare`.*isn't installed$/, /util-linux/],
    // As Fedora 45 said it, with the package `iptables` alone (CI, 2026-12-29). It speaks of user namespaces, and isn't about AppArmor.
    [
      policy("Bubblewrap: sandbox networking requires an iptables backend the sandbox supervisor can drive without privilege, but 'iptables' resolves to the legacy backend (iptables v1.8.13 (legacy)) and '/run/xtables.lock' is not writable by this user. The proxy-only egress rules are installed by an unprivileged supervisor in a user namespace, which keeps the caller's uid. Select the nf_tables backend"),
      /needs the newer kind of `iptables`/,
      /sudo update-alternatives --set iptables "\$\(command -v iptables-nft\)"/,
    ],
    ["requires 'bwrap' on PATH", /^Bubblewrap, which makes the sandbox, isn't installed$/, /sudo apt install bubblewrap/],
    ["bwrap: setting up uid map: Permission denied", /doesn't let programs make sandboxes for normal users/, /profile aria-copilot-runtime "\/opt\/x\/copilot-runtime"/],
    ["Bubblewrap: slirp4netns startup and network rule installation exited during startup (exit status: 1): stderr: setns(CLONE_NEWNET): Operation not permitted", /doesn't let programs make sandboxes/, /for no other program/],
    ["bwrap: No permissions to create new namespace, likely because the kernel does not allow non-privileged user namespaces.", /doesn't let programs make sandboxes/, /AppArmor/],
    ['Bubblewrap: slirp4netns startup and network rule installation exited during startup (exit status: 1): stderr: open("/dev/net/tun"): Permission denied', /no network: `\/dev\/net\/tun` is closed/, /Open it to the user/],
  ])("%s", (said, reason, fix) => {
    expect(explainSandbox(said, { exists: apt, program: "/opt/x/copilot-runtime" })).toMatchObject({ supported: false, reason: expect.stringMatching(reason), fix: expect.stringMatching(fix) });
  });

  it("names the command of the system it's on, and none for one ARIA doesn't know", () => {
    const fix = (file: string) => explainSandbox("requires 'bwrap' on PATH", { exists: (f) => f === file }).fix;
    expect(fix("/usr/bin/dnf")).toContain("sudo dnf install bubblewrap slirp4netns iptables-nft");
    expect(fix("/usr/bin/pacman")).toContain("sudo pacman -S");
    expect(fix("none")).toMatch(/^Install Bubblewrap, slirp4netns, iptables and iproute2/);
  });

  it("sends an AppImage's user to the .deb: a line for its folder wouldn't hold until the next start", () => {
    const { fix } = explainSandbox("bwrap: setting up uid map: Permission denied", { program: "/tmp/.mount_ARIA-01aBcDe/resources/app.asar.unpacked/copilot-runtime" });
    expect(fix).toContain("Install ARIA's .deb instead of the AppImage");
    expect(fix).not.toContain("apparmor.d");
  });

  it.runIf(linux)("writes a profile for the runtime's own file, whatever that's called, and for its next version", async () => {
    const profile = async (program: string) => {
      const line = allowOnUbuntu(program);
      expect(line).toMatch(/ \| sudo tee \/etc\/apparmor\.d\/aria-copilot-runtime && sudo systemctl reload apparmor$/);
      return (await execa("/bin/bash", ["-c", line.split(" | sudo")[0]!])).stdout.split("\n");
    };
    expect(await profile("/home/sam/it's {mine}/copilot-runtime")).toEqual(["abi <abi/4.0>,", "include <tunables/global>", 'profile aria-copilot-runtime "/home/sam/it\'s \\{mine\\}/copilot-runtime" flags=(unconfined) { userns, }']);
    expect((await profile("/home/sam/.copilot/pkg/linux-x64/1.0.98/copilot"))[2]).toContain('"/home/sam/.copilot/pkg/linux-x64/*/copilot"');
  });

  it("says what was said when it has no better words", () => {
    expect(explainSandbox("something else broke")).toEqual({ supported: false, reason: "A command in the sandbox didn't run: something else broke", detail: "something else broke" });
  });

  it("asks Bubblewrap through the runtime when nothing says what's missing, since Ubuntu may allow the one and not ARIA", async () => {
    const network = "Bubblewrap: slirp4netns startup and network rule installation exited during startup (exit status: 1): stderr: /proc/4434/ns/net: No such file or directory";
    const asked: string[] = [];
    const runtime = (bwrap: { ok: boolean; output: string }) => async ({ command, sandbox }: SandboxedCommand) => {
      asked.push(command);
      expect(sandbox).toBeUndefined();
      return command.startsWith("readlink") ? { ok: true, output: "/opt/x/copilot-runtime\n<exited with exit code 0>" } : bwrap;
    };
    expect(await whyNoSandbox(network, runtime({ ok: false, output: "bwrap: setting up uid map: Permission denied" }), "/")).toMatchObject({ reason: expect.stringMatching(/doesn't let programs make sandboxes/), fix: expect.stringContaining('"/opt/x/copilot-runtime"') });
    expect(await whyNoSandbox(network, runtime({ ok: false, output: "sh: 1: bwrap: not found" }), "/")).toMatchObject({ reason: expect.stringMatching(/^Bubblewrap.*isn't installed$/) });
    asked.length = 0;
    expect(await whyNoSandbox("sandbox networking requires 'iptables' on PATH", runtime({ ok: false, output: "bwrap: setting up uid map: Permission denied" }), "/")).toMatchObject({ reason: expect.stringMatching(/^`iptables`/) });
    expect(asked).toEqual([]);
    // The runtime doesn't answer: what it said stands.
    expect(await whyNoSandbox("setns(CLONE_NEWNET): Operation not permitted", () => Promise.reject(new Error("gone")), "/")).toMatchObject({ supported: false });
  });

  it("counts only when a command ran in it, wrote in its folder, and couldn't read or write next to it", async () => {
    const dirs = ariaDirs(temp());
    prepareAriaDirs(dirs);
    const files = (request: SandboxedCommand) => {
      const outside = path.join(path.dirname(request.workingDirectory), "outside");
      return { mark: /echo (\S+) > ran/.exec(request.command)![1]!, ran: path.join(request.workingDirectory, "ran"), secret: path.join(outside, "secret"), written: path.join(outside, "written") };
    };
    const works = (request: SandboxedCommand) => {
      const { mark, ran } = files(request);
      writeFileSync(ran, `${mark}\n`);
      return { ok: true, output: `cat: No such file or directory\n${mark}\n` };
    };
    expect(await trySandbox(dirs, async (request) => works(request))).toEqual({ supported: true });
    // Its write reaches the host's copy of the worktree a moment after the command ends (a bind mount on a busy filesystem): still a yes.
    expect(
      await trySandbox(dirs, async (request) => {
        const { mark, ran } = files(request);
        setTimeout(() => writeFileSync(ran, `${mark}\n`), 300);
        return { ok: true, output: `cat: No such file or directory\n${mark}\n` };
      }),
    ).toEqual({ supported: true });
    // It only says that it ran.
    expect(await trySandbox(dirs, async (request) => ({ ok: true, output: files(request).mark }))).toMatchObject({ supported: false });
    // It lets something out: a read, or a write.
    const leaks = { supported: false, reason: expect.stringMatching(/doesn't keep a command in its folder/) };
    const read = await trySandbox(dirs, async (request) => ({ ok: true, output: works(request).output + readFileSync(files(request).secret, "utf8") }));
    expect(read).toMatchObject(leaks);
    expect(read.detail).toContain("[the file]");
    expect(
      await trySandbox(dirs, async (request) => {
        writeFileSync(files(request).written, "x");
        return works(request);
      }),
    ).toMatchObject(leaks);
    expect(await trySandbox(dirs, () => Promise.reject(new Error("the runtime stopped")))).toMatchObject({ supported: false, reason: expect.stringContaining("the runtime stopped") });
    expect(existsSync(path.join(dirs.base, "trial"))).toBe(false);
  });
});

describe.runIf(linux)("ending what was started", () => {
  const alive = (mark: string) => childProcess.execFileSync("/bin/bash", ["-c", `ps -eo args | grep -F ${mark} | grep -vc grep || true`], { encoding: "utf8" }).trim();

  it("ends a program with its children, and only the program when it has no group", async () => {
    const mark = `aria-tree-${process.pid}`;
    const child = execa("/bin/bash", ["-c", `/bin/bash -c 'sleep 60; echo ${mark}' & wait`], { ...OWN_GROUP, reject: false, stdin: "ignore" });
    while (Number(alive(mark)) < 2) await new Promise((resolve) => setTimeout(resolve, 20));
    endTree(child.pid, () => child.kill());
    await child;
    await expect.poll(() => alive(mark), { timeout: 5000 }).toBe("0");

    let killed = 0;
    endTree(undefined, () => killed++);
    // No group by that number: the program itself.
    const single = execa("sleep", ["60"], { reject: false, stdin: "ignore" });
    endTree(single.pid, () => {
      killed++;
      single.kill();
    });
    await single;
    expect(killed).toBe(2);
  });
});
