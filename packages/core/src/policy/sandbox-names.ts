/**
 * Whether a task in the sandbox can look up names on this Linux (docs/linux-plan.md, "The sandbox"). The sandbox has a network of its own,
 * and the system's settings for names. With `systemd-resolved`, as on Ubuntu, those say that the name server is this PC's own address
 * (127.0.0.53), and in the sandbox nobody answers there. So a task has the internet and finds no address, and `npm install` fails. Fedora
 * has its programs ask that service over a socket instead, which the sandbox has. On Ubuntu a small package does that.
 *
 * ARIA's own `.deb` doesn't bring the package. It takes `systemd-resolved` along, and where that isn't used, as on Debian, it would take over
 * how the whole system looks up names. There the sandbox needs neither.
 */
import { existsSync, readFileSync } from "node:fs";
import { nameServiceDoors } from "./sandbox.ts";

export interface NameTrouble {
  /** Why, as the rest of a sentence. */
  reason: string;
  /** What to do about it, in Markdown. */
  fix: string;
}

export interface NameSettings {
  read?: (file: string) => string;
  exists?: (file: string) => boolean;
  doors?: () => string[];
}

const LOOPBACK = /^(?:127\.|::1$|0\.0\.0\.0$)/;

/** Why a task that has the internet can't look up a name here. Undefined: it can, or this PC can't either. */
export function nameTrouble({ read = (file) => readFileSync(file, "utf8"), exists = existsSync, doors = nameServiceDoors }: NameSettings = {}): NameTrouble | undefined {
  let resolv: string;
  let hosts: string[];
  try {
    resolv = read("/etc/resolv.conf");
    hosts = /^\s*hosts:(.*)$/m.exec(read("/etc/nsswitch.conf"))?.[1]?.replace(/#.*/, "").trim().split(/\s+/) ?? [];
  } catch {
    // Another kind of system, or no settings at all: nothing ARIA knows to say.
    return undefined;
  }
  const servers = [...resolv.matchAll(/^\s*nameserver\s+(\S+)/gm)].map((match) => match[1]!);
  // One that's on the network answers in the sandbox too, also when it isn't the first.
  if (servers.length === 0 || servers.some((server) => !LOOPBACK.test(server))) return undefined;
  const service = doors().some((door) => door.endsWith("/io.systemd.Resolve"));
  if (service && hosts.includes("resolve")) return undefined;
  const reason = `the name server in /etc/resolv.conf is this PC's own address (${servers[0]}), and the sandbox has a network of its own`;
  if (service && exists("/usr/bin/apt")) return { reason, fix: "Run `sudo apt install libnss-resolve`. Tasks find names right after that." };
  if (service) return { reason, fix: "Put `resolve [!UNAVAIL=return]` before `dns` on the `hosts:` line of /etc/nsswitch.conf. It comes with systemd, sometimes as a package `nss-resolve`." };
  return { reason, fix: "Have /etc/resolv.conf name a server on your network as well, such as your router." };
}
