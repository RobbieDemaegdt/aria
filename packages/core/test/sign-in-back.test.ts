/** Finishing an MCP server's sign-in from another device than the server ARIA runs on (sign-in-back.ts; docs/linux-plan.md, Phase G). */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AriaEngine } from "../src/engine.ts";
import { answerIn, comesBackTo, handOn } from "../src/integrations/sign-in-back.ts";
import { FakeRuntime } from "../src/runtime/fake.ts";
import "./no-network.ts";

const until = (is: () => boolean) => vi.waitFor(() => expect(is()).toBe(true), { timeout: 10_000 });
const page = (to: string, more = "&state=s1") => `https://login.example.invalid/authorize?client_id=aria&redirect_uri=${encodeURIComponent(to)}${more}`;

describe("where a sign-in page sends the browser", () => {
  it("is read from the page's own address", () => {
    expect(comesBackTo(page("http://127.0.0.1:43743/"))).toEqual({ start: "http://127.0.0.1:43743/", state: "s1" });
    expect(comesBackTo(page("http://localhost:5000"))).toEqual({ start: "http://localhost:5000/", state: "s1" });
    expect(comesBackTo(page("http://[::1]:5000/callback"))).toEqual({ start: "http://[::1]:5000/callback", state: "s1" });
  });

  it("only counts when it's a port of this very machine, said once, with a state", () => {
    for (const to of ["https://127.0.0.1:5000/", "http://127.0.0.1/", "http://example.invalid:5000/", "http://127.0.0.1.example.invalid:5000/", "http://192.168.1.1:5000/", "http://me@127.0.0.1:5000/", "http://127.0.0.1:5000/?a=b", "ms-app://x", "nothing"]) {
      expect(comesBackTo(page(to)), to).toBeUndefined();
    }
    expect(comesBackTo(page("http://127.0.0.1:5000/", ""))).toBeUndefined();
    expect(comesBackTo(page("http://127.0.0.1:5000/", "&state="))).toBeUndefined();
    expect(comesBackTo(page("http://127.0.0.1:5000/", "&state=a&state=b"))).toBeUndefined();
    expect(comesBackTo(page("http://127.0.0.1:5000/", "&state=a&redirect_uri=http://127.0.0.1:22/"))).toBeUndefined();
    expect(comesBackTo("https://login.example.invalid/authorize?request_uri=urn:x")).toBeUndefined();
  });
});

describe("the address you paste", () => {
  const back = { start: "http://127.0.0.1:43743/", state: "s1" };
  it("is the one this sign-in ends on, whole", () => {
    expect(answerIn("http://127.0.0.1:43743/?code=c&state=s1", back).href).toBe("http://127.0.0.1:43743/?code=c&state=s1");
    // As some browsers show it, and with what a copy brings along.
    expect(answerIn("  127.0.0.1:43743/?code=c&state=s1&session_state=x#\n", back).href).toBe("http://127.0.0.1:43743/?code=c&state=s1&session_state=x");
    // You said no there: the sign-in has to hear that too.
    expect(answerIn("http://127.0.0.1:43743/?error=access_denied&state=s1", back).searchParams.get("error")).toBe("access_denied");
  });

  it("goes nowhere else", () => {
    for (const address of [
      "http://127.0.0.1:43744/?code=c&state=s1",
      "http://localhost:43743/?code=c&state=s1",
      "https://127.0.0.1:43743/?code=c&state=s1",
      "http://127.0.0.1:43743/other?code=c&state=s1",
      "http://a@127.0.0.1:43743/?code=c&state=s1",
      "http://example.invalid/?code=c&state=s1",
      "file:///etc/passwd",
      "hello there",
      page("http://127.0.0.1:43743/"),
    ]) {
      expect(() => answerIn(address, back), address).toThrow("starts with http://127.0.0.1:43743/");
    }
    for (const address of ["http://127.0.0.1:43743/?code=c", "http://127.0.0.1:43743/?code=c&state=s2", "http://127.0.0.1:43743/?code=c&state=s1&state=s2"]) {
      expect(() => answerIn(address, back), address).toThrow("another sign-in");
    }
    expect(() => answerIn("http://127.0.0.1:43743/?state=s1", back)).toThrow("missing");
  });
});

describe("a sign-in on a server", () => {
  const engines: AriaEngine[] = [];
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(engines.splice(0).map((engine) => engine.stop()));
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  async function start(host: "service" | "desktop") {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "aria-sign-in-back-"));
    dirs.push(dataDir);
    const runtime = new FakeRuntime();
    runtime.inventoryResult = { servers: [{ name: "Mail", status: "needs-auth", source: "user" }], tools: [] };
    runtime.signInScripts.set("Mail", { url: "https://login.example.invalid/authorize", comesBack: true });
    const engine = new AriaEngine({ dataDir, runtime, host, projectRoots: [], worktreeRoot: path.join(dataDir, "wt") });
    engines.push(engine);
    await engine.start();
    return { engine, runtime, state: () => engine.getState().integrations.signIn };
  }

  it("ends with the address your browser stopped at, given once", async () => {
    const { engine, state } = await start("service");
    await expect(engine.finishSignIn("Mail", "http://127.0.0.1:1/?code=c&state=s")).rejects.toThrow("No sign-in waits");
    const { url } = await engine.signIn("Mail");
    const asked = new URL(url!).searchParams;
    const ends = `${asked.get("redirect_uri")}/?code=c&state=${asked.get("state")}`;
    // Your devices learn what it starts with, and neither its state nor the page.
    expect(state()).toMatchObject({ state: "waiting", endsOn: `${asked.get("redirect_uri")}/` });
    expect(JSON.stringify(engine.getState().integrations)).not.toContain(asked.get("state"));
    // A wrong one isn't handed on, so the sign-in goes on waiting.
    await expect(engine.finishSignIn("Mail", ends.replace(/state=.*/, "state=other"))).rejects.toThrow("another sign-in");
    await expect(engine.finishSignIn("Other", ends)).rejects.toThrow("No sign-in waits");
    expect(state()?.state).toBe("waiting");
    const finished = engine.finishSignIn("Mail", ends);
    await expect(engine.finishSignIn("Mail", ends)).rejects.toThrow("already");
    await finished;
    await until(() => state()?.state === "connected");
    await expect(engine.finishSignIn("Mail", ends)).rejects.toThrow("No sign-in waits");
  });

  it("isn't started when its page wouldn't come back to ARIA", async () => {
    const { engine, runtime, state } = await start("service");
    runtime.signInScripts.set("Mail", { url: "https://login.example.invalid/authorize", outcome: "waits" });
    await expect(engine.signIn("Mail")).rejects.toThrow("Give the server a token instead");
    expect(state()).toMatchObject({ state: "failed" });
    // The next one can start.
    runtime.signInScripts.set("Mail", { url: "https://login.example.invalid/authorize", comesBack: true });
    expect(await engine.signIn("Mail")).toHaveProperty("url");
  });

  it("is on a PC what it was: the browser there finds the address itself", async () => {
    const { engine, state } = await start("desktop");
    const { url } = await engine.signIn("Mail");
    expect(state()).not.toHaveProperty("endsOn");
    await expect(engine.finishSignIn("Mail", `${new URL(url!).searchParams.get("redirect_uri")}/?code=c&state=s`)).rejects.toThrow("No sign-in waits");
  });

  it("says so when it doesn't take the address, or doesn't wait anymore", async () => {
    const server = createServer((_req, res) => res.writeHead(400).end("no"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/?code=c`);
    await expect(handOn(address)).rejects.toThrow("didn't take");
    await new Promise((resolve) => server.close(resolve));
    await expect(handOn(address)).rejects.toThrow("doesn't wait");
  });
});
