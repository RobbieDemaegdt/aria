/** What fails a pull request on coverage (tools/coverage/ratchet.mjs). */
import { describe, expect, it } from "vitest";
import { SLACK, worse, type Summary } from "../../../tools/coverage/ratchet.mjs";

const missed = (lines: number, functions = 0, branches = 0, total = 100): Summary[string]["all"] => ({
  lines: { total, uncovered: lines },
  functions: { total, uncovered: functions },
  branches: { total, uncovered: branches },
});
/** What nothing ran, and what no unit test ran (never less than that). */
const file = (all: Summary[string]["all"], unit = all): Summary[string] => ({ all, unit });

describe("the coverage ratchet", () => {
  it("passes when every file is as good as it was, or better", () => {
    expect(worse({ "a.ts": file(missed(2, 1, 3)) }, { "a.ts": file(missed(2, 0, 1)) })).toEqual([]);
  });

  it("fails on one more line, function or branch that nothing runs, and says which", () => {
    expect(worse({ "a.ts": file(missed(2, 1, 3)) }, { "a.ts": file(missed(3, 2, 4)) })).toEqual([
      "a.ts: 3 lines nothing runs, was 2",
      "a.ts: 2 functions nothing runs, was 1",
      "a.ts: 4 branches nothing runs, was 3",
    ]);
  });

  it("lets a few pass that only the UI specs ran, which two runs of the same code may differ by", () => {
    const before = { "a.ts": file(missed(2), missed(40)) };
    expect(worse(before, { "a.ts": file(missed(2 + SLACK), missed(40)) })).toEqual([]);
    expect(worse(before, { "a.ts": file(missed(3 + SLACK), missed(40)) })).toEqual([`a.ts: ${3 + SLACK} lines nothing runs, was 2`]);
  });

  it("doesn't fail on a unit test less for what a UI spec still runs", () => {
    expect(worse({ "a.ts": file(missed(2), missed(10)) }, { "a.ts": file(missed(2), missed(60)) })).toEqual([]);
  });

  it("wants a new file tested all the way, by any test", () => {
    expect(worse({}, { "by-ui.ts": file(missed(0), missed(50)), "untested.ts": file(missed(0, 0, 1)) })).toEqual(["untested.ts is new and has 1 branches nothing runs"]);
  });

  it("doesn't count removing tested code, or a whole file, against you", () => {
    expect(worse({ "a.ts": file(missed(2, 0, 0, 100)), "gone.ts": file(missed(5)) }, { "a.ts": file(missed(2, 0, 0, 10)) })).toEqual([]);
  });
});
