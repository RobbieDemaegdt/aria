/** The line diff of a prompt's versions (renderer/src/lineDiff.ts). */
import { describe, expect, it } from "vitest";
import { diffLines } from "../src/renderer/src/lineDiff.ts";

/** One string per line, its kind first. */
const diff = (before: string, after: string) => diffLines(before, after).map((line) => `${line.kind}${line.text}`);

describe("diffLines", () => {
  it.each([
    ["the same text", "a\nb", "a\nb", [" a", " b"]],
    ["Windows and Unix line ends alike", "a\r\nb", "a\nb", [" a", " b"]],
    ["a changed line, the old one first", "a\nb\nc", "a\nB\nc", [" a", "-b", "+B", " c"]],
    ["a line added in the middle", "a\nc", "a\nb\nc", [" a", "+b", " c"]],
    ["a line removed from the middle", "a\nb\nc", "a\nc", [" a", "-b", " c"]],
    ["lines added at the end", "a", "a\nb\nc", [" a", "+b", "+c"]],
    ["lines removed from the end", "a\nb\nc", "a", [" a", "-b", "-c"]],
    ["moved lines, keeping the longest run", "x\na\nb", "a\nb\nx", ["-x", " a", " b", "+x"]],
  ])("shows %s", (_, before, after, expected) => {
    expect(diff(before, after)).toEqual(expected);
  });
});
