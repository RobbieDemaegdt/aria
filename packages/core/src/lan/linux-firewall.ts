/**
 * Check and Allow for the two firewalls Linux desktops come with: `ufw` (Ubuntu, Debian) and `firewalld` (Fedora, openSUSE). Check only
 * reads, as you. Allow makes one rule, for ARIA's port and the network this PC is on, after your desktop asked for an administrator's
 * password.
 */
import { readFileSync } from "node:fs";
import os from "node:os";
import type { LanCheckItem } from "@aria/protocol";
import type { Firewall, FirewallQuestion } from "./lan.ts";
import { FIREWALL_RULE } from "./network.ts";

export interface LinuxFirewallDeps {
  /** Runs a program and gives what it said. Rejects when it isn't there; what it exits with is an answer. */
  run(program: string, args: readonly string[]): Promise<{ code: number; stdout: string }>;
  /** Runs a script as administrator. Your desktop asks. Rejects, in words for you, when it's refused. */
  runElevated(script: string): Promise<void>;
  /** The networks ufw has ARIA's rule for: only an administrator can read them there. */
  allowed: { read(): readonly string[]; write(networks: readonly string[]): void };
  readFile?(file: string): string;
  interfaces?(): NodeJS.Dict<os.NetworkInterfaceInfo[]>;
}

interface Network {
  adapter: string;
  /** As a firewall names it: `192.168.1.0/24`. */
  subnet: string;
}

/** The networks of the addresses ARIA answers at. */
export function networksOf(addresses: readonly string[], interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>): Network[] {
  const found: Network[] = [];
  for (const [adapter, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (info.family !== "IPv4" || !addresses.includes(info.address)) continue;
      const mask = info.netmask.split(".").map(Number);
      const start = info.address.split(".").map((part, i) => Number(part) & mask[i]!);
      const bits = mask.reduce((sum, part) => sum + part.toString(2).replaceAll("0", "").length, 0);
      if (!found.some((n) => n.adapter === adapter && n.subnet === `${start.join(".")}/${bits}`)) found.push({ adapter, subnet: `${start.join(".")}/${bits}` });
    }
  }
  return found;
}

/** What goes in a script comes from the system, and is held to what such a name can be all the same. */
const plain = (word: string): string => {
  if (!/^[\w./-]+$/.test(word)) throw new Error(`ARIA doesn't know what to do with a network called ${word}.`);
  return word;
};

const richRule = (subnet: string, port: number): string => `rule family="ipv4" source address="${plain(subnet)}" port port="${port}" protocol="tcp" accept`;

/** Whether a zone, as `--list-all` describes it, lets `subnet` reach `port`. */
export function zoneLetsIn(zone: string, subnet: string, port: number): boolean {
  const line = (name: string) => new RegExp(`^\\s*${name}:[ \\t]*(.*)$`, "m").exec(zone)?.[1]?.trim() ?? "";
  if (line("target") === "ACCEPT") return true;
  const open = line("ports")
    .split(/\s+/)
    .some((entry) => {
      const [, from, to, protocol] = /^(\d+)(?:-(\d+))?\/(\w+)$/.exec(entry) ?? [];
      return protocol === "tcp" && port >= Number(from) && port <= Number(to ?? from);
    });
  return open || zone.includes(richRule(subnet, port));
}

const ok = (text: string): LanCheckItem => ({ id: "firewall", ok: true, text });
const closed = (text: string): LanCheckItem => ({ id: "firewall", ok: false, text, fix: "firewall" });

export function linuxFirewall(deps: LinuxFirewallDeps): Firewall {
  const { run, allowed } = deps;
  const readFile = deps.readFile ?? ((file) => readFileSync(file, "utf8"));
  const networks = ({ addresses }: FirewallQuestion) => networksOf(addresses, (deps.interfaces ?? os.networkInterfaces)());

  const firewalldRuns = async () => {
    try {
      return (await run("firewall-cmd", ["--state"])).code === 0;
    } catch {
      return false;
    }
  };
  const setting = (file: string, name: string): string | undefined => {
    try {
      return new RegExp(`^\\s*${name}\\s*=\\s*"?(\\w+)"?`, "m").exec(readFile(file))?.[1]?.toLowerCase();
    } catch {
      return undefined;
    }
  };
  const ufwKeepsOut = () => setting("/etc/ufw/ufw.conf", "ENABLED") === "yes" && setting("/etc/default/ufw", "DEFAULT_INPUT_POLICY") !== "accept";

  /** The zone firewalld has the adapter in. An adapter it doesn't know is in the default one. */
  const zoneOf = async (adapter: string) => {
    const its = await run("firewall-cmd", [`--get-zone-of-interface=${adapter}`]);
    if (its.code === 0 && its.stdout.trim()) return its.stdout.trim();
    return (await run("firewall-cmd", ["--get-default-zone"])).stdout.trim();
  };
  const ufwRule = ({ subnet }: Network, port: number) => `${subnet} ${port}`;

  return {
    unreadable: "ARIA couldn't read this PC's firewall settings.",
    async check(question) {
      const here = networks(question);
      if (here.length === 0) return [{ id: "network", ok: false, text: "This PC isn't connected to a network." }];
      if (await firewalldRuns()) {
        for (const { adapter, subnet } of here) {
          const zone = await run("firewall-cmd", [`--zone=${await zoneOf(adapter)}`, "--list-all"]);
          if (zone.code !== 0) return [closed("firewalld is on, and only an administrator can see its rules. It may keep other devices out.")];
          if (!zoneLetsIn(zone.stdout, subnet, question.port)) return [closed("firewalld has no rule for ARIA on this network, so it keeps other devices out.")];
        }
        return [ok("firewalld lets devices on this network reach ARIA.")];
      }
      if (ufwKeepsOut()) {
        const made = allowed.read();
        return [
          here.every((network) => made.includes(ufwRule(network, question.port)))
            ? ok("ufw is on, and ARIA made its rule for this network.")
            : closed("ufw is on, and may keep other devices out. Only an administrator can see its rules."),
        ];
      }
      return [ok("Neither ufw nor firewalld is on, so they don't keep other devices out.")];
    },
    async allow(question) {
      const here = networks(question);
      if (here.length === 0) throw new Error("This PC isn't on a network.");
      const { port } = question;
      if (await firewalldRuns()) {
        const lines: string[] = [];
        for (const { adapter, subnet } of here) {
          const add = `--zone=${plain(await zoneOf(adapter))} --add-rich-rule='${richRule(subnet, port)}'`;
          // Now, and after the next start.
          lines.push(`firewall-cmd --permanent ${add}`, `firewall-cmd ${add}`);
        }
        await deps.runElevated(lines.join(" && "));
        return;
      }
      await deps.runElevated(here.map(({ subnet }) => `ufw allow proto tcp from ${plain(subnet)} to any port ${port} comment '${FIREWALL_RULE}'`).join(" && "));
      allowed.write([...new Set([...allowed.read(), ...here.map((network) => ufwRule(network, port))])]);
    },
  };
}
