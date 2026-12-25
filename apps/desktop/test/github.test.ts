import { describe, expect, it } from "vitest";
import type { GitHubState, Watch } from "@aria/protocol";
import { accessText, canRetry, inboxLine, inboxLines } from "../src/renderer/src/github";

describe("GitHub access in Customize › Notifications", () => {
  it("the inbox says why it waits whenever it does (not its last good count), and offers its own Try again", () => {
    const why = "GitHub CLI's token can't read your notifications (it needs the notifications or repo scope: `gh auth refresh -s notifications`).";
    expect(inboxLine({ status: "12 unread · 1 review request", paused: why }, true)).toEqual({ text: why, problem: true });
    expect(inboxLine({ status: "12 unread · 1 review request", error: "GitHub had a problem (502)." }, true)).toEqual({ text: "GitHub had a problem (502).", problem: true });
    expect(inboxLine({ status: "12 unread · 1 review request" }, true)).toEqual({ text: "12 unread · 1 review request.", problem: false });
    expect(inboxLine(undefined, true)).toBeUndefined();
  });

  it("while GitHub access isn't fine (a rate limit), the inbox's wait is the access's: no Try again of its own", () => {
    const access = "GitHub's rate limit is used up: ARIA waits until it resets.";
    expect(inboxLine({ status: "12 unread", paused: access }, false)).toEqual({ text: "12 unread.", problem: false });
    expect(canRetry("rate_limited")).toBe(false);
  });

  it("GitHub not confirming the token (a 5xx, a proxy's page) says why and when it tries again, with Try again", () => {
    const pausedUntil = new Date(2026, 9, 20, 10, 42).getTime();
    const text = accessText({ status: "unavailable", message: "ARIA couldn't check GitHub CLI's sign-in with GitHub: GitHub had a problem (500).", pausedUntil, inbox: true });
    expect(text).toMatch(/couldn't check GitHub CLI's sign-in with GitHub: GitHub had a problem \(500\)\./);
    expect(text).toMatch(/tries again at 10:42/);
    expect(canRetry("unavailable")).toBe(true);
  });

  it("Try again only where it can help (not while starting, working, or waiting for GitHub's reset)", () => {
    expect(["no_cli", "signed_out", "token_refused", "offline", "unavailable"].every((s) => canRetry(s as never))).toBe(true);
    expect(["off", "starting", "ok", "rate_limited"].some((s) => canRetry(s as never))).toBe(false);
  });

  it("an inbox per account: a line each, with whose it is, and which one isn't watched; one account's has no name", () => {
    const inbox = (id: number, account: string, more: Partial<Watch> = {}) => ({ id, kind: "inbox", state: "active", status: `${id} unread`, account, ...more }) as Watch;
    const github: GitHubState = { status: "ok", login: "sam-personal", inbox: true, accounts: [{ login: "sam-personal", active: true, status: "ok" }, { login: "sam-work", active: false, status: "ok" }] };
    expect(inboxLines([inbox(2, "sam-work", { paused: "no scope" }), inbox(1, "sam-personal")], github)).toEqual([
      { account: "sam-personal", text: "1 unread.", problem: false },
      { account: "sam-work", text: "no scope", problem: true },
    ]);
    expect(inboxLines([inbox(1, "sam-personal")], github)[1]).toMatchObject({ account: "sam-work", text: expect.stringMatching(/^not watched/) });
    expect(inboxLines([inbox(1, "sam-personal")], { ...github, accounts: [github.accounts![0]!] })).toEqual([{ text: "1 unread.", problem: false }]);
    expect(inboxLines([], { ...github, inbox: false })).toEqual([]);
  });

  it("mentions additional signed-in GitHub accounts when more than one account is active in the pool", () => {
    expect(
      accessText({
        status: "ok",
        login: "sam-personal",
        source: "GitHub CLI's keyring",
        inbox: true,
        accounts: [
          { login: "sam-personal", active: true, status: "ok" },
          { login: "sam-work", active: false, status: "ok" },
        ],
      }),
    ).toContain("with @sam-work also signed in for matching projects");
  });
});
