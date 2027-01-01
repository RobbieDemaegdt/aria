/**
 * The little of D-Bus that ARIA needs on Linux: ask a program of the desktop something, and hear its signals. The desktop answers there
 * whether the keyring is open, the screen locked, and an icon in the tray shown. ARIA only asks: it offers nothing on the bus itself.
 * No Electron import, so its test talks to a real bus.
 */
import net from "node:net";

/** A value and the D-Bus type it goes out as, for a variant. */
export class Variant {
  constructor(
    readonly signature: string,
    readonly value: unknown,
  ) {}
}

export interface Call {
  destination: string;
  path: string;
  interface: string;
  member: string;
  /** The types of `body`, as D-Bus writes them (`"sao"`). */
  signature?: string;
  body?: readonly unknown[];
}

export interface Signal {
  path: string;
  interface: string;
  member: string;
  body: unknown[];
}

/** What a program answered instead of a result, by the error's name (`org.freedesktop.DBus.Error.ServiceUnknown`). */
export class DBusError extends Error {
  constructor(
    readonly name: string,
    message: string,
  ) {
    super(message ? `${name}: ${message}` : name);
  }
}

const METHOD_CALL = 1;
const METHOD_RETURN = 2;
const ERROR = 3;
const SIGNAL = 4;
/** D-Bus allows 128 MB in a message; nothing ARIA asks for comes near this. */
const MAX_MESSAGE = 16 * 1024 * 1024;
const CALL_TIMEOUT_MS = 5_000;

const ALIGN: Record<string, number> = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, s: 4, o: 4, g: 1, a: 4, "(": 8, "{": 8, v: 1, h: 4 };

/** The first whole type in a signature: `a{sv}` of `a{sv}u`. */
function firstType(signature: string): string {
  const start = signature[0];
  if (start === "a") return `a${firstType(signature.slice(1))}`;
  if (start === "(" || start === "{") {
    let depth = 0;
    for (let i = 0; i < signature.length; i++) {
      if (signature[i] === "(" || signature[i] === "{") depth++;
      else if (signature[i] === ")" || signature[i] === "}") depth--;
      if (depth === 0) return signature.slice(0, i + 1);
    }
  }
  if (start === undefined || !(start in ALIGN) || start === "(" || start === "{") throw new Error(`Not a D-Bus signature: ${signature}`);
  return start;
}

function typesOf(signature: string): string[] {
  const types: string[] = [];
  for (let rest = signature; rest; rest = rest.slice(types.at(-1)!.length)) types.push(firstType(rest));
  return types;
}

/** Writes values as D-Bus wants them, little-endian, each at a multiple of its own size. */
class Writer {
  private readonly parts: Buffer[] = [];
  length = 0;

  private push(part: Buffer): void {
    this.parts.push(part);
    this.length += part.length;
  }

  align(size: number): void {
    const over = this.length % size;
    if (over) this.push(Buffer.alloc(size - over));
  }

  uint32(value: number): void {
    this.align(4);
    const part = Buffer.alloc(4);
    part.writeUInt32LE(value);
    this.push(part);
  }

  raw(part: Buffer): void {
    this.push(part);
  }

  write(type: string, value: unknown): void {
    this.align(ALIGN[type[0]!]!);
    switch (type[0]) {
      case "y":
        this.push(Buffer.from([Number(value)]));
        return;
      case "b":
        this.uint32(value ? 1 : 0);
        return;
      case "u":
        this.uint32(Number(value));
        return;
      case "i": {
        const part = Buffer.alloc(4);
        part.writeInt32LE(Number(value));
        this.push(part);
        return;
      }
      case "x":
      case "t": {
        const part = Buffer.alloc(8);
        if (type === "x") part.writeBigInt64LE(BigInt(value as number));
        else part.writeBigUInt64LE(BigInt(value as number));
        this.push(part);
        return;
      }
      case "s":
      case "o": {
        const text = Buffer.from(String(value), "utf8");
        this.uint32(text.length);
        this.push(Buffer.concat([text, Buffer.alloc(1)]));
        return;
      }
      case "g": {
        const text = Buffer.from(String(value), "latin1");
        this.push(Buffer.concat([Buffer.from([text.length]), text, Buffer.alloc(1)]));
        return;
      }
      case "v": {
        const { signature, value: inner } = value as Variant;
        this.write("g", signature);
        this.write(signature, inner);
        return;
      }
      case "(":
      case "{": {
        const types = typesOf(type.slice(1, -1));
        (value as unknown[]).forEach((item, i) => this.write(types[i]!, item));
        return;
      }
      case "a": {
        const item = type.slice(1);
        const items = new Writer();
        // The padding before the first item isn't counted, and where it starts matters for the rest: this keeps the offsets as they'll be.
        const start = this.length + 4;
        items.length = start;
        items.align(ALIGN[item[0]!]!);
        const from = items.length;
        for (const one of value as unknown[]) items.write(item, one);
        this.uint32(items.length - from);
        this.push(items.bytes());
        return;
      }
      default:
        throw new Error(`ARIA doesn't write D-Bus' type ${type}`);
    }
  }

  bytes(): Buffer {
    return Buffer.concat(this.parts);
  }
}

class Reader {
  private at: number;
  constructor(
    private readonly data: Buffer,
    private readonly little: boolean,
    at = 0,
  ) {
    this.at = at;
  }

  align(size: number): void {
    this.at = Math.ceil(this.at / size) * size;
  }

  private take(size: number): Buffer {
    if (this.at + size > this.data.length) throw new Error("A D-Bus message ended early");
    const part = this.data.subarray(this.at, this.at + size);
    this.at += size;
    return part;
  }

  uint32(): number {
    this.align(4);
    const part = this.take(4);
    return this.little ? part.readUInt32LE() : part.readUInt32BE();
  }

  read(type: string): unknown {
    const size = ALIGN[type[0]!]!;
    this.align(size);
    const { little } = this;
    switch (type[0]) {
      case "y":
        return this.take(1)[0];
      case "b":
        return this.uint32() !== 0;
      case "n":
        return little ? this.take(2).readInt16LE() : this.take(2).readInt16BE();
      case "q":
        return little ? this.take(2).readUInt16LE() : this.take(2).readUInt16BE();
      case "i":
        return little ? this.take(4).readInt32LE() : this.take(4).readInt32BE();
      case "u":
      case "h":
        return this.uint32();
      case "x":
        return Number(little ? this.take(8).readBigInt64LE() : this.take(8).readBigInt64BE());
      case "t":
        return Number(little ? this.take(8).readBigUInt64LE() : this.take(8).readBigUInt64BE());
      case "d":
        return little ? this.take(8).readDoubleLE() : this.take(8).readDoubleBE();
      case "s":
      case "o": {
        const text = this.take(this.uint32()).toString("utf8");
        this.take(1);
        return text;
      }
      case "g": {
        const text = this.take(this.take(1)[0]!).toString("latin1");
        this.take(1);
        return text;
      }
      case "v":
        // Only what's in it: what ARIA asks for has one type.
        return this.read(firstType(this.read("g") as string));
      case "(":
      case "{":
        return typesOf(type.slice(1, -1)).map((inner) => this.read(inner));
      case "a": {
        const item = type.slice(1);
        const length = this.uint32();
        this.align(ALIGN[item[0]!]!);
        const end = this.at + length;
        const items: unknown[] = [];
        while (this.at < end) items.push(this.read(item));
        return items;
      }
      default:
        throw new Error(`ARIA doesn't read D-Bus' type ${type}`);
    }
  }

  all(signature: string): unknown[] {
    return typesOf(signature).map((type) => this.read(type));
  }
}

/** Header fields by their number: path, interface, member, error name, reply serial, destination, sender, signature. */
const FIELD = { path: 1, interface: 2, member: 3, error: 4, replyTo: 5, destination: 6, sender: 7, signature: 8 } as const;

export function encodeCall(serial: number, call: Call): Buffer {
  const body = new Writer();
  typesOf(call.signature ?? "").forEach((type, i) => body.write(type, call.body?.[i]));
  const bytes = body.bytes();
  const header = new Writer();
  header.raw(Buffer.from([0x6c, METHOD_CALL, 0, 1]));
  header.uint32(bytes.length);
  header.uint32(serial);
  header.write("a(yv)", [
    [FIELD.path, new Variant("o", call.path)],
    [FIELD.interface, new Variant("s", call.interface)],
    [FIELD.member, new Variant("s", call.member)],
    [FIELD.destination, new Variant("s", call.destination)],
    ...(call.signature ? [[FIELD.signature, new Variant("g", call.signature)]] : []),
  ]);
  header.align(8);
  return Buffer.concat([header.bytes(), bytes]);
}

interface Message {
  type: number;
  fields: Map<number, unknown>;
  body: unknown[];
}

/** The first message in `data` and what comes after it, or nothing while it isn't all there. */
export function decodeMessage(data: Buffer): { message: Message; rest: Buffer } | undefined {
  if (data.length < 16) return undefined;
  const little = data[0] === 0x6c;
  const uint32 = (at: number) => (little ? data.readUInt32LE(at) : data.readUInt32BE(at));
  const header = Math.ceil((16 + uint32(12)) / 8) * 8;
  const total = header + uint32(4);
  if (total > MAX_MESSAGE) throw new Error("A D-Bus message is too long");
  if (data.length < total) return undefined;
  const fields = new Map(new Reader(data.subarray(0, header), little, 12).read("a(yv)") as Array<[number, unknown]>);
  const body = new Reader(data.subarray(header, total), little).all((fields.get(FIELD.signature) as string | undefined) ?? "");
  return { message: { type: data[1]!, fields, body }, rest: data.subarray(total) };
}

/** The sockets an address names, in the order to try them (`unix:path=/run/user/1000/bus;unix:abstract=…`). */
export function socketsOf(address: string): string[] {
  const sockets: string[] = [];
  for (const one of address.split(";")) {
    const [transport, rest = ""] = [one.slice(0, one.indexOf(":")), one.slice(one.indexOf(":") + 1)];
    if (transport !== "unix") continue;
    for (const pair of rest.split(",")) {
      const [key, value = ""] = pair.split("=", 2);
      if (!value) continue;
      const name = decodeURIComponent(value);
      if (key === "path") sockets.push(name);
      // Linux' sockets without a file have a name that starts with a NUL.
      else if (key === "abstract") sockets.push(`\0${name}`);
    }
  }
  return sockets;
}

/** Your session's bus, where the desktop's programs are. */
export const sessionAddress = (env: NodeJS.ProcessEnv = process.env): string =>
  env.DBUS_SESSION_BUS_ADDRESS || `unix:path=${env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 0}`}/bus`;

/** The computer's bus, where systemd is. */
export const systemAddress = (env: NodeJS.ProcessEnv = process.env): string => env.DBUS_SYSTEM_BUS_ADDRESS || "unix:path=/run/dbus/system_bus_socket";

export class DBus {
  private serial = 0;
  private data: Buffer = Buffer.alloc(0);
  private readonly waiting = new Map<number, { resolve(body: unknown[]): void; reject(error: Error): void; timer: NodeJS.Timeout | undefined }>();
  private readonly listeners = new Set<(signal: Signal) => void>();
  private readonly closed = new Set<() => void>();
  private over: Error | undefined;

  private constructor(private readonly socket: net.Socket) {}

  /** Connects to the first socket that answers. Rejects when there's no bus. */
  static async connect(address: string): Promise<DBus> {
    let failed: unknown = new Error(`No D-Bus socket in ${address}`);
    for (const path of socketsOf(address)) {
      try {
        const socket = await DBus.open(path);
        const bus = new DBus(socket);
        bus.listen();
        await bus.call({ destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", interface: "org.freedesktop.DBus", member: "Hello" });
        return bus;
      } catch (error) {
        failed = error;
      }
    }
    throw failed;
  }

  /** Says who asks: the socket itself tells the bus which user this is. */
  private static open(path: string): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ path });
      const timer = setTimeout(() => socket.destroy(new Error("The D-Bus socket doesn't answer")), CALL_TIMEOUT_MS);
      let said = "";
      const hear = (chunk: Buffer) => {
        said += chunk.toString("latin1");
        if (!said.includes("\r\n")) return;
        socket.off("data", hear);
        clearTimeout(timer);
        if (!said.startsWith("OK ")) {
          socket.destroy(new Error("D-Bus didn't let ARIA in"));
          return;
        }
        socket.off("error", reject);
        socket.write("BEGIN\r\n");
        resolve(socket);
      };
      socket.on("error", reject);
      socket.on("data", hear);
      socket.on("connect", () => socket.write(`\0AUTH EXTERNAL ${Buffer.from(String(process.getuid?.() ?? 0)).toString("hex")}\r\n`));
    });
  }

  private listen(): void {
    this.socket.on("data", (chunk: Buffer) => {
      this.data = this.data.length ? Buffer.concat([this.data, chunk]) : chunk;
      try {
        for (let next = decodeMessage(this.data); next; next = decodeMessage(this.data)) {
          this.data = next.rest;
          this.hear(next.message);
        }
      } catch (error) {
        this.socket.destroy(error as Error);
      }
    });
    this.socket.on("error", (error) => this.end(error));
    this.socket.on("close", () => this.end(new Error("The D-Bus connection closed")));
    // Asking the desktop something never keeps ARIA from quitting.
    this.socket.unref();
  }

  private end(error: Error): void {
    if (this.over) return;
    this.over = error;
    for (const { reject, timer } of this.waiting.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.waiting.clear();
    this.listeners.clear();
    for (const tell of this.closed) tell();
  }

  private hear({ type, fields, body }: Message): void {
    if (type === SIGNAL) {
      const signal = { path: String(fields.get(FIELD.path)), interface: String(fields.get(FIELD.interface)), member: String(fields.get(FIELD.member)), body };
      for (const listener of this.listeners) listener(signal);
      return;
    }
    const replyTo = fields.get(FIELD.replyTo) as number;
    const asked = this.waiting.get(replyTo);
    if (!asked || (type !== METHOD_RETURN && type !== ERROR)) return;
    this.waiting.delete(replyTo);
    clearTimeout(asked.timer);
    if (type === ERROR) asked.reject(new DBusError(String(fields.get(FIELD.error)), typeof body[0] === "string" ? body[0] : ""));
    else asked.resolve(body);
  }

  /** `timeoutMs` 0: as long as it takes (a question the desktop asks you). */
  call(call: Call, timeoutMs = CALL_TIMEOUT_MS): Promise<unknown[]> {
    return new Promise((resolve, reject) => {
      if (this.over) {
        reject(this.over);
        return;
      }
      const serial = ++this.serial;
      const timer = timeoutMs
        ? setTimeout(() => {
            this.waiting.delete(serial);
            reject(new Error(`${call.destination} didn't answer ${call.member}`));
          }, timeoutMs)
        : undefined;
      timer?.unref();
      this.waiting.set(serial, { resolve, reject, timer });
      this.socket.write(encodeCall(serial, call));
    });
  }

  /** One property of one object. */
  async get(destination: string, path: string, iface: string, property: string): Promise<unknown> {
    return (await this.call({ destination, path, interface: "org.freedesktop.DBus.Properties", member: "Get", signature: "ss", body: [iface, property] }))[0];
  }

  /** Whether a program with this name is there now, or would be started for the first question. */
  async has(name: string, { startable = false } = {}): Promise<boolean> {
    const ask = (member: string, ...body: string[]) =>
      this.call({ destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", interface: "org.freedesktop.DBus", member, ...(body.length ? { signature: "s", body } : {}) });
    if ((await ask("NameHasOwner", name))[0] === true) return true;
    return startable && ((await ask("ListActivatableNames"))[0] as string[]).includes(name);
  }

  /** Hears the signals `rule` asks for (D-Bus' own words: `type='signal',interface='…'`). Answers with what stops it. */
  async on(rule: string, wanted: (signal: Signal) => boolean, heard: (signal: Signal) => void): Promise<() => void> {
    const match = (member: string) => this.call({ destination: "org.freedesktop.DBus", path: "/org/freedesktop/DBus", interface: "org.freedesktop.DBus", member, signature: "s", body: [rule] });
    const listener = (signal: Signal) => {
      if (wanted(signal)) heard(signal);
    };
    this.listeners.add(listener);
    await match("AddMatch");
    return () => {
      if (!this.listeners.delete(listener)) return;
      match("RemoveMatch").catch(() => {
        // The connection is gone, and what it listened for with it.
      });
    };
  }

  onClose(tell: () => void): void {
    this.closed.add(tell);
  }

  close(): void {
    this.end(new Error("ARIA closed the D-Bus connection"));
    this.socket.destroy();
  }
}

/** One connection to a bus, made at the first question and again when it was lost. */
export class Bus {
  private made: Promise<DBus> | undefined;
  constructor(private readonly address: () => string) {}

  connect(): Promise<DBus> {
    const made = (this.made ??= DBus.connect(this.address()).then(
      (bus) => {
        bus.onClose(() => {
          if (this.made === made) this.made = undefined;
        });
        return bus;
      },
      (error: unknown) => {
        this.made = undefined;
        throw error;
      },
    ));
    return made;
  }

  close(): void {
    void this.made?.then(
      (bus) => bus.close(),
      () => {
        // It never got a connection.
      },
    );
  }
}
