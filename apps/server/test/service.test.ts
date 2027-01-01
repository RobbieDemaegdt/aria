/**
 * The whole service with its command (docs/linux-plan.md, Phase F), in plain Node: a scripted runtime, a control socket in a temporary
 * folder, a phone over real HTTPS on this PC's loopback, and a terminal that plays your part. With systemd it's tried in test-server/.
 */
import { randomUUID, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { FakeRuntime, newKey, type PcAddress } from "@aria/core";
import { readAppLink } from "@aria/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VERSION } from "../src/build.ts";
import { explain, perform, type Cli } from "../src/cli/main.ts";
import { Usage } from "../src/cli/devices.ts";
import { plain, Stopped } from "../src/cli/terminal.ts";
import { control } from "../src/control.ts";
import { serviceIdentity } from "../src/places.ts";
import { createService, plainFetch, type Service } from "../src/service.ts";

// systemd, its folders' modes and a socket in the file system are Linux'.
const onLinux = describe.runIf(process.platform === "linux");

const temps: string[] = [];
const running: Service[] = [];
const mask = process.umask();
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.stop()));
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  process.umask(mask);
  delete process.env.TZ;
});

function machine() {
  const base = mkdtempSync(path.join(os.tmpdir(), "aria-server-"));
  temps.push(base);
  const at = { state: path.join(base, "state"), run: path.join(base, "run"), credentials: path.join(base, "credentials"), web: path.join(base, "web") };
  for (const dir of [at.credentials, at.web]) mkdirSync(dir);
  writeFileSync(path.join(at.credentials, "aria-key"), `${newKey().toString("base64")}\n`);
  writeFileSync(path.join(at.web, "web.html"), '<html lang="en"><title>ARIA</title></html>');
  const networks: PcAddress[] = [{ address: "127.0.0.1", adapter: "wg0" }];
  const runtime = new FakeRuntime();
  const make = (env: NodeJS.ProcessEnv = {}) =>
    createService({
      env: { STATE_DIRECTORY: at.state, RUNTIME_DIRECTORY: at.run, CREDENTIALS_DIRECTORY: at.credentials, ARIA_TEST_RUN: "1", ...env },
      webRoot: at.web,
      scripted: runtime,
      lan: { addresses: () => networks, allowOwnAddress: true, port: 0 },
    });
  const start = async (env?: NodeJS.ProcessEnv) => {
    const service = make(env);
    await service.start();
    running.push(service);
    return service;
  };
  const socket = path.join(at.run, "control.sock");

  /** You at the terminal: what you answer, in turn, and what was said. */
  const terminal = (answers: Array<string | (() => string | Promise<string>)> = [], over: Partial<Cli> = {}) => {
    const said: string[] = [];
    const answer = async (question: string) => {
      said.push(question);
      const next = answers.shift();
      if (next === undefined) throw new Error(`Nobody answers: ${question}`);
      return typeof next === "string" ? next : next();
    };
    const cli: Cli = {
      command: "aria",
      productName: "ARIA",
      ...control(socket),
      io: { say: (text = "") => void said.push(plain(text)), draw: (text) => void said.push(text), ask: answer, askHidden: answer, interactive: true },
      run: async () => undefined,
      hand: async () => 0,
      wait: { moment: () => new Promise((resolve) => setTimeout(resolve, 10)), stopped: () => ({ now: () => false, end: () => undefined }) },
      user: () => ({ name: "aria", uid: 990, home: "/var/lib/aria" }),
      underway: () => false,
      ...over,
    };
    return { cli, said, text: () => said.join("\n"), aria: (...args: string[]) => perform(cli, args) };
  };
  return { ...at, base, runtime, networks, start, make, socket, terminal };
}

/** A phone that scanned or typed the code. */
function phone(address: string) {
  const { hostname, port } = new URL(address);
  return async (where: string, body: unknown, token?: string): Promise<Record<string, unknown>> => {
    const text = JSON.stringify(body);
    const res = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      const headers = { "content-type": "application/json", "x-aria-call": randomUUID(), "x-aria-page": "page-0001", ...(token ? { authorization: `Bearer ${token}` } : {}) };
      // The certificate is looked at in its own test, and in packages/core.
      const req = https.request({ hostname, port, path: where, method: "POST", rejectUnauthorized: false, agent: false, headers }, resolve);
      req.on("error", reject);
      req.end(text);
    });
    let said = "";
    for await (const chunk of res) said += String(chunk);
    return JSON.parse(said) as Record<string, unknown>;
  };
}

onLinux("the service", () => {
  it("keeps its files to itself, answers on its socket, and is gone after it stops", async () => {
    const { start, state, socket, terminal, base } = machine();
    const service = await start();
    const mode = (file: string) => (statSync(file).mode & 0o777).toString(8);
    expect(mode(path.join(state, "data"))).toBe("700");
    expect(mode(path.join(state, "data", "aria.db"))).toBe("600");
    expect(mode(path.dirname(socket))).toBe("700");
    expect(mode(socket)).toBe("600");
    const { aria, text } = terminal();
    await aria("status");
    expect(text()).toMatch(/^ARIA +0\.0\.0-dev, runs since /);
    expect(text()).toContain("ready (fake-light)");
    expect(text()).toContain("off (sudo aria devices on)");
    running.splice(0);
    await service.stop();
    expect(existsSync(socket)).toBe(false);
    const error = await aria("status").catch((e: unknown) => e);
    expect(explain(error, "aria")).toContain("ARIA isn't running. Start it: sudo systemctl start aria");
    // Nothing of a development run is left in there.
    expect(existsSync(path.join(base, "state", "data", "development.key"))).toBe(false);
  });

  it("takes the place of a socket that was left behind, and never that of an ARIA that runs", async () => {
    const { start, make, run, socket } = machine();
    mkdirSync(run, { mode: 0o700 });
    // As a killed one leaves it.
    const left = createServer();
    await new Promise<void>((resolve) => left.listen(`${socket}.x`, resolve));
    const { renameSync } = await import("node:fs");
    renameSync(`${socket}.x`, socket);
    await new Promise<void>((resolve) => left.close(() => resolve()));
    expect(existsSync(socket)).toBe(true);
    await start();
    expect((await control(socket).about()).ready).toBe(true);
    await expect(make().start()).rejects.toThrow("Another ARIA runs here already");
    expect((await control(socket).about()).ready).toBe(true);
  });

  it("says no to what it doesn't know", async () => {
    const { start, socket } = machine();
    await start();
    const { api } = control(socket);
    await expect(api.setTimeZone({ timeZone: "Mars/Olympus" })).rejects.toThrow("isn't a time zone");
    await expect(api.openExternal("https://example.com")).rejects.toThrow("no screen");
    await expect(api.setLanPin({ pin: "12" })).rejects.toThrow();
    await expect(api.savePastedAttachment!({ dataBase64: "x".repeat(2 * 1024 * 1024), mimeType: "image/png" })).rejects.toThrow();
  });

  it("runs without its key, keeps nothing then, and says so", async () => {
    const { start, credentials, terminal } = machine();
    writeFileSync(path.join(credentials, "aria-key"), "not a key\n");
    await start();
    const { aria, cli, text } = terminal(["1"]);
    await aria("status");
    expect(text()).toMatch(/^Keys +ARIA has no key/m);
    await expect(aria("devices", "on", "wg0")).rejects.toThrow("has no key on this server");
    await expect(cli.api.setPhonePushSecrets({ ntfyToken: "x" })).rejects.toThrow("Run the installer again");
  });
});

describe("requests without Chromium", () => {
  it("bring a redirect back instead of following it, and keep no cookies", async () => {
    const met: Array<{ url: string | undefined; cookie: string | undefined }> = [];
    const server = http.createServer((req, res) => {
      met.push({ url: req.url, cookie: req.headers.cookie });
      res.writeHead(302, { location: "/elsewhere", "set-cookie": "a=b" }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const path of ["/one", "/two"]) {
      const answer = await plainFetch(`${base}${path}`, { headers: { authorization: "Bearer x" } });
      expect(answer.status).toBe(302);
      expect(answer.headers.get("location")).toBe("/elsewhere");
    }
    expect(met).toEqual([{ url: "/one", cookie: undefined }, { url: "/two", cookie: undefined }]);
    server.close();
  });
});

onLinux("the aria command", () => {
  it("lets a phone in from the terminal, limits it, and removes it", async () => {
    const { start, terminal } = machine();
    const service = await start();
    // The first network, and a PIN: too short, typed differently the second time, and right.
    const you = terminal(["1", "12", "246810", "246811", "246810", "246810"]);
    await you.aria("devices", "on");
    expect(you.text()).toContain("  1  wg0 (your VPN, 127.0.0.1)");
    expect(you.text()).toMatch(/Your devices reach ARIA at https:\/\/127\.0\.0\.1:\d+/);
    expect(you.text()).toContain("Those weren't the same.");
    expect(service.host.lan.state()).toMatchObject({ enabled: true, hasPin: true });
    expect(you.text()).not.toContain("246810");

    const ask = phone(service.host.lan.state().addresses[0]!);
    let claim = "";
    // The phone comes once the code is on the screen, and you compare what it shows.
    const adding = terminal([
      async () => {
        expect(adding.text()).toContain(`these four digits:  ${digits}`);
        return "what?";
      },
      "l",
      "y",
    ]);
    let digits = "";
    adding.cli.wait.moment = async () => {
      if (claim) return;
      const { pairing } = service.host.lan.state();
      expect(adding.text()).toContain(pairing!.shortCode);
      // For ARIA's app on a laptop: a link that says which server it is, and the same to compare by hand.
      const appLink = readAppLink(/paste this link there: (\S+)/.exec(adding.text())![1]!)!;
      expect(appLink.fingerprint).toMatch(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
      expect(adding.text()).toContain(`It has to be ${appLink.fingerprint}`);
      const asked = await ask("/api/pair", { code: pairing!.shortCode, name: "Pixel \u001b[31m8", timeZone: "Asia/Tokyo" });
      claim = asked.request as string;
      digits = asked.digits as string;
    };
    await adding.aria("devices", "add");
    expect(adding.text()).toContain("Pixel [31m8 is added, to look only.");
    expect(adding.text()).toContain("ARIA lives in Asia/Tokyo now.");
    expect(service.host.engine.getState().pc?.timeZone).toEqual({ name: "Asia/Tokyo", chosen: true });
    expect(service.host.lan.state().pairing).toBeUndefined();
    const { token } = await ask("/api/claim", { request: claim });
    expect(token).toEqual(expect.any(String));

    const call = async (action: string, input?: unknown) => ask(`/api/call/${action}`, { input }, token as string);
    expect(await call("getState")).toMatchObject({ ok: true });
    expect(await call("sendMessage", { text: "hi" })).toMatchObject({ ok: false, refused: "look" });
    const list = terminal();
    await list.aria("devices");
    expect(list.text()).toMatch(/ {2}1 {2}Pixel \[31m8 {2}– {2}look only/);
    await list.aria("devices", "access", "1", "full");
    expect(await call("dismissInterrupted")).toMatchObject({ ok: true });
    // Never from a device, with whatever access: this is the terminal's.
    expect(await call("openPairing")).toMatchObject({ ok: false, refused: "pc" });

    await terminal(["y"]).aria("devices", "remove", "1");
    await expect(call("getState")).resolves.toMatchObject({ refused: "unpaired" });
    await expect(list.aria("devices", "remove", "1")).rejects.toThrow('no device "1"');
  });

  it("speaks of the server to a phone, with what to do there, and says so in the page before anyone is let in", async () => {
    const { start, runtime, terminal, state } = machine();
    runtime.inventoryResult = { servers: [{ name: "Mail", status: "needs-auth", source: "user" }], tools: [] };
    runtime.signInScripts.set("Mail", { url: "https://login.example.invalid/authorize", comesBack: true });
    const { host } = await start();
    const { name } = serviceIdentity(VERSION);
    const { api } = terminal().cli;
    await api.setLanAccess({ enabled: true, networks: ["wg0"] });
    const address = host.lan.state().addresses[0]!;
    // As it is, and packed.
    for (const headers of [{}, { "accept-encoding": "gzip" }]) {
      const page = await new Promise<Buffer>((resolve, reject) => {
        https
          .get(address, { rejectUnauthorized: false, agent: false, headers }, (res) => {
            const parts: Buffer[] = [];
            res.on("data", (part: Buffer) => parts.push(part)).on("end", () => resolve(Buffer.concat(parts)));
          })
          .on("error", reject);
      });
      expect((page[0] === 0x1f ? gunzipSync(page) : page).toString()).toBe(`<html data-server="${name}" lang="en"><title>ARIA</title></html>`);
    }

    const ask = phone(address);
    expect(await ask("/api/pair", { code: "AAAA-AAAA", name: "Pixel" })).toMatchObject({ error: `Run sudo ${name} devices add on the server first, and use the code it shows.` });
    const { pairing } = await api.openPairing();
    expect(await ask("/api/pair", { code: "AAAA-AAAA", name: "Pixel" })).toMatchObject({ error: "That isn't the code the server shows." });
    const { request } = await ask("/api/pair", { code: pairing!.shortCode, name: "Pixel" });
    await api.decidePairing({ requestId: host.lan.state().pairing!.request!.id, allow: true, access: "look" });
    const { token } = await ask("/api/claim", { request });
    const call = async (action: string, input?: unknown) => ask(`/api/call/${action}`, { input }, token as string);
    expect(await call("sendMessage", { text: "hi" })).toMatchObject({ refused: "look", error: expect.stringContaining(`sudo ${name} devices access`) });
    expect(await call("setKeyStore", { to: "file" })).toMatchObject({ refused: "pc", error: "This can only be done on the server itself." });
    await api.setDeviceAccess({ deviceId: host.lan.state().devices[0]!.id, access: "full" });
    const signIn = { server: "Mail" };
    expect(await call("signIn", signIn)).toMatchObject({ refused: "no_pin", error: expect.stringContaining(`sudo ${name} devices pin`) });
    // A folder is said, where a PC would open it.
    expect(await call("openLogsFolder")).toMatchObject({ ok: true, value: { folder: path.join(state, "data", "logs") } });

    await api.setLanPin({ pin: "246810" });
    expect(await ask("/api/pin", { pin: "246810" }, token as string)).toEqual({ answer: "right" });
    // ARIA's own errors too.
    expect(await call("addProjectRoot", { path: "//elsewhere/share" })).toMatchObject({ ok: false, error: expect.stringContaining("on the server itself") });
    // A sign-in's page goes to who asks for it, and to nobody else.
    const { value } = (await call("signIn", signIn)) as { value: { url: string } };
    const asked = new URL(value.url).searchParams;
    expect(JSON.stringify(await call("getState"))).not.toContain(asked.get("state"));
    const ends = `${asked.get("redirect_uri")}/?code=c0de&state=${asked.get("state")}`;
    expect(await call("finishSignIn", { ...signIn, address: "https://login.example.invalid/authorize" })).toMatchObject({ ok: false, error: expect.stringContaining("starts with") });
    expect(await call("finishSignIn", { ...signIn, address: ends })).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect((await api.getState()).integrations.signIn).toMatchObject({ state: "connected" }), { timeout: 10_000 });
    // What was pasted is a key for a moment: no log has it.
    const logs = path.join(state, "data", "logs");
    expect(readdirSync(logs).map((file) => readFileSync(path.join(logs, file), "utf8")).join("")).not.toMatch(/c0de|redirect_uri/);
  });

  it("closes the door again when you stop, say no, or the code is over", async () => {
    const { start, terminal } = machine();
    const service = await start();
    await service.host.lan.set({ enabled: true, networks: ["wg0"] });
    const stop = terminal();
    stop.cli.wait.stopped = () => ({ now: () => true, end: () => undefined });
    await expect(stop.aria("devices", "add")).rejects.toThrow(Stopped);
    expect(service.host.lan.state().pairing).toBeUndefined();

    const ask = phone(service.host.lan.state().addresses[0]!);
    const no = terminal(["n"]);
    let claim: unknown;
    no.cli.wait.moment = async () => void (claim ??= (await ask("/api/pair", { code: service.host.lan.state().pairing!.shortCode, name: "Stranger" })).request);
    await no.aria("devices", "add");
    expect(no.text()).toContain("It isn't let in.");
    expect(service.host.lan.state()).toMatchObject({ devices: [] });
    expect(await ask("/api/claim", { request: claim })).toEqual({ state: "refused" });

    const tries = terminal();
    tries.cli.wait.moment = async () => void (await ask("/api/pair", { code: "WRONG-ONE", name: "Stranger" }));
    await expect(tries.aria("devices", "add")).rejects.toThrow("Too many wrong codes");
    expect(service.host.lan.state().pairing).toBeUndefined();
    // Without somebody to compare the digits it isn't started at all.
    const script = terminal();
    script.cli.io.interactive = false;
    await expect(script.aria("devices", "add")).rejects.toThrow("needs a terminal");
  });

  it("says what the firewall wants, and changes nothing itself", async () => {
    const { start, terminal } = machine();
    const service = await start();
    const asked: string[] = [];
    const with_ = (answers: Record<string, string | number>) =>
      terminal([], {
        io: { ...terminal().cli.io, interactive: false },
        run: async (program, args) => {
          const line = [program, ...args].join(" ");
          asked.push(line);
          const answer = answers[line];
          return answer === undefined ? undefined : typeof answer === "number" ? { code: answer, stdout: "" } : { code: 0, stdout: answer };
        },
      });
    const say = async (answers: Record<string, string | number>) => {
      const said: string[] = [];
      const you = with_(answers);
      you.cli.io = { ...you.cli.io, say: (text = "") => void said.push(text) };
      await you.aria("devices", "on", "wg0");
      return said.join("\n");
    };
    expect(await say({})).not.toContain("firewall");
    const port = new URL(service.host.lan.state().addresses[0]!).port;
    expect(await say({ "ufw status": "Status: active\n\nTo                         Action      From\n22/tcp                     ALLOW       Anywhere\n" })).toContain(`sudo ufw allow in on wg0 to any port ${port} proto tcp`);
    expect(await say({ "ufw status": "Status: inactive\n" })).not.toContain("firewall");
    const now = new URL(service.host.lan.state().addresses[0]!).port;
    expect(await say({ "ufw status": `Status: active\n\n${now}/tcp on wg0           ALLOW       Anywhere\n` })).not.toContain("sudo ufw");
    const zone = { "firewall-cmd --state": "running\n", "firewall-cmd --get-zone-of-interface=wg0": "internal\n" };
    expect(await say(zone)).toMatch(/sudo firewall-cmd --permanent --zone=internal --add-port=\d+\/tcp\n {2}sudo firewall-cmd --reload/);
    expect(asked.every((line) => /^(ufw status|firewall-cmd --(state|get-|zone=\w+ --query-))/.test(line))).toBe(true);
  });

  it("gives the certificate, and never over a file that's there", async () => {
    const { start, terminal, base } = machine();
    const service = await start();
    const { aria, text } = terminal();
    await expect(aria("certificate")).rejects.toThrow("Turn on access");
    await service.host.lan.set({ enabled: true, networks: ["wg0"] });
    await aria("certificate");
    expect(new X509Certificate(text()).fingerprint256).toBe(service.host.lan.state().certificate!.fingerprint);
    expect(text()).not.toContain("PRIVATE");
    const file = path.join(base, "aria.crt");
    await aria("certificate", file);
    expect(new X509Certificate(readFileSync(file)).ca).toBe(true);
    await expect(aria("certificate", file)).rejects.toThrow("EEXIST");
    // A service that says something else gets nothing written.
    await expect(terminal([], { certificate: async () => "root:x:0:0" }).aria("certificate", path.join(base, "other"))).rejects.toThrow();
    expect(existsSync(path.join(base, "other"))).toBe(false);
  });

  it("signs in as ARIA's own user, first to GitHub and then to Copilot when that's needed", async () => {
    const { start, terminal } = machine();
    await start();
    const ran: Array<{ line: string; env: NodeJS.ProcessEnv | undefined }> = [];
    const you = terminal([], {
      run: async (program) => (program === "gh" ? { code: 0, stdout: "gh version 2" } : undefined),
      hand: async (program, args, options) => {
        ran.push({ line: [program, ...args].join(" "), env: options?.env });
        return 0;
      },
    });
    process.env.GH_TOKEN = "gho_of_this_terminal";
    try {
      const { signIn } = await import("../src/cli/sign-in.ts");
      await expect(signIn(you.cli, 1000)).rejects.toThrow("needs sudo");
      await signIn(you.cli, 0);
    } finally {
      delete process.env.GH_TOKEN;
    }
    expect(ran.map((one) => one.line)).toEqual(["/usr/sbin/runuser --pty --user aria -- gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key"]);
    expect(ran[0]!.env).toMatchObject({ HOME: "/var/lib/aria", USER: "aria" });
    expect(ran[0]!.env).not.toHaveProperty("GH_TOKEN");
    expect(you.text()).toContain("Copilot: ready.");
  });

  it("knows its own words, and says how the others go", async () => {
    const { start, terminal } = machine();
    await start();
    const { aria, text } = terminal();
    await aria("help");
    expect(text()).toContain("aria devices add");
    for (const wrong of [["devcies"], ["devices", "ad"], ["devices", "access", "1"], ["devices", "pin", "123456"], ["devices", "add", "now"]]) await expect(aria(...wrong), wrong.join(" ")).rejects.toThrow(Usage);
    await expect(aria("timezone", "Mars/Olympus")).rejects.toThrow("isn't a time zone");
    await aria("timezone", "Europe/Brussels");
    expect(text()).toContain("ARIA lives in Europe/Brussels now.");
    await aria("doctor");
    expect(text()).toMatch(/^[✓·!✗] /m);
  });
});
