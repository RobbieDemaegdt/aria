/** An email in an Edge window of its own (docs/outlook-app-plan.md). */
import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { SetAttentionInput } from "@aria/protocol";
import { describe, expect, it, vi } from "vitest";
import { findEdge, goesInMailWindow, openMailWindow } from "../src/main/mail-window.ts";

const MAIL = "https://outlook.office365.com/owa/?ItemID=AAMk%2Babc%3D&exvsurl=1&viewmodel=ReadMessageItem";
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

describe("which pages go in the window", () => {
  const window = () => "window" as const;

  it("is an email of Outlook's, on Windows, once you chose it", () => {
    expect(goesInMailWindow(MAIL, "win32", window)).toBe(true);
    expect(goesInMailWindow("https://outlook.office.com/mail/inbox/id/AAMk", "win32", window)).toBe(true);
    expect(goesInMailWindow(MAIL, "win32", () => "browser")).toBe(false);
    expect(goesInMailWindow(MAIL, "linux", window)).toBe(false);
  });

  it("is no other page, and the setting isn't read for one", () => {
    const openIn = vi.fn(window);
    for (const url of ["https://github.com/demo", "http://outlook.office.com/mail/id/1", "https://outlook.office.com.example.com/mail/id/1", "https://sam@outlook.office.com/mail/id/1"]) expect(goesInMailWindow(url, "win32", openIn), url).toBe(false);
    expect(openIn).not.toHaveBeenCalled();
  });

  it("takes only the two choices", () => {
    expect(SetAttentionInput.safeParse({ outlookOpenIn: "window" }).success).toBe(true);
    expect(SetAttentionInput.safeParse({ outlookOpenIn: "msedge --x" }).success).toBe(false);
  });
});

describe("Edge", () => {
  const env = { "ProgramFiles(x86)": "C:\\Program Files (x86)", ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\sam\\AppData\\Local" };

  it("is found for everyone or for you alone, or not at all", () => {
    expect(findEdge(env, () => true)).toBe(EDGE);
    expect(findEdge(env, (file) => file.startsWith("C:\\Users"))).toBe("C:\\Users\\sam\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe");
    expect(findEdge(env, () => false)).toBeUndefined();
    expect(findEdge({}, () => true)).toBeUndefined();
  });

  const starting = (event: "spawn" | "error") => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    const run = vi.fn(() => {
      queueMicrotask(() => child.emit(event, new Error("no")));
      return child;
    });
    return { child, run, spawn: run as unknown as typeof spawn };
  };

  it("gets the email as one argument, and stays when ARIA quits", async () => {
    const { child, run, spawn } = starting("spawn");
    expect(await openMailWindow(MAIL, EDGE, spawn)).toBe(true);
    expect(run.mock.calls).toEqual([[EDGE, [`--app=${MAIL}`], { detached: true, stdio: "ignore" }]]);
    expect(child.unref).toHaveBeenCalled();
  });

  it("says when it didn't open, so the browser can", async () => {
    expect(await openMailWindow(MAIL, EDGE, starting("error").spawn)).toBe(false);
    const throws = (() => {
      throw new Error("no");
    }) as unknown as typeof spawn;
    expect(await openMailWindow(MAIL, EDGE, throws)).toBe(false);
  });
});
