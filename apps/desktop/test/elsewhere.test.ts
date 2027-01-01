/** Adding an ARIA elsewhere and knowing it again (docs/linux-plan.md, Phase I): against ARIA's own server for other devices, over real HTTPS. */
import { randomBytes, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { aesCipher, LanAccess, type LanAccessOptions } from "@aria/core";
import { AppAction, appLink, FromPageMessage, readAppLink } from "@aria/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AppStore, DESKTOP_DEFAULTS, openKey, readAppFile, sealKey, type KnownAria } from "../src/main/elsewhere/app-file.ts";
import { addressOf, giveCode, meet, post, waitForKey } from "../src/main/elsewhere/meet.ts";
import { serviceHere } from "../src/main/elsewhere/service-here.ts";
import { waitForAnswer } from "../src/main/elsewhere/sign-in.ts";
import { isThatAria } from "../src/main/elsewhere/trust.ts";

const running: LanAccess[] = [];
const temps: string[] = [];
const servers: https.Server[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((lan) => lan.stop()));
  for (const server of servers.splice(0)) server.close();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** An ARIA somewhere, with its own certificates. */
async function aria(hostname = "homeserver") {
  let settings: ReturnType<LanAccessOptions["settings"]["read"]> = { enabled: false, devices: [] };
  let secrets: ReturnType<LanAccessOptions["secrets"]["read"]>;
  const lan = new LanAccess({
    settings: { read: () => settings, write: (next) => void (settings = next) },
    secrets: { read: () => secrets, write: (next) => void (secrets = next) },
    actions: () => ({}) as ReturnType<LanAccessOptions["actions"]>,
    webRoot: os.tmpdir(),
    port: 0,
    emit: () => undefined,
    watched: () => undefined,
    log: () => undefined,
    addresses: () => [{ address: "127.0.0.1", adapter: "wg0" }],
    allowOwnAddress: true,
    hostname,
  });
  running.push(lan);
  await lan.start();
  const { addresses } = await lan.set({ enabled: true });
  return { lan, address: addresses[0]!, kept: () => secrets! };
}

describe("the link for the app", () => {
  const fingerprint = randomBytes(32).toString("hex").toUpperCase().match(/../g)!.join(":");
  it("has the fingerprint of that ARIA, and is a phone's link all the same", () => {
    const link = appLink("https://192.168.1.5:47800/#add=abc-DEF_1", fingerprint);
    expect(link).toMatch(/^https:\/\/192\.168\.1\.5:47800\/#add=abc-DEF_1&ca=[\w-]{43}$/);
    expect(readAppLink(` ${link}\n`)).toEqual({ address: "https://192.168.1.5:47800", code: "abc-DEF_1", fingerprint });
    expect(readAppLink("https://homeserver.local:47800/#add=abcd")).toEqual({ address: "https://homeserver.local:47800", code: "abcd" });
  });

  it("is nothing else", () => {
    for (const text of ["", "hello", "https://192.168.1.5:47800/", "http://192.168.1.5/#add=abcd", "https://me@192.168.1.5/#add=abcd", "https://192.168.1.5/#add=abcd&ca=short", "https://192.168.1.5/#add=a b c d"]) {
      expect(readAppLink(text), text).toBeUndefined();
    }
  });
});

describe("meeting an ARIA elsewhere", () => {
  it("knows it by its authority, gives the code, and gets its key once you said yes there", async () => {
    const { lan, address } = await aria();
    const { pairing } = lan.openPairing();
    const { code, fingerprint } = readAppLink(pairing!.links[0]!.appLink!)!;
    const met = await meet(address);
    expect(met).toMatchObject({ name: "homeserver", fingerprint });
    const { request, digits } = await giveCode(address, met.authority, { code, name: "Laptop (app)", timeZone: "Europe/Brussels" });
    expect(lan.state().pairing!.request).toMatchObject({ name: "Laptop (app)", digits });
    const key = waitForKey(address, met.authority, request, { stopped: () => false, everyMs: 10 });
    lan.decidePairing(lan.state().pairing!.request!.id, true);
    expect(await key).toMatch(/^[\w-]{20,100}$/);
  });

  it("says why when the code is wrong, you said no, or it's stopped", async () => {
    const { lan, address } = await aria();
    const { authority } = await meet(address);
    lan.openPairing();
    await expect(giveCode(address, authority, { code: "AAAA-AAAA", name: "x" })).rejects.toThrow("isn't the code");
    const { request } = await giveCode(address, authority, { code: lan.state().pairing!.shortCode, name: "x" });
    expect(await waitForKey(address, authority, request, { stopped: () => true, everyMs: 5 })).toBeUndefined();
    lan.decidePairing(lan.state().pairing!.request!.id, false);
    await expect(waitForKey(address, authority, request, { stopped: () => false, everyMs: 5 })).rejects.toThrow("wasn't let in");
  });

  it("takes nothing from another ARIA in its place, or from what isn't one", async () => {
    const { address, kept } = await aria();
    const other = await aria();
    const mine = new X509Certificate(kept().authority.cert);
    await expect(post(other.address, mine.toString(), "pair", {})).rejects.toThrow("Something else answers");
    const shown = new X509Certificate(other.kept().server.cert);
    const [host, now] = ["127.0.0.1", Date.now()];
    expect(isThatAria(new X509Certificate(kept().server.cert), mine, host, now)).toBe(true);
    expect(isThatAria(shown, mine, host, now)).toBe(false);
    // Another address, another day, the authority itself, and nothing at all.
    expect(isThatAria(new X509Certificate(kept().server.cert), mine, "127.0.0.2", now)).toBe(false);
    expect(isThatAria(new X509Certificate(kept().server.cert), mine, "homeserver.local", now)).toBe(true);
    expect(isThatAria(new X509Certificate(kept().server.cert), mine, "other.local", now)).toBe(false);
    expect(isThatAria(new X509Certificate(kept().server.cert), mine, host, now + 400 * 86_400_000)).toBe(false);
    expect(isThatAria(mine, mine, host, now)).toBe(false);
    expect(isThatAria(undefined, mine, host, now)).toBe(false);

    // A website with a certificate of its own: that one alone, without an authority of an ARIA.
    const website = https.createServer({ key: kept().authority.key, cert: kept().authority.cert }, (_req, res) => res.end("hi"));
    servers.push(website);
    await new Promise<void>((resolve) => website.listen(0, "127.0.0.1", resolve));
    await expect(meet(`https://127.0.0.1:${(website.address() as AddressInfo).port}`)).rejects.toThrow("isn't an ARIA");
    await expect(meet("https://127.0.0.1:1")).rejects.toThrow("Nothing answers");
    expect(address).toMatch(/^https:/);
  });

  it("doesn't drink in whatever a server pours back, even behind the right certificate", async () => {
    const { kept } = await aria();
    const authority = kept().authority.cert;
    // A real ARIA's certificate chain, so the connection is trusted, in front of a server that answers with far more than an answer ever is.
    let poured = 0;
    const flood = https.createServer({ key: kept().server.key, cert: kept().server.cert + authority }, (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      const chunk = "x".repeat(64 * 1024);
      const pour = () => {
        while (poured < 8 * 1024 * 1024 && res.write(chunk)) poured += chunk.length;
        if (poured < 8 * 1024 * 1024) res.once("drain", pour);
        else res.end();
      };
      res.on("error", () => undefined);
      pour();
    });
    servers.push(flood);
    await new Promise<void>((resolve) => flood.listen(0, "127.0.0.1", resolve));
    const address = `https://127.0.0.1:${(flood.address() as AddressInfo).port}`;
    await expect(post(address, authority, "claim", { request: "x" })).rejects.toThrow();
    // It was cut off well before all of it arrived.
    expect(poured).toBeLessThan(2 * 1024 * 1024);
  });

  it("only goes to your own network", () => {
    expect(addressOf("192.168.1.5:47800")).toBe("https://192.168.1.5:47800");
    expect(addressOf(" https://homeserver.local:47800/x?y ")).toBe("https://homeserver.local:47800");
    for (const text of ["", "https://example.com", "https://8.8.8.8:47800", "http://192.168.1.5", "https://me@192.168.1.5", "https://homeserver", "javascript:alert(1)"]) expect(() => addressOf(text), text).toThrow();
  });
});

describe("what the app keeps", () => {
  const key = "k".repeat(43);
  const one = async (): Promise<KnownAria> => {
    const { kept } = await aria();
    return { id: "a1", name: "homeserver", address: "https://192.168.1.5:47800", authority: kept().authority.cert, key: "c2VhbGVk" };
  };

  it("is yours alone, whole or not at all, and comes back as it was", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "aria-app-file-"));
    temps.push(dir);
    const file = path.join(dir, "app.json");
    const store = new AppStore(file);
    expect([store.existed, store.get()]).toEqual([false, { here: true, selected: "here", known: [], desktop: DESKTOP_DEFAULTS }]);
    const known = await one();
    store.set({ known: [known], selected: "a1", here: false });
    store.change("a1", { name: "server", ssh: "aria@homeserver" });
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    const again = new AppStore(file);
    expect([again.existed, again.get()]).toEqual([true, { here: false, selected: "a1", known: [{ ...known, name: "server", ssh: "aria@homeserver" }], desktop: DESKTOP_DEFAULTS }]);
    again.set({ desktop: { ...DESKTOP_DEFAULTS, outlookOpenIn: "window" } });
    expect(new AppStore(file).get().desktop.outlookOpenIn).toBe("window");
    again.change("a1", { ssh: undefined });
    // The entry, not the text: the certificate's letters are random, and "ssh" can be among them.
    expect(JSON.parse(readFileSync(file, "utf8")).known).toEqual([{ ...known, name: "server" }]);
    writeFileSync(file, "{ not whole");
    expect(new AppStore(file).get().here).toBe(true);
  });

  it("leaves out what isn't right in it", async () => {
    const good = await one();
    const bad = [{ ...good, address: "https://example.com" }, { ...good, authority: "x" }, { ...good, id: "here" }, { ...good, id: "../x" }, { ...good, key: "" }, null, 7];
    expect(readAppFile(JSON.stringify({ known: [...bad, good, { ...good, id: "a2", ssh: "-oProxyCommand=x", microphone: "yes" }], selected: "gone", here: false })).known).toEqual([good, { ...good, id: "a2" }]);
    expect(readAppFile(JSON.stringify({ known: [good], selected: "gone", here: false })).selected).toBe("a1");
    expect(readAppFile(JSON.stringify({ known: [good], selected: "gone" })).selected).toBe("here");
  });

  it("has a key only with the system's help", () => {
    let secret: Buffer | undefined = randomBytes(32);
    const cipher = { ...aesCipher(() => secret), why: (what: string) => `Your keyring is locked, so ARIA can't ${what} yet.` };
    const sealed = sealKey(cipher, key);
    expect(Buffer.from(sealed, "base64").toString("latin1")).not.toContain(key);
    expect(openKey(cipher, sealed)).toBe(key);
    expect(openKey(cipher, "AAAA")).toBeUndefined();
    secret = undefined;
    expect(openKey(cipher, sealed)).toBeUndefined();
    expect(() => sealKey(cipher, key)).toThrow("can't keep the key to another ARIA yet");
  });
});

describe("what a page may say to the app", () => {
  it("is this list, whole and of a size", () => {
    const good = [
      { say: "hello", v: 1 },
      { say: "toast", id: "t", title: "A question", body: "", silent: false, taskId: "T-1" },
      { say: "needsYou", count: 2 },
      { say: "quick", open: true },
      { say: "folder", path: "/var/lib/aria/worktrees/a b" },
      { say: "signIn", server: "Mail", page: "https://login.example/authorize" },
    ];
    for (const message of good) expect(FromPageMessage.safeParse(message).success, message.say).toBe(true);
    const bad = [
      { say: "exec", command: "calc" },
      { say: "hello", v: 2 },
      { say: "hello", v: 1, more: 1 },
      { say: "toast", id: "t", title: "x".repeat(301), body: "", silent: false },
      { say: "toast", id: "t", title: "x", body: "", silent: false, icon: "file:///etc/passwd" },
      { say: "needsYou", count: -1 },
      { say: "needsYou", count: 1.5 },
      { say: "folder", path: "C:\\x" },
      { say: "folder", path: "--install-extension" },
      null,
      "hello",
    ];
    for (const message of bad) expect(FromPageMessage.safeParse(message).success, JSON.stringify(message)).toBe(false);
  });

  it("and the window asks the app for these", () => {
    expect(AppAction.safeParse({ do: "rename", id: "a", name: " server " })).toMatchObject({ data: { name: "server" } });
    for (const action of [{ do: "rename", id: "a", name: " " }, { do: "here" }, { do: "choose", what: "nothing" }, { do: "desktop", patch: { startAtLogin: "yes" } }]) expect(AppAction.safeParse(action).success, JSON.stringify(action)).toBe(false);
  });
});

describe("waiting for a sign-in's answer, for an ARIA elsewhere", () => {
  const freePort = async (): Promise<number> => {
    const server = http.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    return port;
  };
  const pageFor = (back: string) => `https://login.example.invalid/authorize?client_id=aria&state=s1&redirect_uri=${encodeURIComponent(back)}`;
  const get = (url: string) =>
    new Promise<number>((resolve, reject) => {
      http.get(url, { agent: false }, (res) => (res.resume(), resolve(res.statusCode!))).on("error", reject);
    });

  it("takes the one answer, on the port the page names, and stops", async () => {
    const port = await freePort();
    const waiting = (await waitForAnswer(pageFor(`http://127.0.0.1:${port}/callback`)))!;
    const at = `http://127.0.0.1:${port}`;
    // Others knock too: a browser's icon, and an answer to another sign-in.
    expect([await get(`${at}/favicon.ico`), await get(`${at}/callback?code=x&state=other`)]).toEqual([400, 400]);
    expect(await get(`${at}/callback?code=x&state=s1`)).toBe(200);
    expect(await waiting.answer).toBe(`${at}/callback?code=x&state=s1`);
    await expect(get(`${at}/callback?code=x&state=s1`)).rejects.toThrow();
  });

  it("not on a port of the system or one that's taken, not for another page, and not for ever", async () => {
    const port = await freePort();
    const taken = http.createServer();
    await new Promise<void>((resolve) => taken.listen(port, "127.0.0.1", resolve));
    expect(await waitForAnswer(pageFor(`http://127.0.0.1:${port}/callback`))).toBeUndefined();
    await new Promise((resolve) => taken.close(resolve));
    expect(await waitForAnswer(pageFor("http://127.0.0.1:80/callback"))).toBeUndefined();
    expect(await waitForAnswer(pageFor("https://aria.example/callback"))).toBeUndefined();
    expect(await waitForAnswer(pageFor(`http://127.0.0.1:${port}/`).replace("https:", "http:"))).toBeUndefined();
    expect(await waitForAnswer("file:///etc/passwd")).toBeUndefined();
    const waiting = (await waitForAnswer(pageFor(`http://127.0.0.1:${port}/callback`), { forMs: 20 }))!;
    expect(await waiting.answer).toBeUndefined();
  });

  it("not when another program has the port on localhost's other address, where the browser may go first", async () => {
    const port = await freePort();
    const page = pageFor(`http://localhost:${port}/callback`);
    // Another address of this machine stands for ::1, which not every machine has.
    const [own, other] = ["127.0.0.1", "127.0.0.2"];
    const taken = http.createServer();
    await new Promise<void>((resolve) => taken.listen(port, other, resolve));
    expect(await waitForAnswer(page, { localhost: [own, other] })).toBeUndefined();
    await new Promise((resolve) => taken.close(resolve));
    const both = (await waitForAnswer(page, { localhost: [own, other] }))!;
    expect(await get(`http://${other}:${port}/callback?code=x&state=s1`)).toBe(200);
    expect(await both.answer).toBe(`http://localhost:${port}/callback?code=x&state=s1`);
    // The real two: a machine without IPv6 only has the first, and that's enough.
    const one = (await waitForAnswer(page))!;
    expect(await get(`http://${own}:${port}/callback?code=x&state=s1`)).toBe(200);
    expect(await one.answer).toBeDefined();
  });
});

describe("the service on this computer", () => {
  const units = (...names: string[]) => (file: string) => names.some((name) => file === `/etc/systemd/system/${name}.service`);
  const addresses = () => ["192.168.1.5", "10.8.0.1"];
  const refuse = async () => {
    throw new Error("Nothing answers");
  };

  it("is found by its unit, of the same edition first, with the address where it answers", async () => {
    expect(await serviceHere(false, { exists: units(), addresses, answers: refuse })).toBeUndefined();
    expect(await serviceHere(false, { exists: units("aria", "aria-preview"), addresses, answers: refuse })).toEqual({ command: "aria" });
    const tried: string[] = [];
    const answers = async (address: string) => {
      tried.push(address);
      if (!address.includes("10.8.0.1")) throw new Error("Nothing answers");
    };
    expect(await serviceHere(true, { exists: units("aria", "aria-preview"), addresses, answers })).toEqual({ command: "aria-preview", address: "https://10.8.0.1:47801" });
    expect(tried).toEqual(["https://192.168.1.5:47801", "https://10.8.0.1:47801"]);
  });
});
