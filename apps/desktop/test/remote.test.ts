/** The pieces of a page on another device that need no browser (D110): what a tap explains, and what it says aloud. */
import { describe, expect, it } from "vitest";
import { readTarget } from "../src/renderer/src/web/target";
import { isSaidHere } from "../src/renderer/src/web/speech";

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
