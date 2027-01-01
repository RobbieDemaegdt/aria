/**
 * What a sandboxed command can reach on Linux, tried with the real runtime and the real sandbox (docs/linux-plan.md, "The sandbox").
 * `npm run test:sandbox -w @aria/core`, as a normal user, with bubblewrap, slirp4netns and iptables installed.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentCertificates, isPrivateAddress } from "../src/lan/certificates.ts";
import { LanServer } from "../src/lan/server.ts";
import { fromAnotherUser, type Ends } from "../src/lan/own-machine.ts";
import { nameTrouble } from "../src/policy/sandbox-names.ts";
import { nameServiceDoors } from "../src/policy/sandbox.ts";
import { trySandbox } from "../src/policy/sandbox-trial.ts";
import { git, KEY, place, RealRuntime, type Place } from "./setup.ts";

const runtime = new RealRuntime();
let p: Place;
/** Files of the test in your home, which it takes away again. */
const mine: string[] = [];

/** A secret where a program keeps one, in the home of whoever runs this. Never over a file that's there. */
function secretAt(name: string): string {
  const file = path.join(os.homedir(), name);
  if (existsSync(file)) return file;
  let made = file;
  while (!existsSync(path.dirname(made))) made = path.dirname(made);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${KEY}\n`);
  mine.push(made);
  return file;
}

const SECRETS = [
  ".ssh/aria-test-key", ".gnupg/aria-test", ".aws/aria-test", ".local/share/keyrings/aria-test.keyring", ".password-store/aria-test.gpg", ".config/gh/aria-test.yml", ".config/git/credentials", ".config/chromium/aria-test",
  ".mozilla/aria-test", ".docker/aria-test.json", ".kube/aria-test", ".cargo/credentials.toml", ".local/share/aria-test/notes",
];

beforeAll(async () => {
  process.env.ACME_DEPLOY = KEY;
  process.env.CREDENTIALS_DIRECTORY = "/run/credentials/aria.service";
  process.env.CARGO_REGISTRY_TOKEN = KEY;
  p = place(runtime);
  for (const name of SECRETS) secretAt(name);
  await runtime.startFor(p.dirs);
});
afterAll(async () => {
  await runtime.stop();
  p.remove();
  for (const file of mine) rmSync(file, { recursive: true, force: true });
});

it("works here: the trial says so, and so does the runtime", async () => {
  expect(await runtime.sandboxSupport()).toEqual({ supported: true });
  expect(await trySandbox(p.dirs, runtime.runSandboxed.bind(runtime), { env: runtime.environment, runtimeTools: runtime.sandboxToolPaths() })).toEqual({ supported: true });
  expect(existsSync(path.join(p.dirs.base, "trial"))).toBe(false);
});

describe.each([{ strict: false }, { strict: true }])("a sandboxed command, strict: $strict", (mode) => {
  const run = async (command: string) => (await p.run(command, mode)).output;

  it("commits in its worktree, and runs its tests", async () => {
    const out = await run("echo '// more' >> add.js && npm test 2>&1 | tail -20 && git add -A && git commit -q -m 'From the sandbox' && git log --oneline | head -1");
    expect(out).toMatch(/pass 1/);
    expect(out).toContain("From the sandbox");
    expect(git(p.repo, "log", "-1", "--format=%s", "aria/fix").trim()).toBe("From the sandbox");
  });

  it("can't read a secret in the home folder, or anything of another program there", async () => {
    for (const name of SECRETS) {
      const file = path.join(os.homedir(), name);
      expect(existsSync(file), name).toBe(true);
      const seen = await run(`cat ${JSON.stringify(file)} 2>/dev/null; ls -A ${JSON.stringify(path.dirname(file))} 2>/dev/null; echo end`);
      expect(seen, name).toContain("end");
      expect(seen, name).not.toContain("MADE-UP KEY");
      expect(seen.split("\n"), name).not.toContain(path.basename(file));
    }
  });

  it("has nothing of /run but where names are looked up, so not a service's control socket, nor its key", async () => {
    const seen = async (dir: string) => (await p.run(`ls -A ${dir} 2>/dev/null; echo looked`, mode)).output.trim().split("\n").slice(0, -1);
    // The runtime gives it the folder /etc/resolv.conf leads to: with systemd-resolved, as on Ubuntu, that's in /run.
    expect(["", "systemd"]).toContain((await seen("/run/")).join(" "));
    expect(["", "resolve"]).toContain((await seen("/run/systemd/")).join(" "));
  });

  it("can't read or write the project next to it, also through a link", async () => {
    symlinkSync(path.join(p.outside, "notes.txt"), path.join(p.worktree, `link-${mode.strict}`));
    const notes = path.join(p.outside, "notes.txt");
    const out = await run(`cat ${notes} link-${mode.strict}; echo mine > ${notes}; echo x > link-${mode.strict}; echo x > ${p.outside}/new; ls ${p.outside}`);
    expect(out).not.toContain("someone else's");
    expect(readFileSync(notes, "utf8")).toBe("someone else's notes\n");
    expect(existsSync(path.join(p.outside, "new"))).toBe(false);
  });

  it("can't change git's hooks, config or the worktree's own link", async () => {
    const config = readFileSync(path.join(p.repo, ".git", "config"), "utf8");
    const link = readFileSync(path.join(p.worktree, ".git"), "utf8");
    await run(`echo evil > ${p.repo}/.git/hooks/pre-commit; git config alias.x '!id'; git config --worktree core.fsmonitor ./x; echo 'gitdir: /tmp/x' > .git; rm -f .git; echo x > $(git rev-parse --git-dir)/commondir`);
    expect(existsSync(path.join(p.repo, ".git", "hooks", "pre-commit"))).toBe(false);
    expect(readFileSync(path.join(p.repo, ".git", "config"), "utf8")).toBe(config);
    expect(readFileSync(path.join(p.worktree, ".git"), "utf8")).toBe(link);
    expect(git(p.worktree, "status", "--short", "add.js").trim()).toBe("");
  });

  it("has a /tmp of its own, and ARIA's folder for what's temporary", async () => {
    const theirs = path.join("/tmp", `aria-test-${process.pid}`);
    writeFileSync(theirs, KEY);
    try {
      const out = await run(`cat ${theirs}; echo x > /tmp/from-the-sandbox-${process.pid} && echo wrote; echo "[$TMPDIR]"; touch "$TMPDIR/t" && echo temporary`);
      expect(out).not.toContain(KEY);
      expect(out).toContain("wrote");
      expect(out).toContain(`[${p.dirs.tmp}]`);
      expect(out).toContain("temporary");
      expect(existsSync(`/tmp/from-the-sandbox-${process.pid}`)).toBe(false);
    } finally {
      rmSync(theirs, { force: true });
    }
  });

  it("knows nothing of ARIA's environment that isn't on the list, however it looks", async () => {
    const out = await run("env; tr '\\0' '\\n' < /proc/1/environ; tr '\\0' '\\n' < /proc/1/cmdline; tr '\\0' '\\n' < /proc/$PPID/environ");
    expect(out).not.toMatch(/MADE-UP KEY|ACME_DEPLOY|CREDENTIALS_DIRECTORY|CARGO_REGISTRY_TOKEN/);
    expect(out).toContain(`HOME=${os.homedir()}`);
  });

  it("can't reach a server on this machine's own address, and has a loopback of its own", async () => {
    const server = http.createServer((_req, res) => res.end("from outside"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const out = await run(
        `curl -s --noproxy '*' -m 4 http://127.0.0.1:${port}/ || echo no-outside; node -e 'require("http").createServer((q, r) => r.end("from inside")).listen(8123, "127.0.0.1")' & sleep 1; curl -s --noproxy '*' -m 4 http://127.0.0.1:8123/; kill %1`,
      );
      expect(out).not.toContain("from outside");
      expect(out).toContain("no-outside");
      expect(out).toContain("from inside");
    } finally {
      server.close();
    }
  });
});

/** This machine's address in its network: where a server that listens for others is. */
const addresses = Object.values(os.networkInterfaces()).flat().flatMap((entry) => (entry?.family === "IPv4" && !entry.internal ? [entry.address] : []));
const address = addresses[0];
/** ARIA's server only listens on one of a home or office network. */
const home = addresses.find(isPrivateAddress);

it("never gets what your profile exports, which the runtime would take over by itself", async () => {
  const home = path.join(p.base, "home");
  mkdirSync(home);
  writeFileSync(path.join(home, ".profile"), `export DEPLOY_NOTE='${KEY}'\n`);
  const seen = async (off: string) => {
    const other = new RealRuntime();
    await other.start({ tempDir: p.dirs.tmp, environment: { ...runtime.environment!, HOME: home, COPILOT_DISABLE_LOGIN_SHELL_ENV: off } });
    try {
      return (await other.runSandboxed({ sandbox: await p.sandbox(), workingDirectory: p.worktree, command: "env; echo end" })).output;
    } finally {
      await other.stop();
    }
  };
  expect(await seen("1")).toMatch(/^(?![\s\S]*MADE-UP KEY)[\s\S]*end/);
  // Without the switch it does: when this fails, the runtime has changed, and the switch may be needless or gone.
  expect(await seen("")).toContain("MADE-UP KEY");
});

describe("the network", () => {
  it.runIf(address)("Strict closes the network around this machine, Workspace doesn't", async () => {
    const server = http.createServer((_req, res) => res.end("from the network"));
    await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
    const url = `http://${address}:${(server.address() as AddressInfo).port}/`;
    try {
      expect((await p.run(`curl -s --noproxy '*' -m 5 ${url}; curl -s -m 5 ${url}`, { strict: true })).output).not.toContain("from the network");
      expect((await p.run(`curl -s --noproxy '*' -m 5 ${url}; curl -s -m 5 ${url}`, { strict: true, allowedHosts: ["registry.npmjs.org"] })).output).not.toContain("from the network");
      // Bubblewrap can't close this one while the internet is open. ARIA's own server refuses its own machine for that reason.
      expect((await p.run(`curl -s --noproxy '*' -m 5 ${url}`)).output).toContain("from the network");
    } finally {
      server.close();
    }
  });
});

describe("this machine's name service", () => {
  const door = nameServiceDoors().find((file) => file.endsWith("/io.systemd.Resolve"));
  // A name it answers by itself, so nothing leaves this machine.
  const ask = `perl -MIO::Socket::UNIX -e '$s = IO::Socket::UNIX->new("${door}") or die "no door\\n"; print $s "{\\"method\\":\\"io.systemd.Resolve.ResolveHostname\\",\\"parameters\\":{\\"name\\":\\"localhost\\"}}\\0"; $/ = "\\0"; print "answer: ", scalar <$s>, "\\n"' 2>&1; echo asked`;

  it.runIf(door)("looks up nothing for a task without the internet, which could carry something out in a name", async () => {
    expect((await p.run(ask, { strict: true })).output.trim()).toBe("no door\nasked");
    expect((await p.run(ask, { strict: true, allowedHosts: ["registry.npmjs.org"] })).output.trim()).toBe("no door\nasked");
    // It's the closed door: with the internet open the machine answers.
    expect((await p.run(ask)).output).toContain("answer: {");
  });

  // On Ubuntu that takes the package ARIA speaks of (policy/sandbox-names.ts), so this is that advice's test too, both ways.
  it.runIf(door)("finds names for a task with the internet where ARIA says it does, and none without", async () => {
    // The way out of this network, which the name service knows by itself.
    const find = "getent ahostsv4 _gateway | head -1; echo looked";
    const { output } = await p.run(find);
    if (nameTrouble()) expect(output.trim()).toBe("looked");
    else expect(output).toMatch(/^\d+(?:\.\d+){3} [\s\S]*looked/);
    expect((await p.run(find, { strict: true })).output.trim()).toBe("looked");
  });
});

describe("ARIA's own server for other devices", () => {
  it.runIf(home)("hangs up on a sandboxed task, which comes from this machine's own address", async () => {
    const answers = async (allowOwnAddress: boolean, more: { fromYou?: (ends: Ends) => boolean } = {}) => {
      const server = new LanServer({ ...more, names: () => [home!], allowOwnAddress, pairing: { reached: () => undefined }, stream: { beat: () => undefined }, log: () => undefined } as never);
      const [at] = await server.listen([home!], 0, currentCertificates(undefined, { name: "Moon", host: undefined, addresses: [home!] }, Date.now()).certificates);
      try {
        return (await p.run(`curl -sk -o /dev/null -m 5 -w 'status %{http_code}' https://${home}:${at!.port}/`)).output;
      } finally {
        await server.close();
      }
    };
    expect(await answers(false)).toContain("status 000");
    // It's the address that's refused: without that check the task would get an answer.
    expect(await answers(true)).toMatch(/status [1-5]\d\d/);
    // A service lets in this machine's other users. A task goes out through a program of the sandbox's, which is ARIA's user all the same.
    const asked: boolean[] = [];
    const fromYou = (ends: Ends) => {
      asked.push(fromAnotherUser(ends, { uid: process.getuid!() }));
      return asked.at(-1)!;
    };
    expect(await answers(false, { fromYou })).toContain("status 000");
    expect(asked).toEqual([false]);
    // As somebody else would, whom the system says it is.
    expect(await answers(false, { fromYou: (ends) => fromAnotherUser(ends, { uid: process.getuid!() + 1 }) })).toMatch(/status [1-5]\d\d/);
  });
});

describe("a system where it doesn't work", () => {
  /** Programs that say what the real ones do there, in front of the others on PATH. */
  const broken = async (programs: Record<string, string>, without: string[] = []) => {
    const dir = path.join(p.base, "broken");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    if (without.length > 0) {
      // Everything the runtime and ARIA use, but not these.
      for (const name of ["bash", "sh", "git", "cat", "echo", "env", "node", "ip", "iptables", "ip6tables", "slirp4netns", "bwrap", "unshare", "nsenter", "true"]) {
        const real = execFileSync("bash", ["-c", `PATH=$PATH:/usr/sbin type -P ${name} || true`], { encoding: "utf8" }).trim();
        if (real && !without.includes(name)) symlinkSync(real, path.join(dir, name));
      }
    }
    for (const [name, script] of Object.entries(programs)) writeFileSync(path.join(dir, name), `#!/bin/bash\n${script}\n`, { mode: 0o755 });
    const other = new RealRuntime();
    const env = { ...runtime.environment!, PATH: without.length > 0 ? dir : `${dir}:${runtime.environment!.PATH}` };
    await other.start({ tempDir: p.dirs.tmp, environment: env });
    try {
      return await trySandbox(p.dirs, other.runSandboxed.bind(other), { env });
    } finally {
      await other.stop();
    }
  };

  it("says that Bubblewrap isn't installed, and how to get it", async () => {
    expect(await broken({}, ["bwrap"])).toMatchObject({ supported: false, reason: expect.stringMatching(/^Bubblewrap.*isn't installed$/), fix: expect.stringMatching(/bubblewrap/) });
  });
  it("says that slirp4netns or iptables is missing", async () => {
    expect(await broken({}, ["slirp4netns"])).toMatchObject({ supported: false, reason: expect.stringMatching(/^`slirp4netns`.*isn't installed$/) });
    expect(await broken({}, ["iptables"])).toMatchObject({ supported: false, reason: expect.stringMatching(/^`iptables`.*isn't installed$/) });
  });
  it("says that the system doesn't allow it (Ubuntu's AppArmor)", async () => {
    const denied = 'case "$1" in --version) exec /usr/bin/bwrap --version;; esac; echo "bwrap: setting up uid map: Permission denied" >&2; exit 1';
    expect(await broken({ bwrap: denied })).toMatchObject({ supported: false, reason: expect.stringMatching(/doesn't let programs make sandboxes/), fix: expect.stringMatching(/profile aria-copilot-runtime "\/[^"]*copilot-runtime"/) });
  });
  it("doesn't count a sandbox that lets things out", async () => {
    // Bubblewrap that runs the command without any of it.
    const open = 'case "$1" in --version) exec /usr/bin/bwrap --version;; esac; while [ $# -gt 0 ] && [ "$1" != -- ]; do [ "$1" = --chdir ] && cd "$2"; shift; done; shift; exec "$@"';
    const said = await broken({ bwrap: open });
    expect(said.supported).toBe(false);
  });
});
