import type os from "node:os";
import { describe, expect, it } from "vitest";
import { linuxFirewall, networksOf, zoneLetsIn } from "../src/lan/linux-firewall.ts";

const at = (address: string, netmask = "255.255.255.0"): os.NetworkInterfaceInfo[] => [
  { address, netmask, family: "IPv4", mac: "a4:5e:60:00:00:01", internal: false, cidr: null },
];
const wifi = { wlan0: at("192.168.7.5") };
const question = { port: 47_800, addresses: ["192.168.7.5"] };

/** What `firewall-cmd --list-all` says of Fedora's zone for a desktop, and of the usual one (tried with firewalld 2.1). */
const zone = (over: Partial<Record<"target" | "ports" | "rich", string>> = {}) => `public (default, active)
  target: ${over.target ?? "default"}
  ingress-priority: 0
  icmp-block-inversion: no
  interfaces: wlan0
  sources: 
  services: dhcpv6-client ssh
  ports: ${over.ports ?? ""}
  protocols: 
  forward: yes
  masquerade: no
  rich rules: 
${over.rich ?? ""}`;
const RULE = 'rule family="ipv4" source address="192.168.7.0/24" port port="47800" protocol="tcp" accept';

function setup(system: { firewalld?: string | false; ufw?: { enabled: string; policy?: string }; refuse?: boolean; adapters?: NodeJS.Dict<os.NetworkInterfaceInfo[]>; zones?: Record<string, string> }) {
  const scripts: string[] = [];
  let kept: readonly string[] = [];
  const wall = linuxFirewall({
    async run(program, args) {
      if (program !== "firewall-cmd" || system.firewalld === undefined) throw new Error("not there");
      if (args[0] === "--state") return { code: system.firewalld === false ? 252 : 0, stdout: "" };
      const adapter = /^--get-zone-of-interface=(.*)$/.exec(args[0]!)?.[1];
      if (adapter) return system.zones?.[adapter] ? { code: 0, stdout: `${system.zones[adapter]}\n` } : { code: 2, stdout: "no zone\n" };
      if (args[0] === "--get-default-zone") return { code: 0, stdout: "public\n" };
      return system.firewalld ? { code: 0, stdout: system.firewalld } : { code: 253, stdout: "" };
    },
    async runElevated(script) {
      if (system.refuse) throw new Error("refused");
      scripts.push(script);
    },
    allowed: { read: () => kept, write: (networks) => (kept = networks) },
    readFile(file) {
      if (!system.ufw) throw new Error("ENOENT");
      return file === "/etc/ufw/ufw.conf" ? `# Set to yes to start on boot.\nENABLED=${system.ufw.enabled}\nLOGLEVEL=low\n` : `IPV6=yes\nDEFAULT_INPUT_POLICY="${system.ufw.policy ?? "DROP"}"\n`;
    },
    interfaces: () => system.adapters ?? wifi,
  });
  return { wall, scripts, kept: () => kept };
}

describe("the networks a firewall has to let in", () => {
  it("are those of the addresses ARIA answers at", () => {
    const adapters = { wlan0: at("192.168.7.5"), eth0: at("10.1.130.9", "255.255.128.0"), docker0: at("172.17.0.1", "255.255.0.0") };
    expect(networksOf(["192.168.7.5", "10.1.130.9"], adapters)).toEqual([
      { adapter: "wlan0", subnet: "192.168.7.0/24" },
      { adapter: "eth0", subnet: "10.1.128.0/17" },
    ]);
    expect(networksOf([], adapters)).toEqual([]);
  });
});

describe("firewalld", () => {
  it("lets ARIA in by a range of ports, an open zone or ARIA's own rule", () => {
    expect(zoneLetsIn(zone(), "192.168.7.0/24", 47_800)).toBe(false);
    // Fedora Workstation as it comes.
    expect(zoneLetsIn(zone({ ports: "1025-65535/udp 1025-65535/tcp" }), "192.168.7.0/24", 47_800)).toBe(true);
    expect(zoneLetsIn(zone({ ports: "1025-65535/udp 8080/tcp" }), "192.168.7.0/24", 47_800)).toBe(false);
    expect(zoneLetsIn(zone({ ports: "47800/tcp" }), "192.168.7.0/24", 47_800)).toBe(true);
    expect(zoneLetsIn(zone({ target: "ACCEPT" }), "192.168.7.0/24", 47_800)).toBe(true);
    expect(zoneLetsIn(zone({ rich: `\t${RULE}` }), "192.168.7.0/24", 47_800)).toBe(true);
    // For another network, or a program next to ARIA.
    expect(zoneLetsIn(zone({ rich: `\t${RULE}` }), "192.168.8.0/24", 47_800)).toBe(false);
    expect(zoneLetsIn(zone({ rich: `\t${RULE}` }), "192.168.7.0/24", 47_801)).toBe(false);
  });

  it("gets the rule now and for the next start, in the zone the network is in", async () => {
    const { wall, scripts } = setup({ firewalld: zone(), zones: { wlan0: "home" } });
    expect(await wall.check(question)).toEqual([{ id: "firewall", ok: false, text: "firewalld has no rule for ARIA on this network, so it keeps other devices out.", fix: "firewall" }]);
    await wall.allow(question);
    expect(scripts).toEqual([`firewall-cmd --permanent --zone=home --add-rich-rule='${RULE}' && firewall-cmd --zone=home --add-rich-rule='${RULE}'`]);
  });

  it("says when only an administrator can see its rules", async () => {
    const { wall } = setup({ firewalld: "" });
    expect((await wall.check(question))![0]).toMatchObject({ ok: false, fix: "firewall", text: expect.stringContaining("only an administrator can see its rules") });
  });
});

describe("ufw", () => {
  it("gets one rule for this network, and ARIA remembers it made it", async () => {
    const { wall, scripts, kept } = setup({ firewalld: false, ufw: { enabled: "yes" } });
    expect((await wall.check(question))![0]).toMatchObject({ ok: false, fix: "firewall" });
    await wall.allow(question);
    expect(scripts).toEqual(["ufw allow proto tcp from 192.168.7.0/24 to any port 47800 comment 'ARIA: devices on this network'"]);
    expect(kept()).toEqual(["192.168.7.0/24 47800"]);
    expect(await wall.check(question)).toEqual([{ id: "firewall", ok: true, text: "ufw is on, and ARIA made its rule for this network." }]);
    // At another place there's no rule yet.
    expect((await wall.check({ ...question, port: 47_801 }))![0]!.ok).toBe(false);
  });

  it("keeps nothing when you said no", async () => {
    const { wall, kept } = setup({ ufw: { enabled: "yes" }, refuse: true });
    await expect(wall.allow(question)).rejects.toThrow("refused");
    expect(kept()).toEqual([]);
  });

  it("isn't in the way when it's off, or lets everything in", async () => {
    for (const system of [{}, { ufw: { enabled: "no" } }, { ufw: { enabled: "yes", policy: "ACCEPT" } }]) {
      expect((await setup(system).wall.check(question))![0], JSON.stringify(system)).toMatchObject({ ok: true });
    }
  });
});

it("says when the PC is on no network, and puts nothing odd in a script", async () => {
  const { wall, scripts } = setup({ ufw: { enabled: "yes" }, adapters: {} });
  expect(await wall.check(question)).toEqual([{ id: "network", ok: false, text: "This PC isn't connected to a network." }]);
  await expect(wall.allow(question)).rejects.toThrow("isn't on a network");
  const odd = setup({ firewalld: zone(), zones: { wlan0: "x; rm -rf ~" } });
  await expect(odd.wall.allow(question)).rejects.toThrow("ARIA doesn't know what to do");
  expect([...scripts, ...odd.scripts]).toEqual([]);
});
