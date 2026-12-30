/**
 * An MCP server's sign-in, for an ARIA elsewhere (docs/linux-plan.md, "What needs a screen"): the page opens in the browser here, and sends it
 * back to an address of "this computer", where that ARIA isn't. So the app waits there in its place, for this one answer, and hands the
 * address over. That ARIA then checks it as it checks one you paste (core's sign-in-back.ts). No Electron import.
 */
import { createServer, type Server } from "node:http";
import { answerIn, comesBackTo } from "@aria/core";

const WAIT_MS = 5 * 60_000;

/** `localhost` is either of them. A browser takes the second first, where there is one. */
const LOCALHOST = ["127.0.0.1", "::1"];
/** What a machine says about an address it doesn't have: without IPv6 there's no second one. */
const NOT_HERE = new Set(["EADDRNOTAVAIL", "EAFNOSUPPORT"]);

/**
 * Starts waiting for where `page` ends. Undefined when it can't: the page doesn't say, or something else here has that port, on either
 * address of `localhost`. The answer would go to that program then, and it's not for everyone.
 */
export async function waitForAnswer(page: string, { forMs = WAIT_MS, localhost = LOCALHOST } = {}): Promise<{ answer: Promise<string | undefined>; stop: () => void } | undefined> {
  if (!URL.canParse(page)) return undefined;
  const url = new URL(page);
  if (url.protocol !== "https:" || url.username || url.password) return undefined;
  const back = comesBackTo(page);
  if (!back) return undefined;
  const { hostname, port, origin } = new URL(back.start);
  // Not a port that belongs to the system.
  if (Number(port) < 1024) return undefined;

  const servers: Server[] = [];
  let settle!: (address: string | undefined) => void;
  const answer = new Promise<string | undefined>((resolve) => (settle = resolve));
  const stop = () => {
    clearTimeout(timer);
    for (const server of servers) {
      server.close();
      server.closeAllConnections();
    }
    settle(undefined);
  };
  const timer = setTimeout(stop, forMs);
  timer.unref();
  const listen = (host: string) =>
    new Promise<"waits" | "not here" | "taken">((resolve) => {
      const server = createServer((req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Connection", "close");
        let address: string;
        try {
          address = answerIn(`${origin}${req.url ?? "/"}`, back).href;
        } catch {
          res.writeHead(400).end("This isn't the sign-in ARIA is waiting for.");
          return;
        }
        res.writeHead(200, { "Cache-Control": "no-store" }).end("ARIA has the answer, and goes on with it. You can close this tab.", () => {
          settle(address);
          stop();
        });
      });
      server.once("error", (error: NodeJS.ErrnoException) => resolve(NOT_HERE.has(error.code ?? "") ? "not here" : "taken"));
      server.listen(Number(port), host, () => {
        servers.push(server);
        resolve("waits");
      });
    });
  const each = await Promise.all((hostname === "localhost" ? localhost : [hostname.replace(/^\[|\]$/g, "")]).map(listen));
  if (each.includes("taken") || !each.includes("waits")) {
    stop();
    return undefined;
  }
  return { answer, stop };
}
