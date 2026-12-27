/** The pieces of a page on another device that need no browser (D102): what a tap explains, and what it says aloud. */
import { describe, expect, it } from "vitest";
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
