/** The try itself, as root on the server (run.sh): install, then after the machine started again, then updating it, then taking it away. */
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import console from "node:console";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import process from "node:process";
import { setTimeout } from "node:timers";
import { stripVTControlCharacters } from "node:util";

const [part, version, next, last] = process.argv.slice(2);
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

/** Two networks, each a cable between this machine and a namespace: the one the phone is on, and one ARIA isn't told to answer on. */
function network() {
  for (const [who, card, net] of [["phone", "lan0", "10.77.0"], ["stranger", "lan1", "10.78.0"]]) {
    if (!existsSync(`/run/netns/${who}`)) run("ip", ["netns", "add", who]);
    run("sh", ["-c", `ip link show ${card} 2>/dev/null || ip link add ${card} type veth peer name ${who}0 netns ${who}`]);
    run("ip", ["address", "replace", `${net}.1/24`, "dev", card]);
    run("ip", ["link", "set", card, "up"]);
    run("ip", ["netns", "exec", who, "ip", "address", "replace", `${net}.2/24`, "dev", `${who}0`]);
    run("ip", ["netns", "exec", who, "ip", "link", "set", `${who}0`, "up"]);
  }
  // As a container does, or a neighbour who knows a little: what's for ARIA goes to this machine's other card.
  run("ip", ["netns", "exec", "stranger", "ip", "route", "replace", "10.77.0.1", "via", "10.78.0.1"]);
}
const address = `https://10.77.0.1:${port}`;
const node = process.execPath;
const from = (who) => (route, body, token) => JSON.parse(run("ip", ["netns", "exec", who, node, "/try/phone.mjs", address, route, JSON.stringify(body ?? {}), ...(token ? [token] : [])]));
const [phone, stranger] = [from("phone"), from("stranger")];
const call = (action, token, input) => phone(`/api/call/${action}`, { input }, token);
/** Whether a program of a user of this machine gets an answer. */
const here = (user) => JSON.parse(run("runuser", ["--user", user, "--", node, "/try/phone.mjs", address, "/"], { cwd: "/" }));

/** Adds the phone from the terminal, and gives what it said and the phone's token. */
async function letIn(access, more = []) {
  let request;
  const said = await talk("devices add", answers([
    [/type this code there: (\S{4}-\S{4})/, (text) => {
      const code = /type this code there: (\S{4}-\S{4})/.exec(text)[1];
      request = phone("/api/pair", { code, name: "Pixel 8", timeZone: "Europe/Brussels" });
      assert.equal(request.ok, true, `${code}: ${JSON.stringify(request)}\n${text}`);
      return undefined;
    }],
    [/four digits: {2}\d{4}[\s\S]*\[n\] no: $/, (text) => (/four digits: {2}(\d{4})/.exec(text)[1] === request.digits ? access : "n")],
    ...more,
  ]));
  return { said, token: phone("/api/claim", { request: request.request }).token };
}

if (part === "install") {
  network();
  step(`installing ARIA ${version}`);
  // As the README says it: from the folder the download was unpacked in.
  assert.match(run("./download/install.sh", ["--help"], { cwd: "/" }), /install\.sh --uninstall/);
  const said = run("./install.sh", [], { cwd: "/download" });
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
  // Linux takes what's for that address on every card. ARIA says nothing to who comes by another.
  assert.deepEqual(stranger("/"), { failed: "ECONNRESET" });

  step("a phone is let in from the terminal, to look only");
  const { said: adding, token } = await letIn("l", [[/timesheet\? \[Y\/n\] $/, ""]]);
  assert.match(adding, /Pixel 8 is added, to look only/);
  assert.match(adding, /ARIA lives in Europe\/Brussels now/);
  assert.ok(adding.includes("\u001b[97;40m"));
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
} else if (part === "update") {
  assert.ok(inContainer, "This has a machine take github.com for itself.");
  const arch = process.arch;
  const opt = `/opt/${name}`;
  const data = `/var/lib/${name}/data`;
  const releases = "/var/tmp/releases";
  /** A release of what was built, as the folder it was unpacked to or changed. */
  const publish = (which, change) => {
    const folder = `ARIA-Server-${which}-linux-${arch}`;
    mkdirSync(`${releases}/${which}`, { recursive: true });
    if (!change) return copyFileSync(`/builds/${folder}.tar.gz`, `${releases}/${which}/${folder}.tar.gz`);
    run("cp", ["-R", `/builds/${folder}`, "/var/tmp/"]);
    change(`/var/tmp/${folder}`);
    run("tar", ["-czf", `${releases}/${which}/${folder}.tar.gz`, "-C", "/var/tmp", folder]);
  };

  step("this machine takes github.com for itself");
  mkdirSync("/var/tmp/github", { recursive: true });
  const openssl = (...args) => run("openssl", args, { cwd: "/var/tmp/github" });
  openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Made-up GitHub", "-keyout", "ca.key", "-out", "ca.pem", "-addext", "basicConstraints=critical,CA:TRUE");
  writeFileSync("/var/tmp/github/names", "subjectAltName=DNS:github.com,DNS:api.github.com,DNS:release-assets.githubusercontent.com\n");
  openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=github.com", "-keyout", "key.pem", "-out", "cert.csr");
  openssl("x509", "-req", "-in", "cert.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-days", "2", "-extfile", "names", "-out", "cert.pem");
  const debian = existsSync("/usr/local/share/ca-certificates");
  copyFileSync("/var/tmp/github/ca.pem", debian ? "/usr/local/share/ca-certificates/made-up.crt" : "/etc/pki/ca-trust/source/anchors/made-up.pem");
  run(debian ? "update-ca-certificates" : "update-ca-trust", []);
  appendFileSync("/etc/hosts", "127.0.0.1 github.com api.github.com release-assets.githubusercontent.com\n");
  // ARIA's own Node has a list of its own, and a version made to fail doesn't have to be waited for that long.
  copyFileSync("/var/tmp/github/ca.pem", `/etc/${name}/made-up.pem`);
  appendFileSync(`/etc/${name}/aria.env`, `NODE_EXTRA_CA_CERTS=/etc/${name}/made-up.pem\nARIA_UPDATE_START=45\nARIA_UPDATE_STAY=4\n`);
  run("chmod", ["0644", `/etc/${name}/made-up.pem`]);
  publish(next);
  const github = childProcess.spawn(node, ["/try/github.mjs", releases, "/var/tmp/github"], { stdio: ["ignore", "pipe", "inherit"] });
  const asked = [];
  await new Promise((resolve) => github.stdout.on("data", (text) => (asked.push(...String(text).trim().split("\n")), resolve())));
  network();
  run("systemctl", ["start", name]);

  step("a phone with full control updates it, with the PIN");
  const { token } = await letIn("f");
  // It looks for its networks every half a minute.
  const state = async (is, tries = 90) => {
    let now;
    for (; tries > 0; tries--) {
      try {
        now = call("getState", token);
      } catch {
        // It's just being replaced.
      }
      if (now?.ok && is(now.value)) return now.value;
      await sleep(1_000);
    }
    throw new Error(`That doesn't come: ${JSON.stringify({ ...now?.value, timeline: undefined })?.slice(0, 1_500)}\n${run("journalctl", ["--unit", name, "--unit", `${name}-update`, "--no-pager", "--output", "cat", "--lines", "60"])}`);
  };
  const { value: found } = call("checkForUpdates", token);
  assert.equal(found.status, "available", JSON.stringify(found));
  assert.equal(found.update.version, next);
  assert.equal(call("installUpdate", token).refused, "pin");
  assert.equal(phone("/api/pin", { pin: "246810" }, token).answer, "right");
  assert.equal(call("installUpdate", token).ok, true);
  const after = await state((now) => {
    assert.notEqual(now.updateStatus.phase, "failed", now.updateStatus.reason);
    return now.appVersion === next;
  });
  assert.equal(after.pc.timeZone.name, "Europe/Brussels");
  assert.equal(after.policy.sandbox.supported, true);
  assert.equal(after.updateStatus.phase, "idle");
  const settled = async () => {
    for (let tries = 0; tries < 60 && (existsSync(`${opt}/underway`) || show(`${name}-update`, "ActiveState") === "activating"); tries++) await sleep(500);
    assert.equal(existsSync(`${opt}/underway`), false);
    assert.equal(existsSync(`${data}/before-update`), false);
  };
  await settled();
  assert.equal(readFileSync(`${opt}/bin/aria-update`, "utf8"), readFileSync(`${opt}/${next}/bin/aria-update`, "utf8"));
  assert.ok(existsSync(`${opt}/${version}`), "the one before stays, to go back to");
  assert.match(aria("status"), new RegExp(`${next.replaceAll(".", "\\.")}, runs since`));
  assert.ok(asked.includes("github.com/RobbieDemaegdt/aria/releases/download/v" + next + "/SHA256SUMS"));

  step("one that doesn't run is taken back, with the database it had changed");
  const broken = (folder) => {
    renameSync(`${folder}/app/service.mjs`, `${folder}/app/real.mjs`);
    writeFileSync(`${folder}/app/service.mjs`, `import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.env.STATE_DIRECTORY + "/data/aria.db");
db.exec("PRAGMA user_version = 9999; DROP TABLE settings;");
db.close();
console.error("ARIA couldn't start: it's made to fail.");
process.exit(1);
`);
  };
  publish(last, broken);
  assert.equal(call("checkForUpdates", token).value.update.version, last);
  // It started again, so the PIN counts anew.
  assert.equal(phone("/api/pin", { pin: "246810" }, token).answer, "right");
  assert.equal(call("installUpdate", token).ok, true);
  const back = await state((now) => now.updateStatus.phase === "failed");
  assert.equal(back.appVersion, next);
  assert.equal(back.updateStatus.version, last);
  assert.match(back.updateStatus.reason, /went back to the version before.*it's made to fail/);
  assert.equal(back.pc.timeZone.name, "Europe/Brussels");
  await settled();
  assert.equal(existsSync(`${opt}/${last}`), false);
  console.log(back.updateStatus.reason);

  step("the power goes in the middle of it: the next start puts it right");
  run("systemctl", ["stop", name]);
  run("cp", ["-R", `/var/tmp/ARIA-Server-${last}-linux-${arch}`, `${opt}/${last}`]);
  run("runuser", ["--user", name, "--", "sh", "-c", `cd ${data} && mkdir before-update && cp aria.db before-update/`], { cwd: "/" });
  run("ln", ["-sfn", last, `${opt}/current`]);
  writeFileSync(`${opt}/underway`, `${next} ${last}\n`);
  // As the machine starts them.
  run("systemctl", ["restart", `${name}-update.path`]);
  run("systemctl", ["start", "--no-block", name]);
  assert.equal((await state((now) => now.updateStatus.phase === "failed")).appVersion, next);
  await settled();

  step("what ARIA or a task could make up isn't installed");
  const note = (text) => run("runuser", ["--user", name, "--", "sh", "-c", `printf '%s' '${text}' > ${data}/update/request`], { cwd: "/" });
  const current = run("readlink", [`${opt}/current`]);
  for (const text of [version, "99.0.0", "../../tmp/x", `${last}; id`, "98.0.0-beta.9", ""]) {
    note(text);
    for (let tries = 0; tries < 40 && existsSync(`${data}/update/request`); tries++) await sleep(250);
    await settled();
  }
  // A file of its own in the place of the download.
  run("runuser", ["--user", name, "--", "sh", "-c", `cd ${data}/update && ln -sf /etc/${name}/aria.env ARIA-Server-${last}-linux-${arch}.tar.gz`], { cwd: "/" });
  note(last);
  await sleep(3_000);
  await settled();
  assert.equal(run("readlink", [`${opt}/current`]), current);
  assert.equal(show(name, "ActiveState"), "active");
  const journal = run("journalctl", ["--unit", `${name}-update`, "--no-pager", "--output", "cat", "--lines", "40"]);
  for (const code of [10, 11, 13]) assert.match(journal, new RegExp(`Not updated to .* \\(${code}\\)`));
  run("rm", ["-f", `${data}/update/result`]);

  step("it says at the terminal why not: other checksums, and a program that isn't there");
  run("rm", ["-rf", `${releases}/${last}`]);
  publish(last);
  writeFileSync(`${releases}/${last}/other-checksums`, "");
  const refused = (why) => assert.match(run(`/usr/local/bin/${name}`, ["update"], { fails: true }).replace(/\s+/g, " "), why);
  refused(/Not updated to .* The download isn't what GitHub has/);
  rmSync(`${releases}/${last}/other-checksums`);
  const slirp = run("sh", ["-c", "command -v slirp4netns"]).trim();
  renameSync(slirp, `${slirp}.away`);
  refused(/needs something the server doesn't have yet\. Missing, and needed: slirp4netns.*sudo (?:apt-get|dnf) install slirp4netns/);
  renameSync(`${slirp}.away`, slirp);

  step("and then it does it");
  const done = aria("update");
  assert.match(done, new RegExp(`${last.replaceAll(".", "\\.")} runs\\.`));
  assert.match(aria("update"), /is the newest/);
  assert.equal(existsSync(`${opt}/${version}`), false, "only the one before is kept");
  assert.ok(existsSync(`${opt}/${next}`));
  github.kill();
} else if (part === "leave") {
  step("installing it again keeps everything");
  const before = readFileSync([`/etc/${name}/aria-key.cred`, `/etc/${name}/secret.key`].find(existsSync), "utf8");
  run("/download/install.sh", []);
  assert.equal(readFileSync([`/etc/${name}/aria-key.cred`, `/etc/${name}/secret.key`].find(existsSync), "utf8"), before);
  assert.match(aria("timezone"), /Europe\/Brussels/);

  const stable = `/builds/ARIA-Server-99.0.0-linux-${process.arch}/install.sh`;
  if (name === "aria-preview" && existsSync(stable)) {
    step("ARIA and ARIA Preview are two services next to each other");
    run(stable, []);
    const both = () => ["aria", name].map((service) => [show(service, "ActiveState"), show(service, "User")].join(" "));
    assert.deepEqual(both(), ["active aria", `active ${name}`]);
    assert.match(run("/usr/local/bin/aria", ["status"]), /^ARIA {2,}99\.0\.0, /);
    assert.match(aria("status"), new RegExp(`^ARIA Preview {2}${version.replaceAll(".", "\\.")}, `));
    // Not each other's: another user, whose folder nobody else can open.
    assert.match(run("runuser", ["--user", "aria", "--", "ls", `/var/lib/${name}`], { fails: true, cwd: "/" }), /Permission denied/);
    run("/usr/local/bin/aria", ["uninstall", "--data"]);
    assert.equal(show(name, "ActiveState"), "active");
    assert.match(aria("timezone"), /Europe\/Brussels/);
  }

  step("taking it away leaves your data, and with --data nothing");
  aria("uninstall");
  for (const gone of [`/opt/${name}`, `/usr/local/bin/${name}`, `/etc/systemd/system/${name}.service`, `/etc/systemd/system/${name}-update.path`, `/etc/systemd/system/${name}-update.service`, `/etc/apparmor.d/${name}-service`]) assert.equal(existsSync(gone), false, gone);
  assert.equal(show(`${name}-update.path`, "ActiveState"), "inactive");
  assert.ok(existsSync(`/var/lib/${name}/data/aria.db`));
  run("/download/install.sh", []);
  assert.match(aria("timezone"), /Europe\/Brussels/);
  aria("uninstall", "--data");
  for (const gone of [`/var/lib/${name}`, `/etc/${name}`]) assert.equal(existsSync(gone), false, gone);
  assert.ok(!readFileSync("/etc/passwd", "utf8").includes(`\n${name}:`));
  console.log("All of it works.");
}
