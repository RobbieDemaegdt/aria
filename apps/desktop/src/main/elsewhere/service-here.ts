/** ARIA as a service on this very computer (Linux; docs/linux-plan.md, "One engine on a machine"): the app can be its window. */
import { existsSync } from "node:fs";
import os from "node:os";
import { isPrivateAddress, LAN_PORT, LAN_PREVIEW_PORT } from "@aria/core";
import { meet } from "./meet.ts";

interface Deps {
  exists(file: string): boolean;
  addresses(): string[];
  /** Rejects when no ARIA answers there. */
  answers(address: string): Promise<unknown>;
}

export async function serviceHere(preview: boolean, { exists = existsSync, addresses = ownAddresses, answers = meet }: Partial<Deps> = {}): Promise<{ command: string; address?: string } | undefined> {
  const kinds = [
    { command: "aria-preview", port: LAN_PREVIEW_PORT },
    { command: "aria", port: LAN_PORT },
  ];
  const found = (preview ? kinds : kinds.reverse()).find(({ command }) => exists(`/etc/systemd/system/${command}.service`));
  if (!found) return undefined;
  for (const host of addresses()) {
    const address = `https://${host}:${found.port}`;
    try {
      await answers(address);
      return { command: found.command, address };
    } catch {
      // Not on this network, or not on at all yet.
    }
  }
  return { command: found.command };
}

const ownAddresses = (): string[] =>
  Object.values(os.networkInterfaces())
    .flatMap((infos) => infos ?? [])
    .filter((info) => info.family === "IPv4" && !info.internal && isPrivateAddress(info.address))
    .map((info) => info.address);
