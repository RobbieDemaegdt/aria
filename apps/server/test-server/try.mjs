/** The try itself, as root on the server (run.sh): install, then after the machine started again, then taking it away. */
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import console from "node:console";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import process from "node:process";
import { setTimeout } from "node:timers";
import { stripVTControlCharacters } from "node:util";

const [part, version] = process.argv.slice(2);
const name = version.includes("-") ? "aria-preview" : "aria";
const port = name === "aria" ? 47800 : 47801;
const inContainer = existsSync("/.dockerenv");
const step = (text) => console.log(`== ${text}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs a program and gives what it said. */
function run(program, args, { fails = false, ...options } = {}) {
  const done = childProcess.spawnSync(program, args, { encoding: "utf8", timeout: 180_000, ...options });
  const said = `${done.stdout ?? ""}${done.stderr ?? ""}`;
  if ((done.status !== 0) !== fails) throw new Error(`${program} ${args.join(" ")} ended with ${done.status ?? done.signal ?? done.error}:\n${said}`);
  return said;
}
const aria = (...args) => run(`/usr/local/bin/${name}`, args);
const show = (unit, what) => run("systemctl", ["show", unit, "--property", what, "--value"]).trim();

/** The command in a terminal, where what it asks is answered as it comes. */
function talk(args, answer, env = {}) {
  return new Promise((resolve, reject) => {
    const child = childProcess.spawn("script", ["--quiet", "--return", "--command", `/usr/local/bin/${name} ${args}`, "/dev/null"], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...env, TERM: "xterm" } });
    let said = "";
    let busy = Promise.resolve();
    child.stdout.on("data", (chunk) => {
      said += chunk;
      busy = busy.then(async () => {
        // Without what only moves the cursor.
        const next = await answer(stripVTControlCharacters(said).replaceAll("\r", ""));
        if (next !== undefined) child.stdin.write(`${next}\r`);
      }).catch((error) => {
        child.kill();
        reject(error);
      });
    });
    child.on("exit", (code) => (code === 0 ? resolve(said) : reject(new Error(`${name} ${args} ended with ${code}:\n${said}`))));
    setTimeout(() => reject(new Error(`${name} ${args} doesn't end:\n${said}`)), 30_000).unref();
  });
}
/** Answers each question once, when it's there. */
const answers = (list) => {
  const left = [...list];
  return async (said) => {
    const [question, reply] = left[0] ?? [];
    if (!question?.test(said)) return undefined;
    left.shift();
    return typeof reply === "function" ? reply(said) : reply;
  };
};

/** The network a phone is on: a cable between this machine and a namespace. */
function network() {
  if (!existsSync("/run/netns/phone")) run("ip", ["netns", "add", "phone"]);
  run("sh", ["-c", "ip link show lan0 2>/dev/null || ip link add lan0 type veth peer name phone0 netns phone"]);
  run("ip", ["address", "replace", "10.77.0.1/24", "dev", "lan0"]);
  run("ip", ["link", "set", "lan0", "up"]);
  run("ip", ["netns", "exec", "phone", "ip", "address", "replace", "10.77.0.2/24", "dev", "phone0"]);
  run("ip", ["netns", "exec", "phone", "ip", "link", "set", "phone0", "up"]);
}
const address = `https://10.77.0.1:${port}`;
const node = process.execPath;
const phone = (route, body, token) => JSON.parse(run("ip", ["netns", "exec", "phone", node, "/try/phone.mjs", address, route, JSON.stringify(body ?? {}), ...(token ? [token] : [])]));
const call = (action, token, input) => phone(`/api/call/${action}`, { input }, token);
/** Whether a program of a user of this machine gets an answer. */
const here = (user) => JSON.parse(run("runuser", ["--user", user, "--", node, "/try/phone.mjs", address, "/"], { cwd: "/" }));

if (part === "install") {
  network();
  step(`installing ARIA ${version}`);
  const said = run("/download/install.sh", []);
  assert.match(said, /Installing ARIA/);
  assert.equal(show(name, "ActiveState"), "active");
  assert.equal(show(name, "User"), name);
  assert.ok(!said.includes("has no key"), said);
  console.log(said.split("\n").filter((line) => /^(ARIA|Sandbox|GitHub|Copilot|Devices)/.test(line)).join("\n"));

  step("its files are its own, and its program is root's");
  const at = (file) => `${(statSync(file).mode & 0o777).toString(8)} ${statSync(file).uid === 0 ? "root" : "its own"}`;
  assert.equal(at(`/var/lib/${name}`), "700 its own");
  assert.equal(at(`/var/lib/${name}/data/aria.db`), "600 its own");
  assert.equal(at(`/run/${name}`), "700 its own");
  assert.equal(at(`/opt/${name}/current/app/service.mjs`), "644 root");
  const key = [`/etc/${name}/aria-key.cred`, `/etc/${name}/secret.key`].filter(existsSync);
  assert.equal(key.length, 1);
  assert.equal(at(key[0]), "600 root");
  console.log(`its key: ${key[0]}`);

  step("a task has its sandbox under systemd");
  const doctor = aria("doctor");
  const sandbox = doctor.split("\n").find((line) => line.includes("Task sandbox"));
  console.log(sandbox);
  assert.match(sandbox, /^✓/);

  step("it signs in as ARIA's own user, in a terminal of its own");
  // GitHub CLI's part, played by a script: who it runs as, what it's given, and that you can answer it.
  writeFileSync("/usr/local/bin/gh", '#!/bin/sh\n[ "$1" = --version ] && exec echo "gh version 0"\n[ "$1 $2" = "auth login" ] || exit 1\necho "as $(id -un) in $HOME, token ${GH_TOKEN-none}, on $(tty)"\nprintf "Press Enter "\nread -r answer\necho "got <$answer>"\n', { mode: 0o755 });
  const signed = await talk("sign-in", answers([[/Press Enter $/, "hello"]]), { GH_TOKEN: "of-this-terminal" });
  run("rm", ["/usr/local/bin/gh"]);
  assert.match(signed, new RegExp(`as ${name} in /var/lib/${name}, token none, on /dev/pts/`));
  assert.match(signed, /got <hello>/);
  assert.match(signed, /Copilot wants a sign-in of its own/);

  assert.equal(at(`/opt/${name}/current/bin/node`), "750 root");

  step("nobody but root and ARIA opens its door");
  if (run("getent", ["passwd", "sam"], { fails: !readFileSync("/etc/passwd", "utf8").includes("\nsam:") }) === "") run("useradd", ["--create-home", "sam"]);
  assert.match(run("runuser", ["--user", "sam", "--", `/usr/local/bin/${name}`, "status"], { fails: true, cwd: "/" }), /needs sudo/);
  assert.match(run("runuser", ["--user", "sam", "--", "cat", key[0]], { fails: true, cwd: "/" }), /Permission denied/);

  step("nothing answers until you choose a network");
  assert.deepEqual(phone("/"), { failed: "ECONNREFUSED" });
  await talk("devices on", answers([
    [/lan0 \(10\.77\.0\.1\)[\s\S]*\[1\]: $/, (said) => /(\d+) {2}lan0/.exec(said)[1]],
    [/none: $/, "246810"],
    [/Once more: $/, "246810"],
  ])).then((said) => {
    assert.match(said, /Your devices reach ARIA at https:\/\/10\.77\.0\.1/);
    assert.ok(!said.includes("246810"));
  });
  aria("certificate", "/tmp/aria-ca.crt");
  assert.deepEqual(phone("/"), { status: 200, aria: true });

  step("a phone is let in from the terminal, to look only");
  let request;
  const adding = await talk("devices add", answers([
    [/type this code there: (\S{4}-\S{4})/, (said) => {
      const code = /type this code there: (\S{4}-\S{4})/.exec(said)[1];
      request = phone("/api/pair", { code, name: "Pixel 8", timeZone: "Europe/Brussels" });
      assert.equal(request.ok, true, `${code}: ${JSON.stringify(request)}\n${said}`);
      return undefined;
    }],
    [/four digits: {2}\d{4}[\s\S]*\[n\] no: $/, (said) => (/four digits: {2}(\d{4})/.exec(said)[1] === request.digits ? "l" : "n")],
    [/timesheet\? \[Y\/n\] $/, ""],
  ]));
  assert.match(adding, /Pixel 8 is added, to look only/);
  assert.match(adding, /ARIA lives in Europe\/Brussels now/);
  assert.ok(adding.includes("\u001b[97;40m"));
  const { token } = phone("/api/claim", { request: request.request });
  writeFileSync("/var/tmp/phone-token", token, { mode: 0o600 });
  assert.equal(call("getState", token).ok, true);
  assert.equal(call("sendMessage", token, { text: "hello" }).refused, "look");

  step("somebody at this machine gets the page, and ARIA's own user, whom a task is, doesn't");
  assert.deepEqual(here("sam"), { status: 200, aria: true });
  assert.ok(here(name).failed);
} else if (part === "restart") {
  const started = show(name, "ActiveEnterTimestampMonotonic");
  if (!inContainer) run("systemctl", ["restart", name]);
  network();
  step("with nobody signed in, ARIA is there, and knows the phone");
  assert.equal(show(name, "ActiveState"), "active");
  assert.ok(started);
  const token = readFileSync("/var/tmp/phone-token", "utf8");
  run("sh", ["-c", `test -e /tmp/aria-ca.crt || /usr/local/bin/${name} certificate /tmp/aria-ca.crt`]);
  // The phone's cable was plugged in after ARIA started: it looks every half a minute.
  let state;
  for (let tries = 0; tries < 45 && !state?.ok; tries++) {
    state = call("getState", token);
    if (!state.ok) await sleep(1_000);
  }
  assert.equal(state.ok, true, JSON.stringify(state));
  assert.deepEqual(state.value.pc.timeZone, { name: "Europe/Brussels", chosen: true });
  assert.equal(state.value.policy.sandbox.supported, true);

  step("the phone gets full control from the terminal, and is removed");
  aria("devices", "access", "Pixel 8", "full");
  assert.equal(call("dismissInterrupted", token).ok, true);
  assert.equal(call("setLanAccess", token, { enabled: false }).refused, "pc");
  console.log(aria("devices").trim());
  aria("devices", "remove", "1");
  assert.equal(call("getState", token).refused, "unpaired");

  step("it comes back when it's killed, and stops in order");
  const pid = show(name, "MainPID");
  run("kill", ["-KILL", pid]);
  // Both in one look: between two, the one that was killed can still count as active.
  const now = () => Object.fromEntries(run("systemctl", ["show", name, "--property", "ActiveState,MainPID"]).trim().split("\n").map((line) => line.split("=")));
  const back = () => {
    const { ActiveState, MainPID } = now();
    return ActiveState === "active" && !["0", pid].includes(MainPID);
  };
  for (let tries = 0; tries < 60 && !back(); tries++) await sleep(500);
  assert.ok(back(), JSON.stringify(now()));
  assert.match(aria("status"), /^ARIA/);
  run("systemctl", ["stop", name]);
  assert.equal(show(name, "Result"), "success");
  assert.match(run(`/usr/local/bin/${name}`, ["status"], { fails: true }), /isn't running/);
} else if (part === "leave") {
  step("installing it again keeps everything");
  const before = readFileSync([`/etc/${name}/aria-key.cred`, `/etc/${name}/secret.key`].find(existsSync), "utf8");
  run("/download/install.sh", []);
  assert.equal(readFileSync([`/etc/${name}/aria-key.cred`, `/etc/${name}/secret.key`].find(existsSync), "utf8"), before);
  assert.match(aria("timezone"), /Europe\/Brussels/);

  step("taking it away leaves your data, and with --data nothing");
  aria("uninstall");
  for (const gone of [`/opt/${name}`, `/usr/local/bin/${name}`, `/etc/systemd/system/${name}.service`, `/etc/apparmor.d/${name}-service`]) assert.equal(existsSync(gone), false, gone);
  assert.ok(existsSync(`/var/lib/${name}/data/aria.db`));
  run("/download/install.sh", []);
  assert.match(aria("timezone"), /Europe\/Brussels/);
  aria("uninstall", "--data");
  for (const gone of [`/var/lib/${name}`, `/etc/${name}`]) assert.equal(existsSync(gone), false, gone);
  assert.ok(!readFileSync("/etc/passwd", "utf8").includes(`\n${name}:`));
  console.log("All of it works.");
}
