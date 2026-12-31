/**
 * Other devices on the network (src/lan, D109): the certificates, adding a device, its token and the PIN, the numbered events,
 * and the server itself over real HTTPS on this PC's loopback. What a device may do is tried for every action of the table.
 */
import { randomUUID, X509Certificate } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import { connect, createServer, type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { ACTION_NAMES, type ActionName, type EngineEvent, type LanState, type LanStreamMessage } from "@aria/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActionLevel, ActionTable, Asker } from "../src/api/actions.ts";
import type { Logger } from "../src/util/logger.ts";
import { currentCertificates, isPrivateAddress, type LanCertificates } from "../src/lan/certificates.ts";
import { LanDevices, type LanStored } from "../src/lan/devices.ts";
import { LanAccess, windowsFirewall } from "../src/lan/lan.ts";
import { allowScript, checkScript, localName, privateAddresses, readCheck, routedAddress, type PcAddress } from "../src/lan/network.ts";
import { Pairing, PAIRING_MS } from "../src/lan/pairing.ts";
import { EventStream } from "../src/lan/stream.ts";

const DAY = 86_400_000;

describe("the certificates", () => {
  const pc = { name: "MY-PC", host: "my-pc.local", addresses: ["192.168.1.20"] };
  const now = Date.now();

  it("are for this PC's name and addresses, signed by an authority that is one", () => {
    const { certificates, newAuthority } = currentCertificates(undefined, pc, now);
    expect(newAuthority).toBe(true);
    const authority = new X509Certificate(certificates.authority.cert);
    const server = new X509Certificate(certificates.server.cert);
    expect(authority.ca).toBe(true);
    expect(server.ca).toBe(false);
    expect(server.checkIssued(authority)).toBe(true);
    expect(server.verify(authority.publicKey)).toBe(true);
    expect(server.checkHost("my-pc.local")).toBe("my-pc.local");
    expect(server.checkIP("192.168.1.20")).toBe("192.168.1.20");
    expect(server.checkHost("other.local")).toBeUndefined();
  });

  it("stay as they are while they're good, whatever the PC is called", () => {
    for (const name of ["MY-PC", "Sam's PC, kitchen", "PC-é"]) {
      const first = currentCertificates(undefined, { ...pc, name }, now).certificates;
      expect(currentCertificates(first, { ...pc, name }, now + DAY), name).toEqual({ certificates: first, changed: false, newAuthority: false });
    }
  });

  it("get a new server certificate for another address or before the end, with the same authority", () => {
    const first = currentCertificates(undefined, pc, now).certificates;
    const moved = currentCertificates(first, { ...pc, addresses: ["10.0.0.7"] }, now);
    expect(moved).toMatchObject({ changed: true, newAuthority: false });
    expect(moved.certificates.authority).toEqual(first.authority);
    expect(new X509Certificate(moved.certificates.server.cert).checkIP("10.0.0.7")).toBe("10.0.0.7");
    expect(currentCertificates(first, pc, now + 370 * DAY)).toMatchObject({ changed: true, newAuthority: false });
  });

  it("get a new authority only when it ends, the PC has another name, or what's kept can't be read", () => {
    const first = currentCertificates(undefined, pc, now).certificates;
    expect(currentCertificates(first, pc, now + 3_640 * DAY).newAuthority).toBe(true);
    expect(currentCertificates(first, { ...pc, name: "OTHER", host: "other.local" }, now).newAuthority).toBe(true);
    expect(currentCertificates({ ...first, authority: { ...first.authority, cert: "nonsense" } }, pc, now).newAuthority).toBe(true);
    expect(currentCertificates(null, pc, now).newAuthority).toBe(true);
    expect(currentCertificates({} as LanCertificates, pc, now).newAuthority).toBe(true);
    expect(currentCertificates({ authority: first.authority } as LanCertificates, pc, now)).toMatchObject({ changed: true, newAuthority: false });
  });
});

describe("the network", () => {
  it("knows a private address from one of the internet", () => {
    for (const ok of ["192.168.1.2", "10.1.2.3", "172.16.0.1", "172.31.255.1", "169.254.3.4", "127.0.0.1", "::ffff:192.168.1.2"]) expect(isPrivateAddress(ok), ok).toBe(true);
    for (const no of ["8.8.8.8", "172.32.0.1", "192.169.0.1", "100.64.0.1", "::1", "2001:db8::1", "", "my-pc"]) expect(isPrivateAddress(no), no).toBe(false);
  });

  it("puts Wi-Fi and cables before virtual adapters, and leaves out what isn't private or isn't a network", () => {
    const info = (address: string, internal = false) => [{ address, internal, family: "IPv4" as const, netmask: "", mac: "", cidr: null }];
    expect(privateAddresses({ "vEthernet (WSL)": info("172.20.0.1"), Ethernet: info("192.168.1.5"), "Wi-Fi": info("192.168.1.6"), Loopback: info("127.0.0.1", true), Public: info("81.2.3.4"), Bluetooth: info("169.254.1.1") })).toEqual([
      { address: "192.168.1.6", adapter: "Wi-Fi" },
      { address: "192.168.1.5", adapter: "Ethernet" },
      { address: "172.20.0.1", adapter: "vEthernet (WSL)" },
    ]);
    expect(privateAddresses({ Ethernet: info("169.254.1.1") })).toEqual([{ address: "169.254.1.1", adapter: "Ethernet" }]);
  });

  it("puts the address a phone can use first, whatever Windows calls the others and lists first (D112)", () => {
    const at = (address: string, { mac = "3c:7c:3f:11:22:33", netmask = "255.255.255.0" } = {}) => [{ address, internal: false, family: "IPv4" as const, netmask, mac, cidr: null }];
    const lan = "192.168.1.20";
    const cases: Array<[what: string, adapters: Parameters<typeof privateAddresses>[0], routed: string | undefined]> = [
      ["Wi-Fi and WSL", { "vEthernet (WSL)": at("172.28.0.1", { mac: "00:15:5d:01:02:03" }), "Wi-Fi": at(lan) }, lan],
      ["a cable and a VPN that only takes the company's traffic", { "Ethernet 2": at("10.8.0.6"), Ethernet: at(lan) }, lan],
      ["a cable and VirtualBox", { "Ethernet 3": at("192.168.56.1", { mac: "0a:00:27:00:00:0b" }), Ethernet: at(lan) }, lan],
      ["a cable and Windows' mobile hotspot", { "Local Area Connection* 10": at("192.168.137.1"), Ethernet: at(lan) }, lan],
      ["a VPN that takes all traffic, alone in its network", { "Ethernet 2": at("10.8.0.6", { netmask: "255.255.255.255" }), Ethernet: at(lan) }, "10.8.0.6"],
      ["a VPN that takes all traffic, known by its hardware address", { "Ethernet 2": at("10.8.0.6", { mac: "00:ff:aa:bb:cc:dd" }), Ethernet: at(lan) }, "10.8.0.6"],
      ["a tunnel, which has no hardware address", { Work: at("10.8.0.6", { mac: "00:00:00:00:00:00" }), Ethernet: at(lan) }, "10.8.0.6"],
      ["a cable that's in use, and Wi-Fi to another network", { "Wi-Fi": at("192.168.8.4"), Ethernet: at(lan) }, lan],
      ["Hyper-V's own switch in the cable's place, and WSL", { "vEthernet (WSL)": at("172.28.0.1", { mac: "00:15:5d:01:02:03" }), "vEthernet (External)": at(lan) }, lan],
      ["VirtualBox, without the internet", { "Ethernet 3": at("192.168.56.1", { mac: "0a:00:27:00:00:0b" }), Ethernet: at(lan) }, undefined],
    ];
    for (const [what, adapters, routed] of cases) expect(privateAddresses(adapters, routed)[0]?.address, what).toBe(lan);
  });

  it("asks the PC's routes for its own address", async () => {
    expect(await routedAddress("127.0.0.1")).toBe("127.0.0.1");
  });

  it("makes a name of the PC's name when it can be one", () => {
    expect(localName("MY-PC")).toBe("my-pc.local");
    expect(localName("my-pc.corp.example")).toBe("my-pc.local");
    expect(localName("SAM_PC")).toBeUndefined();
    expect(localName("pc-é")).toBeUndefined();
  });

  it("reads what Windows says about the network and the firewall", () => {
    const said = (networks: unknown, rules: unknown) => readCheck(JSON.stringify({ networks, rules }))!.map((i) => [i.id, i.ok, i.fix]);
    const home = [{ name: "Home", category: "Private" }];
    expect(said(home, [{ action: "Allow", profile: "Private" }])).toEqual([["network", true, undefined], ["firewall", true, undefined]]);
    // One of something, as Windows PowerShell 5.1 can write it.
    expect(said(home[0], { action: "Allow", profile: "Any" })).toEqual([["network", true, undefined], ["firewall", true, undefined]]);
    expect(said([{ name: "Cafe", category: "Public" }], [])).toEqual([["network", false, undefined], ["firewall", false, "firewall"]]);
    expect(said([{ name: "corp", category: "DomainAuthenticated" }], [])[0]).toEqual(["network", false, undefined]);
    // A block wins over an allow, and one for public networks doesn't matter at home.
    expect(said(home, [{ action: "Allow", profile: "Private" }, { action: "Block", profile: "Private" }])[1]).toEqual(["firewall", false, "firewall"]);
    expect(said(home, [{ action: "Allow", profile: "Domain, Private" }, { action: "Block", profile: "Public" }])[1]).toEqual(["firewall", true, undefined]);
    expect(readCheck("Get-NetConnectionProfile : Access denied")).toBeUndefined();
  });

  it("writes a program's path as text in its scripts, whatever is in it", () => {
    const program = "C:\\Users\\O'Neil; Remove-Item x\\ARIA.exe";
    for (const script of [checkScript(program), allowScript(program, 47_800)]) expect(script).toContain("'C:\\Users\\O''Neil; Remove-Item x\\ARIA.exe'");
    expect(allowScript(program, 47_800)).toContain("-LocalPort 47800 -Profile Private -RemoteAddress LocalSubnet");
  });
});

const memory = (over: Partial<LanStored> = {}) => {
  let stored: LanStored = { enabled: true, devices: [], ...over };
  return { read: () => stored, write: (next: LanStored) => void (stored = next) };
};

describe("devices and the PIN", () => {
  it("knows a device by its token, and keeps only the token's hash", () => {
    const settings = memory();
    const devices = new LanDevices(settings, () => 1_000);
    const { id, token } = devices.add("Phone", "full");
    expect(devices.byToken(token)?.id).toBe(id);
    expect(devices.byToken(`${token}x`)).toBeUndefined();
    expect(devices.byToken(undefined)).toBeUndefined();
    expect(JSON.stringify(settings.read())).not.toContain(token);
    devices.remove(id);
    expect(devices.byToken(token)).toBeUndefined();
  });

  it("forgets a device that wasn't used for 90 days, and not one that was", () => {
    let now = 0;
    const devices = new LanDevices(memory(), () => now);
    const { token } = devices.add("Phone", "full");
    now = 80 * DAY;
    expect(devices.byToken(token)).toBeDefined();
    now = 160 * DAY;
    expect(devices.byToken(token)).toBeDefined();
    now = 251 * DAY;
    expect(devices.byToken(token)).toBeUndefined();
  });

  it("takes the PIN for ten minutes, per device, and locks one after five wrong tries until the PC allows it", () => {
    let now = 1_000;
    const settings = memory();
    const devices = new LanDevices(settings, () => now);
    const [a, b] = [devices.add("A", "full").id, devices.add("B", "full").id];
    expect(devices.tryPin(a, "123456")).toBe("none");
    devices.setPin("123456");
    expect(JSON.stringify(settings.read())).not.toContain("123456");
    expect(devices.tryPin(a, "123456")).toBe("right");
    expect([devices.unlocked(a), devices.unlocked(b)]).toEqual([true, false]);
    now += 10 * 60_000;
    expect(devices.unlocked(a)).toBe(false);
    expect(Array.from({ length: 6 }, () => devices.tryPin(b, "000000"))).toEqual(["wrong", "wrong", "wrong", "wrong", "locked", "locked"]);
    expect(devices.tryPin(b, "123456")).toBe("locked");
    expect(devices.tryPin(a, "123456")).toBe("right");
    devices.allowPin(b);
    expect(devices.tryPin(b, "123456")).toBe("right");
    // Another PIN: every device gives it again.
    devices.setPin("654321");
    expect(devices.unlocked(a)).toBe(false);
  });
});

describe("adding a device", () => {
  let now = 0;
  const setup = () => {
    now = 1_000;
    const pairing = new Pairing(() => now, () => {});
    const view = () => pairing.view((code) => [{ link: code, host: "pc" }])!;
    return { pairing, view, add: (name: string) => ({ id: "d1", token: `token of ${name}` }) };
  };

  it("takes the code from the PC's screen and a click there, and gives the token once", () => {
    const { pairing, view, add } = setup();
    pairing.open();
    const asked = pairing.ask(view().links[0]!.link, "Sam's\nphone");
    if (!asked.ok) throw new Error(asked.error);
    expect(view().request).toMatchObject({ name: "Sam's phone", digits: asked.digits });
    expect(JSON.stringify(view())).not.toContain(asked.request);
    expect(pairing.claim(asked.request)).toEqual({ state: "waiting" });
    pairing.decide(view().request!.id, true, add);
    expect(view()).toMatchObject({ added: { id: "d1", name: "Sam's phone" } });
    // You closed the dialog before the phone asked again.
    pairing.close();
    expect(pairing.claim(asked.request)).toEqual({ state: "allowed", token: "token of Sam's phone", name: "Sam's phone" });
    expect(pairing.claim(asked.request)).toEqual({ state: "refused" });
  });

  it("takes the short code as people type it", () => {
    const { pairing, view } = setup();
    pairing.open();
    expect(pairing.ask(` ${view().shortCode.toLowerCase().replace("-", " ")}`, "Laptop").ok).toBe(true);
  });

  it("lets nobody in without the dialog, after its time, with a used code, or while another device waits", () => {
    const { pairing, view, add } = setup();
    expect(pairing.ask("x", "A").ok).toBe(false);
    pairing.open();
    const { link } = view().links[0]!;
    now += PAIRING_MS;
    expect(pairing.ask(link, "A").ok).toBe(false);
    expect(view().ended).toBe("expired");
    pairing.open();
    expect(pairing.ask(link, "A").ok).toBe(false);
    const code = view().links[0]!.link;
    expect(pairing.ask(code, "A").ok).toBe(true);
    expect(pairing.ask(code, "B").ok).toBe(false);
    pairing.decide(view().request!.id, true, add);
    expect(pairing.ask(code, "B").ok).toBe(false);
  });

  it("ends after five wrong codes, also for the right one", () => {
    const { pairing, view } = setup();
    pairing.open();
    const code = view().links[0]!.link;
    for (let i = 0; i < 5; i++) expect(pairing.ask("AAAA-AAAA", "A").ok).toBe(false);
    expect(view().ended).toBe("tries");
    expect(pairing.ask(code, "A").ok).toBe(false);
  });

  it("refuses the device you don't allow", () => {
    const { pairing, view, add } = setup();
    pairing.open();
    const asked = pairing.ask(view().links[0]!.link, "A");
    pairing.decide(view().request!.id, false, add);
    expect(pairing.claim(asked.ok ? asked.request : "")).toEqual({ state: "refused" });
    expect(() => pairing.decide("other", true, add)).toThrow(/isn't waiting/);
  });
});

describe("the event stream", () => {
  const status = (model: string): EngineEvent => ({ type: "status", status: { state: "ready", model } });
  const page = (stream: EventStream, id: string, from: Parameters<EventStream["connect"]>[2] = {}, takes = () => true) => {
    const got: LanStreamMessage[] = [];
    let ended = false;
    const leave = stream.connect(id, { write: (text) => (got.push(JSON.parse(text) as LanStreamMessage), takes()), end: () => void (ended = true) }, from);
    return { got, leave, ended: () => ended, seqs: () => got.filter((m) => m.kind === "event").map((m) => m.seq) };
  };

  it("gives a page that comes back what it missed, and nothing twice", () => {
    const stream = new EventStream();
    const first = page(stream, "p1");
    stream.publish(status("a"));
    first.leave();
    stream.publish(status("b"));
    stream.publish(status("c"));
    const again = page(stream, "p1", { run: stream.run, after: 1 });
    expect(again.got[0]).toMatchObject({ kind: "hello", reset: false });
    stream.publish(status("d"));
    expect(again.seqs()).toEqual([2, 3, 4]);
  });

  it("tells a page to read everything again when it was away for too long, or ARIA started again", () => {
    const stream = new EventStream();
    stream.publish(status("a"));
    for (let i = 0; i < 5_001; i++) stream.publish(status("x"));
    expect(page(stream, "p1", { run: stream.run, after: 1 }).got[0]).toMatchObject({ reset: true, seq: 5_002 });
    expect(page(stream, "p1", { run: "another run", after: 5_002 }).got[0]).toMatchObject({ reset: true });
    expect(page(stream, "p1").got[0]).toMatchObject({ reset: false });
  });

  it("sends a session's steps only to a page that has it open, and still says how far the events are", () => {
    const stream = new EventStream();
    const p = page(stream, "p1", { tasks: ["t1"] });
    stream.publish({ type: "transcript", taskId: "t1", entries: [] });
    stream.publish({ type: "transcript", taskId: "t2", entries: [] });
    stream.publish({ type: "conductor_transcript", sessionId: "s", entries: [] });
    expect(p.seqs()).toEqual([1]);
    stream.mark("p1");
    expect(p.got.at(-1)).toEqual({ kind: "seq", seq: 3 });
    stream.follow("p1", { taskId: "t2" });
    stream.follow("p1", "inspector");
    stream.publish({ type: "transcript", taskId: "t2", entries: [] });
    stream.publish({ type: "conductor_transcript", sessionId: "s", entries: [] });
    expect(p.seqs()).toEqual([1, 4, 5]);
  });

  it("puts pieces of a reply together, and keeps them before what comes after them", () => {
    const stream = new EventStream();
    const p = page(stream, "p1");
    stream.publish({ type: "delta", itemId: "i", text: "Hel" });
    stream.publish({ type: "delta", itemId: "i", text: "lo" });
    stream.publish(status("a"));
    expect(p.got.slice(1)).toMatchObject([{ event: { type: "delta", text: "Hello" } }, { event: { type: "status" } }]);
    stream.publish({ type: "delta", itemId: "i", text: "!" });
    expect(stream.last).toBe(3);
  });

  it("gives toasts only to ARIA's app on another computer, which asks for them", () => {
    const stream = new EventStream();
    const [browser, app] = [page(stream, "p1"), page(stream, "p2", { toasts: true })];
    stream.publish({ type: "toast", id: "t", priority: "blocking", title: "A question", body: "", silent: false });
    stream.publish(status("a"));
    expect([browser.seqs(), app.seqs()]).toEqual([[2], [1, 2]]);
    // One that was away for a moment gets those it missed.
    expect(page(stream, "p2", { toasts: true, run: stream.run, after: 0 }).seqs()).toEqual([1, 2]);
  });

  it("lets a page go that doesn't keep up, and leaves toasts to the PC", () => {
    const stream = new EventStream();
    let room = true;
    const p = page(stream, "p1", {}, () => room);
    stream.publish({ type: "toast", id: "t", priority: "blocking", title: "", body: "", silent: false });
    expect(p.seqs()).toEqual([]);
    room = false;
    stream.publish(status("a"));
    expect(p.ended()).toBe(true);
    stream.publish(status("b"));
    // The toast was the first, and isn't for a browser.
    expect(p.seqs()).toEqual([2]);
  });
});

// ── the server ──────────────────────────────────────────────────────────────────────────────────────────────────

/** A table whose actions only note that they ran, with the levels of the real one's kinds. */
function fakeActions(levels: Partial<Record<ActionName, ActionLevel>>) {
  const ran: Array<[ActionName, unknown]> = [];
  const askers: Array<Asker | undefined> = [];
  const answers: Partial<Record<ActionName, (input: unknown) => unknown>> = {};
  const table = Object.fromEntries(
    ACTION_NAMES.map((name) => {
      const level = levels[name] ?? "act";
      const run = (input: unknown, asker?: Asker) => {
        ran.push([name, input]);
        askers.push(asker);
        return answers[name]?.(input);
      };
      return [name, { fixedLevel: level, level: () => level, run }];
    }),
  ) as unknown as ActionTable;
  return { table, ran, askers, answers };
}

describe("the server", () => {
  let webRoot: string;
  let lan: LanAccess;
  let settings: ReturnType<typeof memory>;
  let kept: LanCertificates | undefined;
  let actions: ReturnType<typeof fakeActions>;
  let events: LanState[];
  let watched: boolean[];
  let port: number;
  let own: boolean;

  const start = async (over: Partial<ConstructorParameters<typeof LanAccess>[0]> = {}) => {
    // This server's own: the last test's pages can still be closing.
    const notes: boolean[] = [];
    watched = notes;
    lan = new LanAccess({
      settings,
      secrets: { read: () => kept, write: (next) => void (kept = next) },
      actions: () => actions.table,
      webRoot,
      port: 0,
      emit: (event) => void (event.type === "lan" && events.push(event.lan)),
      watched: (on) => notes.push(on),
      log: () => undefined,
      addresses: () => [{ address: "127.0.0.1", adapter: "Wi-Fi" }],
      hostname: "MY-PC",
      allowOwnAddress: own,
      ...over,
    });
    await lan.start();
    port = Number(new URL(lan.state().addresses[0] ?? "https://x:1").port);
  };

  beforeEach(() => {
    webRoot = mkdtempSync(path.join(os.tmpdir(), "aria-lan-"));
    mkdirSync(path.join(webRoot, "assets"));
    writeFileSync(path.join(webRoot, "web.html"), "<title>ARIA</title>");
    writeFileSync(path.join(webRoot, "index.html"), "the window's page");
    writeFileSync(path.join(webRoot, "assets", "app-1a2b.js"), `/* ${"x".repeat(4_000)} */`);
    writeFileSync(path.join(webRoot, "notes.txt"), "not for the web");
    settings = memory();
    kept = undefined;
    actions = fakeActions({});
    events = [];
    watched = [];
    own = true;
  });
  afterEach(async () => {
    await lan.stop();
    rmSync(webRoot, { recursive: true, force: true });
  });

  interface Ask {
    method?: string;
    path: string;
    body?: unknown;
    token?: string | undefined;
    headers?: Record<string, string>;
  }
  const open = ({ method, path: where, body, token, headers }: Ask) =>
    new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
      const req = https.request(
        {
          host: "127.0.0.1",
          port,
          path: where,
          method: method ?? (text === undefined ? "GET" : "POST"),
          // As a phone that installed the certificate: it's checked, for the PC's name.
          ca: kept?.authority.cert,
          servername: "my-pc.local",
          agent: false,
          headers: { host: `my-pc.local:${port}`, ...(text === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
        },
        resolve,
      );
      req.on("error", reject);
      req.end(text);
    });
  const ask = async (what: Ask) => {
    const res = await open(what);
    let text = "";
    for await (const chunk of res) text += String(chunk);
    return { status: res.statusCode!, headers: res.headers, text, json: () => JSON.parse(text) as Record<string, unknown> };
  };
  const call = async (token: string | undefined, action: string, input?: unknown, id: string = randomUUID(), page = "page-0001") => {
    const { status, json } = await ask({ path: `/api/call/${action}`, body: { input }, token, headers: { "x-aria-call": id, "x-aria-page": page } });
    return { status, ...(json() as unknown as { ok: boolean; seq?: number; value?: unknown; error?: string; refused?: string }) };
  };
  /** Adds a device the whole way: the code, Allow, the token. */
  const add = async (access: "full" | "look" = "full") => {
    lan.openPairing();
    const code = /#add=(.+)$/.exec(lan.state().pairing!.links[0]!.link)![1]!;
    const asked = (await ask({ path: "/api/pair", body: { code, name: "Phone" } })).json();
    lan.decidePairing(lan.state().pairing!.request!.id, true, access);
    const { token } = (await ask({ path: "/api/claim", body: { request: asked.request } })).json();
    lan.closePairing();
    return { token: token as string, id: lan.state().devices.at(-1)!.id };
  };
  /** Opens the event stream and collects its lines. */
  const listen = async (token: string, page = "page-0001", query = "visible=1") => {
    const res = await open({ path: `/api/events?${query}`, token, headers: { "x-aria-page": page } });
    const got: LanStreamMessage[] = [];
    let rest = "";
    let ended = false;
    res.on("data", (chunk) => {
      const lines = (rest + String(chunk)).split("\n");
      rest = lines.pop()!;
      got.push(...lines.map((l) => JSON.parse(l) as LanStreamMessage));
    });
    res.on("close", () => (ended = true));
    res.on("error", () => (ended = true));
    return { got, status: res.statusCode, ended: () => ended, close: () => res.destroy() };
  };
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(check()).toBe(true);
  };

  it("doesn't listen while it's off, starts and stops with the switch", async () => {
    settings.write({ enabled: false, devices: [] });
    await start();
    expect(lan.state()).toMatchObject({ enabled: false, addresses: [] });
    expect(() => lan.openPairing()).toThrow(/Turn on/);
    const on = await lan.set({ enabled: true });
    port = Number(new URL(on.addresses[0]!).port);
    expect(on.addresses).toEqual([`https://127.0.0.1:${port}`, `https://my-pc.local:${port}`]);
    expect((await ask({ path: "/" })).status).toBe(200);
    expect((await lan.set({ enabled: false })).addresses).toEqual([]);
    await expect(ask({ path: "/" })).rejects.toThrow();
  });

  it("says what's wrong when it can't listen, and tries again", async () => {
    let addresses: PcAddress[] = [];
    await start({ addresses: () => addresses });
    expect(lan.state()).toMatchObject({ enabled: true, addresses: [], problem: "This PC isn't on a network." });
    addresses = [{ address: "127.0.0.1", adapter: "Ethernet" }];
    expect((await lan.set({ enabled: true })).problem).toBeUndefined();
  });

  it("gives the web client's files and nothing else, with the page locked down", async () => {
    await start();
    const page = await ask({ path: "/" });
    expect(page.text).toContain("ARIA");
    expect(page.headers["content-security-policy"]).toMatch(/script-src 'self';.*frame-ancestors 'none'/);
    expect(page.headers["cache-control"]).toBe("no-store");
    const script = await ask({ path: "/assets/app-1a2b.js" });
    expect(script.headers).toMatchObject({ "content-type": "text/javascript; charset=utf-8", "x-content-type-options": "nosniff" });
    expect(script.headers["cache-control"]).toContain("immutable");
    expect((await ask({ path: "/assets/app-1a2b.js", headers: { "accept-encoding": "gzip" } })).headers["content-encoding"]).toBe("gzip");
    for (const no of ["/index.html", "/notes.txt", "/nothing.js", "/../lan.test.ts", "/%2e%2e/%2e%2e/etc/passwd", "/assets/..%2f..%2fweb.html%00.js", "/assets"]) {
      expect((await ask({ path: no })).status, no).toBe(404);
    }
    const certificate = await ask({ path: "/aria-ca.crt" });
    expect(certificate.text).toBe(kept!.authority.cert);
    expect(certificate.headers["content-type"]).toBe("application/x-x509-ca-cert");
    expect(certificate.headers["content-length"]).toBe(String(certificate.text.length));
    // The PC saves the same, and never the key.
    expect(lan.certificate()).toBe(certificate.text);
    expect(certificate.text).not.toContain("PRIVATE");
  });

  it("says what it's called on a home screen", async () => {
    await start({ appName: "ARIA Preview" });
    const { headers, json } = await ask({ path: "/manifest.webmanifest" });
    expect(headers["content-type"]).toBe("application/manifest+json");
    expect(json()).toMatchObject({ name: "ARIA Preview", start_url: "/", scope: "/", display: "standalone" });
    const { icons } = json() as { icons: Array<{ sizes: string; purpose: string }> };
    expect(icons.map((icon) => `${icon.sizes} ${icon.purpose}`)).toEqual(["192x192 any", "192x192 maskable", "512x512 any", "512x512 maskable"]);
  });

  it("links to a card at the address your phone was added with", async () => {
    await start();
    const link = () => lan.link({ cardId: "card 1", taskId: "t1" });
    // Nobody could open it.
    expect(link()).toBeUndefined();
    const { token: laptop } = await add();
    const { token: phone, id } = await add();
    expect(link()).toBeUndefined();
    const came = async (token: string, host: string, agent: string, page: string) => {
      const res = await open({ path: "/api/events", token, headers: { "x-aria-page": page, host: `${host}:${port}`, "user-agent": agent } });
      res.on("error", () => undefined);
      return () => res.destroy();
    };
    const gone = [await came(laptop, "my-pc.local", "Mozilla/5.0 (Windows NT 10.0)", "page-laptop")];
    expect(link()).toBe(`https://my-pc.local:${port}/#card=card+1&task=t1`);
    // The phone before the laptop, whichever came last, and by the address it knows the PC by.
    gone.push(await came(phone, "127.0.0.1", "Mozilla/5.0 (Linux; Android 16; Pixel 9) Mobile", "page-phone"));
    expect(link()).toBe(`https://127.0.0.1:${port}/#card=card+1&task=t1`);
    expect(lan.link({})).toBe(`https://127.0.0.1:${port}/`);
    lan.remove(id);
    expect(link()).toContain("https://my-pc.local:");
    for (const close of gone) close();
    await lan.set({ enabled: false });
    expect(link()).toBeUndefined();
  });

  // Linux and Windows answer at all of 127.x.x.x, so these two are the PC's cable and its Wi-Fi.
  const CABLE = { address: "127.0.0.1", adapter: "Ethernet" };
  const WIFI = { address: "127.0.0.2", adapter: "Wi-Fi" };
  /** ARIA looks at the PC's addresses again, as it does every 30 seconds. */
  const look = () => lan.set({});
  /** One for all addresses, as in real life: 0 would give each its own. */
  const freePort = () =>
    new Promise<number>((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port: free } = probe.address() as AddressInfo;
        probe.close(() => resolve(free));
      });
    });

  it("leads a phone to the PC's address, and has the others and the name to choose from (D112)", async () => {
    await start({ addresses: () => [CABLE, WIFI], port: await freePort() });
    const { links } = lan.openPairing().pairing!;
    expect(links.map(({ host, adapter }) => [host, adapter])).toEqual([["127.0.0.1", "Ethernet"], ["127.0.0.2", "Wi-Fi"], ["my-pc.local", undefined]]);
    // The same code each way.
    expect(new Set(links.map(({ link }) => new URL(link).hash)).size).toBe(1);
    expect(links.map(({ link }) => new URL(link).host)).toEqual([`127.0.0.1:${port}`, `127.0.0.2:${port}`, `my-pc.local:${port}`]);
  });

  it("cuts nobody off when only the order of the addresses changes", async () => {
    let addresses = [CABLE, WIFI];
    await start({ addresses: () => addresses, port: await freePort() });
    const { token } = await add();
    const stream = await listen(token);
    await until(() => lan.state().devices[0]!.connected);
    events.length = 0;
    addresses = [WIFI, CABLE];
    expect((await look()).addresses[0]).toContain("https://127.0.0.2:");
    expect(events.length).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(stream.ended()).toBe(false);
    addresses = [CABLE];
    await look();
    await until(stream.ended);
  });

  it("says when a device knows the PC by an address it doesn't have anymore, and adds it again in its place", async () => {
    let addresses = [CABLE];
    await start({ addresses: () => addresses, port: await freePort() });
    const phone = await add("look");
    const laptop = await add();
    const came = async (token: string, host: string, page: string) => (await open({ path: "/api/events", token, headers: { "x-aria-page": page, host: `${host}:${port}` } })).on("error", () => undefined).destroy();
    await came(phone.token, "127.0.0.1", "page-phone");
    await came(laptop.token, "my-pc.local", "page-laptop");
    const lost = () => lan.state().devices.map((d) => d.lostHost);
    expect(lost()).toEqual([undefined, undefined]);
    addresses = [WIFI];
    await look();
    // The laptop came by name, and the name is still there.
    expect(lost()).toEqual(["127.0.0.1", undefined]);
    await lan.set({ enabled: false });
    expect(lost()).toEqual([undefined, undefined]);
    // This test's own requests go to the cable's address, so that's there again.
    addresses = [WIFI, CABLE];
    await lan.set({ enabled: true });

    expect(() => lan.openPairing("nobody")).toThrow(/isn't on the list/);
    expect(lan.openPairing(phone.id).pairing!.replaces).toEqual({ id: phone.id, name: "Phone", access: "look" });
    const again = async (allow: boolean) => {
      const asked = (await ask({ path: "/api/pair", body: { code: lan.state().pairing!.shortCode, name: "Pixel 9" } })).json();
      lan.decidePairing(lan.state().pairing!.request!.id, allow);
      return (await ask({ path: "/api/claim", body: { request: asked.request } })).json();
    };
    // Refused, nothing changes.
    expect(await again(false)).toEqual({ state: "refused" });
    expect(lan.state().devices.map((d) => d.id)).toEqual([phone.id, laptop.id]);
    lan.openPairing(phone.id);
    const { token } = await again(true);
    // In its place, with what it could do before and no more.
    expect(lan.state().devices.map((d) => [d.name, d.access])).toEqual([["Phone", "full"], ["Pixel 9", "look"]]);
    expect(lan.state().devices.some((d) => d.id === phone.id)).toBe(false);
    expect(await call(phone.token, "getState")).toMatchObject({ status: 401 });
    expect(await call(token as string, "startTask", {})).toMatchObject({ refused: "look" });
  });

  it("notices a device that connects while you add one, and not the ones that have ARIA open", async () => {
    await start();
    const { token } = await add();
    const reached = () => lan.state().pairing!.reached;
    const stream = await listen(token);
    await until(() => lan.state().devices[0]!.connected);
    lan.openPairing();
    await call(token, "getState");
    expect(reached()).toBeUndefined();
    stream.close();
    await until(() => !lan.state().devices[0]!.connected);
    // As a browser that stops at its warning: it connects, and asks for nothing.
    const socket = connect(port, "127.0.0.1");
    await until(() => reached() === true);
    socket.destroy();
    // A new code starts over.
    expect(lan.openPairing().pairing!.reached).toBeUndefined();
  });

  it("adds a device only with the code and your click, and removes it at once", async () => {
    await start();
    expect((await ask({ path: "/api/pair", body: { code: "x", name: "Phone" } })).json()).toMatchObject({ ok: false });
    const { token, id } = await add();
    expect(lan.state().devices).toMatchObject([{ id, name: "Phone", access: "full" }]);
    expect((await call(token, "getState")).ok).toBe(true);
    const stream = await listen(token);
    await until(() => lan.state().devices[0]!.connected);
    lan.remove(id);
    await until(stream.ended);
    expect(await call(token, "getState")).toMatchObject({ status: 401, refused: "unpaired" });
  });

  it("answers no action and no event without a device's token", async () => {
    await start();
    for (const action of ACTION_NAMES) expect(await call(undefined, action), action).toMatchObject({ status: 401, refused: "unpaired" });
    expect((await call("A".repeat(43), "getState")).status).toBe(401);
    expect((await ask({ path: "/api/events", headers: { "x-aria-page": "page-0001" } })).status).toBe(401);
    expect((await ask({ path: "/api/pin", body: { pin: "123456" } })).status).toBe(401);
    expect(actions.ran).toEqual([]);
  });

  it("lets each device do what its access allows, for every action, sensitive ones with the PIN", async () => {
    const levels: ActionLevel[] = ["look", "act", "sensitive", "pc"];
    const given = Object.fromEntries(ACTION_NAMES.map((name, i) => [name, levels[i % 4]!])) as Record<ActionName, ActionLevel>;
    actions = fakeActions(given);
    // These two answer with how things are, and the server looks at that.
    actions.answers.getLanState = actions.answers.removeDevice = () => lan.state();
    await start();
    const full = await add();
    const look = await add("look");
    const outcome = async (token: string) => {
      const seen: Record<string, Set<string>> = {};
      for (const name of ACTION_NAMES) (seen[given[name]] ??= new Set()).add(await call(token, name, {}).then((a) => a.refused ?? (a.ok ? "done" : "failed")));
      return Object.fromEntries(Object.entries(seen).map(([level, results]) => [level, [...results]]));
    };
    expect(await outcome(look.token)).toEqual({ look: ["done"], act: ["look"], sensitive: ["look"], pc: ["pc"] });
    expect(await outcome(full.token)).toEqual({ look: ["done"], act: ["done"], sensitive: ["no_pin"], pc: ["pc"] });
    lan.setPin("123456");
    expect(await outcome(full.token)).toEqual({ look: ["done"], act: ["done"], sensitive: ["pin"], pc: ["pc"] });
    const pin = async (text: string) => (await ask({ path: "/api/pin", body: { pin: text }, token: full.token })).json().answer;
    expect(await pin("111111")).toBe("wrong");
    expect(await pin("123456")).toBe("right");
    expect(await outcome(full.token)).toEqual({ look: ["done"], act: ["done"], sensitive: ["done"], pc: ["pc"] });
    expect(await outcome(look.token)).toMatchObject({ sensitive: ["look"] });
    lan.setAccess(full.id, "look");
    expect(await outcome(full.token)).toEqual({ look: ["done"], act: ["look"], sensitive: ["look"], pc: ["pc"] });
  }, 30_000);

  it("locks sensitive changes after five wrong PINs, until the PC allows them", async () => {
    actions = fakeActions({ savePolicyRules: "sensitive" });
    await start();
    const { token, id } = await add();
    lan.setPin("123456");
    for (let i = 0; i < 5; i++) await ask({ path: "/api/pin", body: { pin: "000000" }, token });
    expect(await call(token, "savePolicyRules", {})).toMatchObject({ refused: "pin_locked" });
    expect(lan.state().devices[0]).toMatchObject({ pinLocked: true });
    lan.allowPin(id);
    expect(await call(token, "savePolicyRules", {})).toMatchObject({ refused: "pin" });
  });

  it("does a call that's asked twice once, and gives the same answer", async () => {
    await start();
    const { token } = await add();
    let n = 0;
    actions.answers.startTask = async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { id: ++n };
    };
    const id = randomUUID();
    const [a, b] = await Promise.all([call(token, "startTask", {}, id), call(token, "startTask", {}, id)]);
    expect([a.value, b.value, (await call(token, "startTask", {}, id)).value]).toEqual([{ id: 1 }, { id: 1 }, { id: 1 }]);
    expect((await call(token, "startTask", {})).value).toEqual({ id: 2 });
  });

  it("says why an action failed, and with which event an answer goes", async () => {
    await start();
    const { token } = await add();
    actions.answers.cancelTask = () => {
      throw new Error("That task is gone.");
    };
    expect(await call(token, "cancelTask", {})).toMatchObject({ status: 200, ok: false, error: "That task is gone." });
    const stream = await listen(token);
    actions.answers.setAttention = () => {
      lan.publish({ type: "transcript", taskId: "not open here", entries: [] });
      return "done";
    };
    const { seq } = await call(token, "setAttention", {});
    await until(() => stream.got.some((m) => m.kind !== "event" && m.seq >= seq!));
    expect(stream.got.filter((m) => m.kind === "event" && (m.event as EngineEvent).type === "transcript")).toEqual([]);
    stream.close();
  });

  it("keeps a device's own screen, and the inspector's end, away from the PC's window", async () => {
    await start();
    const { token } = await add();
    await call(token, "setUiState", { view: "customize" });
    expect(actions.ran).toEqual([]);
    // Which device closed its inspector, so the PC's stays open.
    await call(token, "getConductorTranscript");
    await call(token, "releaseConductorTranscript");
    expect(actions.askers.map((asker) => asker?.page)).toEqual(["page-0001", "page-0001"]);
    expect(actions.askers.map((asker) => asker?.device)).toEqual(["Phone", "Phone"]);
  });

  it("notes what was done from where, and nothing of what was in it", async () => {
    const lines: string[] = [];
    const log = { info: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) } as unknown as Logger;
    actions = fakeActions({ getState: "look" });
    await start({ log: () => log });
    const { token } = await add();
    lines.length = 0;
    await call(token, "sendMessage", { text: "a private thing" });
    await call(token, "getState");
    expect(lines).toEqual(["Phone: sendMessage"]);
  });

  it("tells the doctor how it is, without waiting long for Windows", async () => {
    const system = { program: "C:\\ARIA.exe", run: () => new Promise<string>(() => {}), runElevated: async () => {} };
    await start({ firewall: windowsFirewall(system) });
    await add();
    lan.setPin("123456");
    expect(await lan.view(20)).toMatchObject({ enabled: true, added: 1, hasPin: true, items: [{ id: "listening", ok: true }] });
    await lan.set({ enabled: false });
    expect(await lan.view(20)).toMatchObject({ enabled: false, items: [] });
  });

  it("keeps the PC awake while it's on, when you want that", async () => {
    const awake: boolean[] = [];
    await start({ keepAwake: (on) => void awake.push(on) });
    expect(awake).toEqual([]);
    expect((await lan.set({ keepAwake: true })).keepAwake).toBe(true);
    expect((await lan.set({ enabled: false })).keepAwake).toBe(true);
    await lan.set({ enabled: true });
    await lan.set({ keepAwake: false });
    expect(awake).toEqual([true, false, true, false]);
  });

  it("keeps the code for adding a device on the PC's screen", async () => {
    await start();
    const { token } = await add();
    actions.answers.getLanState = () => lan.state();
    const stream = await listen(token);
    lan.openPairing();
    const code = lan.state().pairing!.shortCode;
    const { value } = await call(token, "getLanState");
    await until(() => stream.got.some((m) => m.kind === "event"));
    expect(value).toMatchObject({ enabled: true });
    expect(JSON.stringify([value, stream.got])).not.toContain(code);
    expect(events.at(-1)!.pairing!.shortCode).toBe(code);
    stream.close();
  });

  it("shows what a device says of its browser, and gives it nothing for that (D113)", async () => {
    actions = fakeActions({ savePolicyRules: "sensitive" });
    await start();
    const phone = await add("look");
    const laptop = await add();
    const trusts = () => lan.state().devices.map((d) => d.trusts);
    const says = (token: string, value: unknown) => ask({ path: "/api/presence", body: { visible: true, trusts: value }, token, headers: { "x-aria-page": "page-0001" } });
    expect(trusts()).toEqual([undefined, undefined]);
    const stream = await listen(phone.token, "page-0001", "visible=1&trusts=0");
    expect(trusts()).toEqual([false, undefined]);
    events.length = 0;
    await says(phone.token, true);
    expect(trusts()).toEqual([true, undefined]);
    // The PC's window hears it once.
    expect(events).toHaveLength(1);
    await says(phone.token, true);
    for (const nothing of [undefined, null, "yes", 1]) await says(phone.token, nothing);
    expect(events).toHaveLength(1);
    expect(trusts()).toEqual([true, undefined]);
    expect(await call(phone.token, "startTask", {})).toMatchObject({ refused: "look" });
    await says(laptop.token, true);
    expect(await call(laptop.token, "savePolicyRules", {})).toMatchObject({ refused: "no_pin" });
    expect((await ask({ path: "/api/presence", body: { visible: true, trusts: true } })).status).toBe(401);
    stream.close();
  });

  it("takes nobody's word for a certificate that's new", async () => {
    await start();
    const { token } = await add();
    await ask({ path: "/api/presence", body: { visible: true, trusts: true }, token });
    expect(lan.state().devices[0]!.trusts).toBe(true);
    await lan.stop();
    // The same PC and the same certificate.
    await start();
    expect(lan.state().devices[0]!.trusts).toBe(true);
    await lan.stop();
    await start({ hostname: "NEW-NAME" });
    expect(lan.state().devices[0]).toMatchObject({ name: "Phone" });
    expect(lan.state().devices[0]!.trusts).toBeUndefined();
  });

  it("knows whether someone looks at ARIA on a device", async () => {
    await start();
    const { token } = await add();
    const stream = await listen(token);
    await until(() => watched.at(-1) === true);
    const seen = (visible: boolean) => ask({ path: "/api/presence", body: { visible }, token, headers: { "x-aria-page": "page-0001" } });
    await seen(false);
    expect(watched).toEqual([true, false]);
    await seen(true);
    stream.close();
    await until(() => watched.at(-1) === false);
    expect(watched).toEqual([true, false, true, false]);
  });

  it("refuses another host's name, other kinds of requests, and bodies that are too large or broken", async () => {
    await start();
    const { token } = await add();
    expect((await ask({ path: "/", headers: { host: "evil.example" } })).status).toBe(421);
    expect((await ask({ path: "/", headers: { host: "127.0.0.1:1234" } })).status).toBe(200);
    expect((await ask({ path: "/api/call/getState", token })).status).toBe(405);
    expect((await ask({ path: "/api/call/getState", body: "{}", token, headers: { "content-type": "text/plain", "x-aria-call": randomUUID() } })).status).toBe(405);
    expect((await call(token, "notAnAction")).status).toBe(404);
    expect((await call(token, "__proto__")).status).toBe(404);
    expect((await ask({ path: "/api/call/getState", body: "{", token })).status).toBe(400);
    expect((await ask({ path: "/api/call/getState", body: "[]", token })).status).toBe(400);
    expect((await ask({ path: "/api/call/getState", body: {}, token })).status).toBe(400);
    const large = "x".repeat(1_100_000);
    expect((await ask({ path: "/api/call/sendMessage", body: { input: large }, token, headers: { "x-aria-call": randomUUID() } })).status).toBe(413);
    expect((await call(token, "savePastedAttachment", { dataBase64: large })).ok).toBe(true);
    // A settings file too, up to the size it can have, with a quote for each byte.
    expect((await call(token, "checkSettings", { text: '"'.repeat(4 * 1024 * 1024) })).ok).toBe(true);
    // Only just over it: ARIA doesn't read the rest of one that's too large, and closing on that much more can reset the connection before the answer is read.
    expect((await ask({ path: "/api/call/checkSettings", body: { input: { text: "x".repeat(9 * 1024 * 1024) } }, token, headers: { "x-aria-call": randomUUID() } })).status).toBe(413);
    // A stranger gets less room than that.
    expect((await ask({ path: "/api/pair", body: { code: "x".repeat(5_000), name: "x" } })).status).toBe(413);
  });

  it("slows down someone who guesses", async () => {
    await start();
    const { token } = await add();
    for (let i = 0; i < 30; i++) await call("B".repeat(43), "getState");
    expect((await call("B".repeat(43), "getState")).status).toBe(429);
    // The same address (here every device has it): also the right token waits its minute.
    expect((await call(token, "getState")).status).toBe(429);
  });

  it("doesn't answer this PC itself, so a task that runs here can't use it", async () => {
    own = false;
    await start();
    await expect(ask({ path: "/" })).rejects.toThrow();
  });
});
