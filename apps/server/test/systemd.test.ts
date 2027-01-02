/** Telling systemd how ARIA is (src/systemd.ts). CI installs the service and watches the real thing. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tellSystemd } from "../src/systemd.ts";

const execFile = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFile }));

/** `systemd-notify` runs, and ends as given. */
const ends = (error: Error | null) =>
  execFile.mockImplementation((_file: string, _args: string[], _options: object, done: (error: Error | null) => void) => done(error));
beforeEach(() => void execFile.mockReset());

describe("tellSystemd", () => {
  it("does nothing where systemd isn't waiting to hear", async () => {
    await tellSystemd({}, "--ready");
    expect(execFile).not.toHaveBeenCalled();
  });

  it("says it with systemd-notify, and doesn't wait long for it", async () => {
    ends(null);
    await tellSystemd({ NOTIFY_SOCKET: "/run/notify" }, "--ready", "STATUS=Listening");
    expect(execFile).toHaveBeenCalledWith("systemd-notify", ["--ready", "STATUS=Listening"], { timeout: 5_000 }, expect.any(Function));
  });

  it("warns, and carries on, when it can't", async () => {
    ends(new Error("spawn systemd-notify ENOENT"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(tellSystemd({ NOTIFY_SOCKET: "/run/notify" }, "--ready")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("ARIA couldn't tell systemd how it is: spawn systemd-notify ENOENT");
    warn.mockRestore();
  });
});
