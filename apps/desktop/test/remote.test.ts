/** The pieces of a page on another device that need no browser (D110): what a tap explains, and what it says aloud. */
import { describe, expect, it } from "vitest";
import { readTarget } from "../src/renderer/src/web/target";
import { isSaidHere } from "../src/renderer/src/web/speech";
import { editorLink, isSshName } from "../src/renderer/src/web/ssh";

describe("what a device says aloud", () => {
  it("goes by its own choice", () => {
    expect((["off", "blocking", "all"] as const).map((choice) => [isSaidHere("blocking", choice), isSaidHere("milestone", choice)])).toEqual([
      [false, false],
      [true, false],
      [true, true],
    ]);
  });
});

it("reads which card a notification's link is about, and nothing else", () => {
  expect(readTarget("#card=card+1&task=t1")).toEqual({ cardId: "card 1", taskId: "t1" });
  expect(readTarget("#task=t1")).toEqual({ taskId: "t1" });
  for (const other of ["", "#", "#add=abc", "#card=", `#card=${"x".repeat(201)}`]) expect(readTarget(other), other).toBeUndefined();
});

describe("a task's folder on a server, in VS Code here", () => {
  it("has a link that's VS Code's own, whatever is in the folder's name", () => {
    expect(editorLink("aria@my-server", "/var/lib/aria/wt/demo app/task#1")).toBe("vscode://vscode-remote/ssh-remote+aria@my-server/var/lib/aria/wt/demo%20app/task%231");
    // At the end of a link, `:12` would be a line in a file.
    expect(editorLink("server", "/wt/fix:12")).toBe("vscode://vscode-remote/ssh-remote+server/wt/fix%3A12");
  });

  it("goes to what SSH can call a server, and to nothing it would take for an option", () => {
    for (const name of ["server", "aria@192.168.1.5", "aria-preview@my-server.local", "_svc@h", "My_Host"]) expect(isSshName(name), name).toBe(true);
    for (const name of ["", "-oProxyCommand=x", "aria@-oProxyCommand=x", "-l@host", "a b", "host/path", "host?x", "a@b@c", "host:22", "x".repeat(201)]) expect(isSshName(name), name).toBe(false);
  });
});
