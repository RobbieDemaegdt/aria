/** This PC on the local network: its name, its private addresses, and what Windows' firewall lets through (D101). */
import os from "node:os";
import type { LanCheckItem } from "@aria/protocol";
import { isPrivateAddress } from "./certificates.ts";

/** Adapters of virtual machines, containers and VPNs: they work, but a phone is rarely on the other side. */
const VIRTUAL = /vethernet|virtualbox|vmware|vmnet|hyper-v|wsl|docker|br-|veth|virbr|tailscale|zerotier|wireguard|tun|tap|vpn/i;

/** This PC's private IPv4 addresses, the likeliest first. 169.254.x.x only when there's no other: it means "no network yet". */
export function privateAddresses(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): string[] {
  const found: Array<{ address: string; rank: number }> = [];
  for (const [name, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (info.family !== "IPv4" || info.internal || !isPrivateAddress(info.address)) continue;
      found.push({ address: info.address, rank: (VIRTUAL.test(name) ? 2 : 0) + (/wi-?fi|wlan|wl/i.test(name) ? 0 : 1) + (info.address.startsWith("169.254.") ? 10 : 0) });
    }
  }
  const usable = found.some((f) => f.rank < 10) ? found.filter((f) => f.rank < 10) : found;
  return usable.sort((a, b) => a.rank - b.rank).map((f) => f.address);
}

/** The name other devices find this PC by (Windows answers for it), or none when the PC's name can't be one. */
export function localName(hostname: string = os.hostname()): string | undefined {
  const name = hostname.split(".")[0]!.toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name) ? `${name}.local` : undefined;
}

export const FIREWALL_RULE = "ARIA: devices on this network";

/** Text for PowerShell's single quotes. */
const quoted = (text: string) => `'${text.replace(/'/g, "''")}'`;

/**
 * What Check asks Windows, as one line of JSON: whether each network is private, and the inbound rules for ARIA's program. It
 * only reads, and needs no administrator.
 */
export function checkScript(program: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$networks = @(Get-NetConnectionProfile | ForEach-Object { @{ name = $_.Name; category = [string]$_.NetworkCategory } })",
    `$rules = @(Get-NetFirewallApplicationFilter -Program ${quoted(program)} -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Direction -eq 'Inbound' -and [string]$_.Enabled -eq 'True' } | ForEach-Object { @{ action = [string]$_.Action; profile = [string]$_.Profile } })`,
    "@{ networks = $networks; rules = $rules } | ConvertTo-Json -Compress -Depth 4",
  ].join("; ");
}

/**
 * Allow in Windows Firewall, run as administrator after Windows asked you: this program, this port, private networks and
 * their own addresses only. A block rule for ARIA (what Cancel leaves behind when Windows asks at the first start) wins over
 * any other, so those go.
 */
export function allowScript(program: string, port: number): string {
  const name = quoted(FIREWALL_RULE);
  return [
    "$ErrorActionPreference = 'Stop'",
    `Get-NetFirewallApplicationFilter -Program ${quoted(program)} -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Direction -eq 'Inbound' -and [string]$_.Action -eq 'Block' } | Remove-NetFirewallRule`,
    `Get-NetFirewallRule -DisplayName ${name} -ErrorAction SilentlyContinue | Remove-NetFirewallRule`,
    `New-NetFirewallRule -DisplayName ${name} -Direction Inbound -Action Allow -Program ${quoted(program)} -Protocol TCP -LocalPort ${port} -Profile Private -RemoteAddress LocalSubnet | Out-Null`,
  ].join("; ");
}

/** What `checkScript` said, in words. Undefined when it didn't say anything ARIA understands. */
export function readCheck(output: string): LanCheckItem[] | undefined {
  let parsed: { networks?: unknown; rules?: unknown };
  try {
    parsed = JSON.parse(output.trim()) as typeof parsed;
  } catch {
    return undefined;
  }
  // PowerShell 5.1 can write a list of one as that one.
  const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value : value && typeof value === "object" && Object.keys(value).length ? [value] : []) as T[];
  const networks = list<{ name?: string; category?: string }>(parsed.networks);
  const rules = list<{ action?: string; profile?: string }>(parsed.rules);
  const open = networks.filter((n) => n.category === "Public").map((n) => n.name ?? "?");
  const names = open.map((n) => `“${n}”`).join(" and ");
  const forPrivate = (r: { profile?: string }) => /\bAny\b|\bPrivate\b/.test(r.profile ?? "");
  const blocked = rules.some((r) => r.action === "Block" && forPrivate(r));
  const allowed = rules.some((r) => r.action === "Allow" && forPrivate(r));
  return [
    networks.length === 0
      ? { id: "network", ok: false, text: "This PC isn't connected to a network." }
      : open.length > 0
        ? { id: "network", ok: false, text: `Windows treats ${names} as a public network, so other devices can't reach this PC there. If it's your own, make it private in Windows Settings › Network & internet.` }
        : networks.every((n) => n.category === "Private")
          ? { id: "network", ok: true, text: "Windows treats this network as private." }
          : { id: "network", ok: false, text: "This is a company network. ARIA's firewall rule is for private networks only, so other devices may not reach this PC here." },
    blocked
      ? { id: "firewall", ok: false, text: "Windows Firewall blocks ARIA. That's what Cancel does when Windows asks about ARIA the first time.", fix: "firewall" }
      : allowed
        ? { id: "firewall", ok: true, text: "Windows Firewall lets devices on this network reach ARIA." }
        : { id: "firewall", ok: false, text: "Windows Firewall has no rule for ARIA yet, so it may keep other devices out.", fix: "firewall" },
  ];
}
