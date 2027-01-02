/**
 * Finishing an MCP server's sign-in from another device (docs/linux-plan.md, Phase G). The sign-in page sends the browser back to an
 * address of the machine ARIA runs on (`http://127.0.0.1:<port>`), where the sign-in waits. A browser on your laptop doesn't find it there,
 * so you give ARIA that address, and ARIA opens it on the server.
 *
 * Only an address this very sign-in waits for goes on: its place, its port and its `state`. Copilot's runtime ends the sign-in at the
 * first answer that isn't right, so a wrong one is turned away here, and you can try again.
 */
import http from "node:http";

export interface ComesBack {
  /** What the address starts with, for you to recognize it. */
  start: string;
  state: string;
}

const OWN = new Set(["localhost", "127.0.0.1", "[::1]"]);
const WAIT_MS = 15_000;

/** Where a sign-in page sends the browser. Nothing when that isn't a port of this machine's own, or can't be known for sure. */
export function comesBackTo(page: string): ComesBack | undefined {
  const asked = new URL(page).searchParams;
  const [to, state] = [asked.getAll("redirect_uri"), asked.getAll("state")];
  if (to.length !== 1 || state.length !== 1 || !state[0] || !URL.canParse(to[0]!)) return undefined;
  const url = new URL(to[0]!);
  if (url.protocol !== "http:" || !OWN.has(url.hostname) || !url.port || url.username || url.password || url.search || url.hash) return undefined;
  return { start: url.href, state: state[0] };
}

/** The address you pasted, when it's the one this sign-in ends on. */
export function answerIn(pasted: string, { start, state }: ComesBack): URL {
  const text = pasted.trim();
  // Some browsers leave the `http://` out of what they show.
  const full = /^https?:\/\//i.test(text) ? text : `http://${text}`;
  const given = URL.canParse(full) ? new URL(full) : undefined;
  const wanted = new URL(start);
  if (!given || given.origin !== wanted.origin || given.pathname !== wanted.pathname || given.username || given.password) {
    throw new Error(`That isn't the address this sign-in ends on. That one starts with ${start}, and your browser shows it once you've signed in.`);
  }
  const states = given.searchParams.getAll("state");
  if (states.length !== 1 || states[0] !== state) throw new Error("That address is of another sign-in, or a part of it is missing. Copy the whole address this one ended on.");
  if (!given.searchParams.has("code") && !given.searchParams.has("error")) throw new Error("A part of that address is missing. Copy all of it.");
  given.hash = "";
  return given;
}

/** Opens it here, as the browser would have. What comes back is a page for that browser: ARIA only looks whether it was taken. */
export function handOn(address: URL): Promise<void> {
  return new Promise((resolve, reject) => {
    // An agent of its own: a proxy of this machine's (`HTTPS_PROXY`) has no business with it.
    const request = http.get(address, { agent: new http.Agent(), timeout: WAIT_MS }, (response) => {
      response.resume();
      if ((response.statusCode ?? 500) < 400) resolve();
      else reject(new Error("The sign-in didn't take that address. Start it again."));
    });
    request.on("timeout", () => request.destroy(new Error("no answer")));
    request.on("error", () => reject(new Error("The sign-in doesn't wait for that address anymore. Start it again.")));
  });
}
