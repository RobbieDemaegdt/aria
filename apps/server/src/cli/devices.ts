/** `aria devices` and `aria listen`: what only this server's own terminal may do about your other devices (docs/linux-plan.md). */
import type { LanDevice, LanLink, LanNetwork, LanState } from "@aria/protocol";
import { PIN_PATTERN } from "@aria/protocol";
import { renderUnicodeCompact } from "uqr";
import type { Cli } from "./main.ts";
import { firewallAdvice } from "./firewall.ts";
import { choose, Stopped, yes, type Terminal } from "./terminal.ts";

export class Usage extends Error {}

const day = (at: number): string => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(at);

export async function devices(cli: Cli, [what, ...rest]: readonly string[]): Promise<void> {
  const { api, io, command } = cli;
  switch (what) {
    case undefined:
      return list(cli, await api.getLanState());
    case "on":
      return on(cli, rest);
    case "off": {
      await api.setLanAccess({ enabled: false });
      io.say("Other devices can't reach ARIA now. They stay added.");
      return;
    }
    case "add":
      return add(cli, rest);
    case "remove": {
      const device = await find(cli, rest.join(" "));
      if (io.interactive && !(await yes(io, `Remove ${device.name}? It has to be added again to come back.`, "yes"))) return;
      await api.removeDevice({ deviceId: device.id });
      io.say(`${device.name} is removed, and out at once.`);
      return;
    }
    case "access": {
      const access = rest.at(-1);
      if (access !== "full" && access !== "look") throw new Usage(`${command} devices access <device> full|look`);
      const device = await find(cli, rest.slice(0, -1).join(" "));
      await api.setDeviceAccess({ deviceId: device.id, access });
      io.say(`${device.name} ${access === "full" ? "has full control now." : "can only look now."}`);
      return;
    }
    case "pin":
      return pin(cli, rest);
    case "unlock": {
      const device = await find(cli, rest.join(" "));
      await api.allowDevicePin({ deviceId: device.id });
      io.say(`${device.name} may try the PIN again.`);
      return;
    }
    default:
      throw new Usage(`${command} devices [on|off|add|remove|access|pin|unlock]`);
  }
}

function list({ io, command }: Cli, lan: LanState): void {
  if (!lan.enabled) io.say(`Access from other devices is off. Turn it on: sudo ${command} devices on`);
  else if (lan.problem) io.say(lan.problem);
  else io.say(`Your devices reach ARIA at ${lan.addresses.join(" or ")}`);
  if (lan.enabled && !lan.hasPin) io.say(`There's no PIN, so sensitive changes can only be done here. Set one: sudo ${command} devices pin`);
  if (lan.devices.length === 0) {
    io.say(`No device is added yet. Add one: sudo ${command} devices add`);
    return;
  }
  io.say();
  for (const [i, device] of lan.devices.entries()) {
    const notes = [
      device.access === "full" ? "full control" : "look only",
      device.connected ? "open now" : `last here ${day(device.lastSeenAt)}`,
      ...(device.pinLocked ? [`too many wrong PINs (sudo ${command} devices unlock ${i + 1})`] : []),
      ...(device.lostHost ? [`knows this server by ${device.lostHost}, which it doesn't have now: add it again`] : []),
    ];
    io.say(`${String(i + 1).padStart(3)}  ${device.name}  –  ${notes.join(", ")}`);
  }
}

/** By its number in the list or its name. */
async function find({ api, command }: Cli, which: string): Promise<LanDevice> {
  const { devices } = await api.getLanState();
  if (!which) throw new Usage(`Say which device, by its number or name. The list: sudo ${command} devices`);
  const named = devices.filter((device) => device.name.toLowerCase() === which.toLowerCase());
  if (named.length > 1) throw new Error(`${named.length} devices are called ${which}. Use the number: sudo ${command} devices`);
  const device = named[0] ?? (/^\d+$/.test(which) ? devices[Number(which) - 1] : undefined);
  if (!device) throw new Error(`There's no device "${which}". The list: sudo ${command} devices`);
  return device;
}

const described = ({ name, address }: LanNetwork): string => `${name} (${/^(?:wg|wireguard)/i.test(name) ? "your VPN, " : ""}${address ?? "not there now"})`;

/** Which networks: as said on the line, or asked. */
async function networksFor({ io, command }: Cli, lan: LanState, said: readonly string[]): Promise<string[]> {
  const networks = lan.networks ?? [];
  if (said.length > 0) {
    // One that isn't there yet is fine: a VPN can come up later.
    const unknown = said.filter((name) => !networks.some((network) => network.name === name));
    if (unknown.length > 0) io.say(`${unknown.join(" and ")} ${unknown.length === 1 ? "isn't" : "aren't"} there now. ARIA answers once ${unknown.length === 1 ? "it is" : "they are"}.`);
    return [...said];
  }
  if (networks.length === 0) throw new Error("This server is on no private network ARIA can answer on. ARIA never answers on a public address: from outside, use a VPN such as WireGuard.");
  if (!io.interactive) throw new Usage(`${command} listen <network>…, such as: ${command} listen ${networks[0]!.name}`);
  io.say("Where may ARIA be reached?");
  for (const [i, network] of networks.entries()) io.say(`${String(i + 1).padStart(3)}  ${described(network)}${network.chosen ? "  – chosen" : ""}`);
  for (;;) {
    const answer = await io.ask(`The number, or more than one [1]: `);
    const picked = (answer || "1").split(/[\s,]+/).map((part) => networks[Number(part) - 1]?.name ?? networks.find((network) => network.name === part)?.name);
    if (picked.every((name) => name !== undefined)) return [...new Set(picked as string[])];
    io.say(`Numbers from 1 to ${networks.length}, please.`);
  }
}

/** Says how it went, and what the firewall wants. */
async function said({ io, run }: Cli, lan: LanState): Promise<void> {
  if (lan.problem) throw new Error(lan.problem);
  io.say(`Your devices reach ARIA at ${lan.addresses.join(" or ")}`);
  const port = Number(new URL(lan.addresses[0]!).port);
  const advice = await firewallAdvice(run, (lan.networks ?? []).filter((network) => network.chosen && network.address).map((network) => network.name), port);
  for (const line of advice) io.say(line);
}

async function on(cli: Cli, networks: readonly string[]): Promise<void> {
  const { api, io, command } = cli;
  const before = await api.getLanState();
  const chosen = (before.networks ?? []).filter((network) => network.chosen).map((network) => network.name);
  const wanted = networks.length === 0 && chosen.length > 0 ? chosen : await networksFor(cli, before, networks);
  await said(cli, await api.setLanAccess({ enabled: true, networks: wanted }));
  if (!before.hasPin && io.interactive) {
    io.say();
    io.say("A PIN lets a device with full control make sensitive changes too, such as your rules and keys. Without one those are done here only.");
    await newPin(cli, "A PIN of 6 to 12 digits, or Enter for none: ", true);
  }
  io.say();
  io.say(`Now add a device: sudo ${command} devices add`);
}

export async function listen(cli: Cli, networks: readonly string[]): Promise<void> {
  const { api, io, command } = cli;
  const before = await api.getLanState();
  const lan = await api.setLanAccess({ networks: await networksFor(cli, before, networks) });
  if (lan.enabled) await said(cli, lan);
  else io.say(`Chosen. ARIA answers there once access from other devices is on: sudo ${command} devices on`);
}

async function pin(cli: Cli, [option]: readonly string[]): Promise<void> {
  const { api, io, command } = cli;
  if (option === "--remove") {
    await api.setLanPin({ pin: null });
    io.say("There's no PIN anymore. Sensitive changes can only be done here now.");
    return;
  }
  // Not on the line: others on this machine could read it there, and your shell keeps it.
  if (option !== undefined || !io.interactive) throw new Usage(`${command} devices pin, in a terminal, or ${command} devices pin --remove`);
  await newPin(cli, "The new PIN, 6 to 12 digits: ", false);
}

async function newPin({ api, io }: Cli, question: string, none: boolean): Promise<void> {
  for (;;) {
    const first = await io.askHidden(question);
    if (first === "" && none) return;
    if (!PIN_PATTERN.test(first)) {
      io.say("A PIN has 6 to 12 digits.");
      continue;
    }
    if ((await io.askHidden("Once more: ")) !== first) {
      io.say("Those weren't the same.");
      continue;
    }
    await api.setLanPin({ pin: first });
    io.say("The PIN is set.");
    return;
  }
}

// ── adding one ──────────────────────────────────────────────────────────────────────────────────────────────────

/** White on black whatever the terminal's colors are: that's what a camera expects. */
const code = (link: string): string =>
  renderUnicodeCompact(link, { border: 2 })
    .split("\n")
    .map((line) => `\u001b[97;40m${line}\u001b[0m`)
    .join("\n");

function show(io: Terminal, links: readonly LanLink[], shortCode: string, fingerprint: string | undefined): void {
  const [first, ...others] = links;
  if (!first) throw new Error("ARIA isn't reachable just now. Try again in a moment.");
  io.say("Scan this with your phone:");
  io.say();
  io.draw(code(first.link));
  io.say();
  io.say(`Or open https://${new URL(first.link).host} in a browser, and type this code there: ${shortCode}`);
  if (first.appLink) {
    io.say(`Or in ARIA's app on a laptop: Add an ARIA…, and paste this link there: ${first.appLink}`);
    if (fingerprint) io.say(`  With only the address and the code, the app shows a fingerprint. It has to be ${fingerprint}`);
  }
  if (others.length > 0) io.say(`Other addresses that may work: ${others.map(({ link }) => `https://${new URL(link).host}`).join(", ")}`);
  io.say();
  io.say("The browser warns the first time, since the certificate is ARIA's own. Go on past it.");
  io.say("Waiting for the device. The code works for 5 minutes. Ctrl+C stops.");
}

async function add(cli: Cli, rest: readonly string[]): Promise<void> {
  const { api, io, command, wait } = cli;
  if (rest.length > 0) throw new Usage(`${command} devices add`);
  if (!io.interactive) throw new Error("Adding a device needs a terminal: you compare four digits here.");
  const opened = await api.openPairing();
  if (!opened.pairing) throw new Error("ARIA couldn't start adding a device.");
  const stopped = wait.stopped();
  try {
    show(io, opened.pairing.links, opened.pairing.shortCode, opened.certificate?.fingerprint);
    let here = false;
    for (;;) {
      await wait.moment();
      if (stopped.now()) throw new Stopped();
      const { pairing } = await api.getLanState();
      if (!pairing) throw new Error("Adding a device was stopped.");
      if (pairing.ended) throw new Error(pairing.ended === "expired" ? "The code's 5 minutes are over. Start again for a new one." : "Too many wrong codes came in. Start again for a new one.");
      if (pairing.reached && !here) {
        here = true;
        io.say("A device is there.");
      }
      const { request } = pairing;
      if (!request) continue;
      io.say();
      io.say(`${request.name} wants to come in. It has to show these four digits:  ${request.digits}`);
      const answer = await choose(io, "Does it? [f] full control, [l] look only, [n] no: ", { f: "full", l: "look", n: "no", full: "full", look: "look", no: "no" });
      if (answer === "no") {
        await api.decidePairing({ requestId: request.id, allow: false });
        io.say("It isn't let in.");
        return;
      }
      await api.decidePairing({ requestId: request.id, allow: true, access: answer });
      io.say(`${request.name} is added, ${answer === "full" ? "with full control" : "to look only"}.`);
      await itsTimeZone(cli, request.timeZone);
      return;
    }
  } finally {
    stopped.end();
    // Also once it's in: the code is used up, and the device still gets its key.
    await api.closePairing().catch(() => undefined);
  }
}

/** A server is often set to UTC, and you're where your phone is. */
async function itsTimeZone({ api, io, command }: Cli, theirs: string | undefined): Promise<void> {
  const ours = (await api.getState()).pc?.timeZone;
  if (!theirs || !ours || ours.chosen || ours.name === theirs) return;
  io.say();
  if (await yes(io, `Its clock is on ${theirs}, this server's on ${ours.name}. Use ${theirs} for your routines, working hours and timesheet?`, "yes")) {
    await api.setTimeZone({ timeZone: theirs });
    io.say(`ARIA lives in ${theirs} now. Another one: sudo ${command} timezone <zone>`);
  }
}
