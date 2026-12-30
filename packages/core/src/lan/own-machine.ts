/**
 * Whose connection it is, when it comes from the machine ARIA runs on (docs/linux-plan.md, "One engine on a machine"). ARIA keeps its own
 * machine out, because a task there could knock on the door. On a server with a user for ARIA alone, Linux can tell them apart: a task is
 * always that user, and you are another one.
 */
import { readFileSync } from "node:fs";

/** The two ends of a connection, seen from the server. */
export interface Ends {
  remoteAddress?: string | undefined;
  remotePort?: number | undefined;
  localAddress?: string | undefined;
  localPort?: number | undefined;
}

export interface OwnMachineDeps {
  /** ARIA's own user. */
  uid: number;
  read?: (file: string) => string;
}

const plain = (address: string) => address.replace(/^::ffff:/i, "");

/** An address as `/proc/net/tcp` writes it: each four bytes the other way round, in hexadecimal. */
function inProc(address: string, port: number, six: boolean): string {
  const four = address
    .split(".")
    .reverse()
    .map((byte) => Number(byte).toString(16).padStart(2, "0"))
    .join("");
  return `${six ? "0000000000000000FFFF0000" : ""}${four}:${port.toString(16).padStart(4, "0")}`.toUpperCase();
}

/**
 * The user behind an open connection. Undefined when it can't be told: also for one that's closed already, whose line says `root`.
 */
export function connectionUser(ends: Ends, read: (file: string) => string): number | undefined {
  const { remoteAddress, remotePort, localAddress, localPort } = ends;
  if (!remoteAddress || !localAddress || remotePort === undefined || localPort === undefined) return undefined;
  for (const [file, six] of [["/proc/net/tcp", false], ["/proc/net/tcp6", true]] as const) {
    let text: string;
    try {
      text = read(file);
    } catch {
      continue;
    }
    // Their end: what's remote for the server is local for them.
    const theirs = inProc(plain(remoteAddress), remotePort, six);
    const ours = inProc(plain(localAddress), localPort, six);
    for (const line of text.split("\n")) {
      const [, local, remote, state, , , , uid] = line.trim().split(/\s+/);
      // 01: open. Only then somebody holds it.
      if (local === theirs && remote === ours && state === "01" && uid !== undefined && /^\d+$/.test(uid)) return Number(uid);
    }
  }
  return undefined;
}

/** The ids a user may take on inside a container of their own (`/etc/subuid`): those are still that user. */
function borrowed(uid: number, read: (file: string) => string): Array<{ from: number; to: number }> {
  try {
    const name = read("/etc/passwd")
      .split("\n")
      .map((line) => line.split(":"))
      .find((fields) => fields[2] === String(uid))?.[0];
    return read("/etc/subuid")
      .split("\n")
      .map((line) => line.split(":"))
      .filter((fields) => fields.length === 3 && (fields[0] === name || fields[0] === String(uid)))
      .map(([, from, count]) => ({ from: Number(from), to: Number(from) + Number(count) - 1 }));
  } catch {
    // No such file: nobody has any.
    return [];
  }
}

/** Whether a connection from this machine is somebody else's than ARIA's user, and so not a task's. Not knowing means no. */
export function fromAnotherUser(ends: Ends, { uid, read = (file) => readFileSync(file, "utf8") }: OwnMachineDeps): boolean {
  const who = connectionUser(ends, read);
  if (who === undefined || who === uid) return false;
  return !borrowed(uid, read).some(({ from, to }) => who >= from && who <= to);
}
