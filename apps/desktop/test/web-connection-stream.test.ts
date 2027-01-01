/**
 * What a device's connection does with each kind of line on the event stream (web/connection.ts). web-connection.test.ts runs it against
 * the real server, where a "seq" line only comes when the server has events this device may not see, and so not in every run.
 */
import type { EngineEvent, LanStreamMessage } from "@aria/protocol";
import { describe, expect, it } from "vitest";
import { PcConnection } from "../src/renderer/src/web/connection";

describe("the event stream", () => {
  it("passes events on, and only counts the lines that stand for events this device doesn't get", async () => {
    const lines: LanStreamMessage[] = [
      { kind: "hello", run: "run-1", seq: 0, reset: false },
      { kind: "event", seq: 1, event: { type: "one" } },
      { kind: "seq", seq: 5 },
    ];
    const asked: string[] = [];
    const events: EngineEvent[] = [];
    let links = 0;
    const connection = new PcConnection({
      token: "test-token",
      fetch: async (input) => {
        asked.push(String(input));
        // The stream ends after these, and the connection opens another, which says where it was.
        const body = asked.length === 1 ? lines.map((line) => `${JSON.stringify(line)}\n`).join("") : "";
        return new Response(body, { status: asked.length > 2 ? 401 : 200 });
      },
      onLink: () => void links++,
      onReset: () => {},
      askPin: async () => false,
      visible: () => true,
    });
    connection.onEvent((event) => events.push(event));
    connection.start();
    await expect.poll(() => asked.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(2);
    connection.stop();

    expect(events).toEqual([{ type: "one" }]);
    expect(asked[1]).toContain("after=5");
    expect(links).toBeGreaterThan(0);
  });
});
