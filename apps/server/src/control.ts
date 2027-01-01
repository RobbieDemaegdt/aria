/**
 * The control socket (docs/linux-plan.md, "At the server's terminal"): the `aria` command asks the running service here, and may ask for
 * everything the window may on a PC, letting a device in included. So it's as strong as your click there. Only ARIA's user and `root` can
 * open it: the folder it's in is closed to everyone else, and no sandboxed task has that folder.
 */
import { chmodSync, lstatSync, rmSync } from "node:fs";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import type { ActionTable } from "@aria/core";
import { ACTION_NAMES, type ActionName, type AriaApi } from "@aria/protocol";
import { ariaClient } from "@aria/protocol/client";

/** What the service says of itself, also while its engine is still starting. */
export interface About {
  productName: string;
  version: string;
  pid: number;
  startedAt: number;
  /** The engine is there, so actions are answered. */
  ready: boolean;
  /** Why ARIA has no key, and so keeps none of yours (key.ts). */
  keyProblem?: string;
}

type Answer = { ok: true; value?: unknown } | { ok: false; error: string };

/** Of a request. What ARIA answers can be more. */
const BODY_LIMIT = 1024 * 1024;

async function bodyOf(req: IncomingMessage, limit = Infinity): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > limit) throw new Error("That's too much at once.");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

export class ControlServer {
  private server: Server | undefined;

  constructor(private readonly deps: { file: string; about: () => About; actions: () => ActionTable; certificate: () => string }) {}

  async listen(): Promise<void> {
    const { file } = this.deps;
    // Left by an ARIA that was killed. One that runs answers, and then this is the second.
    if (await answers(file)) throw new Error(`Another ARIA runs here already (${file}).`);
    if (lstatSync(file, { throwIfNoEntry: false })?.isSocket()) rmSync(file);
    const server = createServer((req, res) => {
      void this.answer(req).then((answer) => {
        const text = JSON.stringify(answer);
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(text), connection: "close" });
        res.end(text);
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(file, resolve);
    });
    // The folder is closed already. This says it again for the file.
    chmodSync(file, 0o600);
    this.server = server;
  }

  async close(): Promise<void> {
    const { server } = this;
    this.server = undefined;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async answer(req: IncomingMessage): Promise<Answer> {
    try {
      const { pathname } = new URL(req.url ?? "/", "http://aria.invalid");
      if (req.method === "GET" && pathname === "/about") return { ok: true, value: this.deps.about() };
      if (req.method === "GET" && pathname === "/certificate") return { ok: true, value: this.deps.certificate() };
      const name = /^\/call\/(\w+)$/.exec(pathname)?.[1];
      if (req.method !== "POST" || !name || !(ACTION_NAMES as readonly string[]).includes(name)) throw new Error("ARIA doesn't know that request.");
      const text = await bodyOf(req, BODY_LIMIT);
      if (!this.deps.about().ready) throw new Error("ARIA is still starting. Try again in a moment.");
      const { input } = (text ? JSON.parse(text) : {}) as { input?: unknown };
      return { ok: true, value: await this.deps.actions()[name as ActionName].run(input) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

const ask = (file: string, method: "GET" | "POST", path: string, body?: unknown, timeoutMs = 120_000): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ socketPath: file, method, path, agent: false, timeout: timeoutMs }, (res) => {
      bodyOf(res).then((said) => {
        const answer = JSON.parse(said) as Answer;
        if (answer.ok) resolve(answer.value);
        else reject(new Error(answer.error));
      }).catch(reject);
    });
    req.on("timeout", () => req.destroy(new Error("ARIA doesn't answer.")));
    req.on("error", reject);
    req.end(text);
  });

const answers = (file: string): Promise<boolean> =>
  ask(file, "GET", "/about", undefined, 3_000).then(
    () => true,
    () => false,
  );

/** The service, from the `aria` command. Rejects with the system's own error (`ENOENT`, `EACCES`, `ECONNREFUSED`) when it can't be reached. */
export interface Control {
  about(): Promise<About>;
  /** ARIA's certificate for other devices (PEM). Never its key. */
  certificate(): Promise<string>;
  api: AriaApi;
}

export const control = (file: string): Control => ({
  about: () => ask(file, "GET", "/about") as Promise<About>,
  certificate: () => ask(file, "GET", "/certificate") as Promise<string>,
  api: ariaClient({
    call: <T>(action: ActionName, input?: unknown) => ask(file, "POST", `/call/${action}`, { input }) as Promise<T>,
    getPathForFile: () => "",
    onEvent: () => () => undefined,
  }),
});
