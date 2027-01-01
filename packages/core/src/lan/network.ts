/** This PC on the local network: its name, its private addresses, and what Windows' firewall lets through (D109). */
import dgram from "node:dgram";
import os from "node:os";
import type { LanCheckItem } from "@aria/protocol";
import { isPrivateAddress } from "./certificates.ts";

/** Adapters of virtual machines, containers and VPNs, and the ones Windows makes for a hotspot (with a `*`): they work, but a phone is rarely on the other side. */
const VIRTUAL = /vethernet|virtualbox|vmware|vmnet|hyper-v|wsl|docker|br-|veth|virbr|tailscale|zerotier|wireguard|tun|tap|vpn|\*/i;
/**
 * The same by hardware address, since Windows calls many of them "Ethernet 2": VirtualBox and VMware on the PC itself, Hyper-V,
 * and the VPNs of OpenVPN, Cisco and Palo Alto. All zeros: a tunnel, which has none.
 */
const VIRTUAL_MAC = /^(?:0a:00:27|00:50:56:c0|00:15:5d|00:ff|00:05:9a|02:50:41|00:00:00:00:00:00)/i;

/** One of this PC's addresses, and what Windows calls the adapter that has it. */
export interface PcAddress {
  address: string;
  adapter: string;
}

/**
 * This PC's private IPv4 addresses, the likeliest one for a phone first (D112): what isn't virtual, then the one Windows reaches the
 * internet by (`routed`), then Wi-Fi. An adapter whose network is itself alone, as many VPNs have, comes last. 169.254.x.x only when
 * there's no other: it means "no network yet".
 */
export function privateAddresses(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(), routed?: string): PcAddress[] {
  const found: Array<PcAddress & { rank: number }> = [];
  for (const [adapter, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      const { address } = info;
      if (info.family !== "IPv4" || info.internal || !isPrivateAddress(address)) continue;
      const alone = info.netmask === "255.255.255.255";
      const virtual = VIRTUAL.test(adapter) || VIRTUAL_MAC.test(info.mac);
      const wifi = /wi-?fi|wlan|wl/i.test(adapter);
      found.push({ address, adapter, rank: (address.startsWith("169.254.") ? 100 : 0) + (alone ? 20 : 0) + (virtual ? 10 : 0) + (address === routed ? 0 : 5) + (wifi ? 0 : 1) });
    }
  }
  const usable = found.some((f) => f.rank < 100) ? found.filter((f) => f.rank < 100) : found;
  return usable.sort((a, b) => a.rank - b.rank).map(({ address, adapter }) => ({ address, adapter }));
}

/**
 * The address this PC goes out by, as its routes say. Connecting a UDP socket only picks the route: nothing is sent. (The address
 * is one that's kept for examples, and no computer has it.)
 */
export function routedAddress(to = "192.0.2.1"): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    const done = (address?: string) => {
      resolve(address);
      socket.close();
    };
    // Without a network there's no route.
    socket.once("error", () => done());
    socket.once("connect", () => done(socket.address().address));
    socket.connect(9, to);
  });
}

/** This PC's addresses now, the likeliest first. */
export const pcAddresses = async (): Promise<PcAddress[]> => privateAddresses(os.networkInterfaces(), await routedAddress());

/** Networks between this machine and its own containers and virtual machines: nobody's phone is on one. */
const INSIDE = /^(?:docker|br-|veth|virbr|vnet|podman|cni|flannel|cali|kube|lxcbr|lxdbr|incusbr|vethernet)/i;
/** A VPN of your own, which works at home and away. */
const OWN_VPN = /^(?:wg|wireguard)/i;

/** What a server can offer to answer on: your VPN first, and none that only its own containers are on. */
export const offeredNetworks = (addresses: readonly PcAddress[]): PcAddress[] => {
  const offered = addresses.filter(({ adapter }) => !INSIDE.test(adapter));
  return [...offered.filter(({ adapter }) => OWN_VPN.test(adapter)), ...offered.filter(({ adapter }) => !OWN_VPN.test(adapter))];
};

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
