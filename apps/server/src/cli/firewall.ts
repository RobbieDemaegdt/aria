/** What this server's firewall wants. ARIA doesn't change it: it says the line that does. Read as `root`, as the `aria` command usually is. */
import type { Run } from "./programs.ts";

const name = /^[\w.@:-]{1,64}$/;

export async function firewallAdvice(run: Run, networks: readonly string[], port: number): Promise<string[]> {
  const interfaces = networks.filter((network) => name.test(network));
  const lines = [...(await ufw(run, interfaces, port)), ...(await firewalld(run, interfaces, port))];
  return lines.length > 0 ? ["", "This server's firewall may keep them out. This lets them in:", ...lines.map((line) => `  ${line}`)] : [];
}

async function ufw(run: Run, networks: readonly string[], port: number): Promise<string[]> {
  const status = await run("ufw", ["status"]);
  if (!status || status.code !== 0 || !/^Status: active/m.test(status.stdout)) return [];
  const allowed = (network: string) =>
    status.stdout.split("\n").some((line) => {
      const rule = /^(\d+)(?:\/tcp)?(?: on (\S+))?\s+ALLOW/.exec(line.trim());
      return rule !== null && Number(rule[1]) === port && (rule[2] === undefined || rule[2] === network);
    });
  return networks.filter((network) => !allowed(network)).map((network) => `sudo ufw allow in on ${network} to any port ${port} proto tcp`);
}

async function firewalld(run: Run, networks: readonly string[], port: number): Promise<string[]> {
  const state = await run("firewall-cmd", ["--state"]);
  if (state?.code !== 0) return [];
  const zones = new Set<string>();
  for (const network of networks) {
    const zone = await run("firewall-cmd", [`--get-zone-of-interface=${network}`]);
    const found = zone?.code === 0 ? zone.stdout.trim() : (await run("firewall-cmd", ["--get-default-zone"]))?.stdout.trim();
    if (!found || !name.test(found) || (await run("firewall-cmd", [`--zone=${found}`, `--query-port=${port}/tcp`]))?.code === 0) continue;
    zones.add(found);
  }
  if (zones.size === 0) return [];
  return [...[...zones].map((zone) => `sudo firewall-cmd --permanent --zone=${zone} --add-port=${port}/tcp`), "sudo firewall-cmd --reload"];
}
