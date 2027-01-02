/** How /status writes today's time: minutes, whole hours, and both. Without a fixed summary, which one shows depends on the day. */
import { describe, expect, it } from "vitest";
import { executeSlashCommand, type SlashCommandDeps } from "../src/conductor/slash.ts";

const deps = (dayTotalMinutes: number, expectedMinutes: number, registeredMinutes: number) =>
  ({
    status: () => ({ state: "ready" }),
    attention: () => ({ focusMode: false }),
    tasks: () => [],
    pendingItems: () => [],
    watches: () => [],
    reminders: () => [],
    todayTime: () => ({ date: "2026-10-23", dayTotalMinutes, expectedMinutes, registeredMinutes, draftMinutes: 0 }),
  }) as unknown as SlashCommandDeps;

describe("/status", () => {
  it.each([
    [0, 0, 0, "0m of 0m (0m registered, 0m draft)"],
    [45, 480, 45, "45m of 8h (45m registered, 0m draft)"],
    [135, 456, 125, "2h15 of 7h36 (2h05 registered, 0m draft)"],
  ])("writes %i of %i minutes", async (total, expected, registered, line) => {
    const outcome = await executeSlashCommand("/status", deps(total, expected, registered));
    expect(outcome).toMatchObject({ handled: true, reply: expect.stringContaining(`**Today's time (2026-10-23):** ${line}`) });
  });
});
