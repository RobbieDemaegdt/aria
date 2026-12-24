/**
 * What the drafting session's model gets in place of a large MCP answer (D98). Fictional trackers only: Acme Cloud.
 */
import { describe, expect, it } from "vitest";
import { SAMPLE_MAX_BYTES, sampleAnswer } from "../src/trackers/draft/sample.ts";
import "./no-network.ts";

const bytes = (text: string) => Buffer.byteLength(text, "utf8");
const STATUSES = ["To do", "In progress", "Done"];

/** An answer past the limit: 200 issues, and a due date only on one far down the list. */
const issues = () => ({
  total: 200,
  issues: Array.from({ length: 200 }, (_, i) => ({
    key: `ACME-${i + 1}`,
    fields: { summary: `Issue ${i + 1}`, status: STATUSES[i % 3], description: "Lorem ipsum dolor sit amet. ".repeat(20), ...(i === 120 ? { duedate: "2026-12-01" } : {}) },
  })),
});

describe("a sample of a large answer", () => {
  it("leaves an answer up to the limit as it is", () => {
    expect(sampleAnswer(["x".repeat(SAMPLE_MAX_BYTES)])).toBeUndefined();
    expect(sampleAnswer([JSON.stringify({ issues: [] })])).toBeUndefined();
    expect(sampleAnswer([])).toBeUndefined();
    expect(sampleAnswer(["x".repeat(SAMPLE_MAX_BYTES + 1)])).toBeDefined();
  });

  it("keeps every key and every status of a long list, with the first three items", () => {
    const text = JSON.stringify(issues());
    const sample = sampleAnswer([text])!;
    expect(bytes(sample)).toBeLessThanOrEqual(SAMPLE_MAX_BYTES);
    expect(sample).toContain(`(${Math.round(bytes(text) / 1024)} KB)`);
    expect(sample).toContain('"total":200');
    expect(sample).toContain('"key":"ACME-3"');
    expect(sample).not.toContain('"key":"ACME-4"');
    expect(sample).toContain("… 197 more items left out; some of them also have: fields.duedate");
    expect(sample).toContain('- issues[].fields.status: "To do", "In progress", "Done"');
    expect(sample).toContain("… (560 characters)");
    expect(sample).not.toContain('- issues[].key:');
    expect(sample).toContain("don't read again to see more");
  });

  it("reads $id and $ref answers as ARIA's readers do", () => {
    const tasks = Array.from({ length: 100 }, (_, i) => ({
      $id: `t${i}`,
      Project: i === 0 ? { $id: "p", ID: 7, Name: "Website" } : { $ref: "p" },
      Status: i % 2 ? "Open" : "Closed",
      Notes: "n".repeat(300),
    }));
    const sample = sampleAnswer([JSON.stringify({ Tasks: tasks })])!;
    expect(sample).toContain('"$id":"t1","Project":{"ID":7,"Name":"Website"}');
    expect(sample).toContain('- Tasks[].Status: "Closed", "Open"');
    expect(sample).not.toContain("$id:");
  });

  it("keeps text beside the JSON, and reads several blocks as one list", () => {
    const [head, ...blocks] = issues().issues.map((issue) => JSON.stringify(issue));
    const sample = sampleAnswer([`Your open issues:\n${head}\nThat is all.`, ...blocks])!;
    expect(sample).toContain("It came as 200 blocks, shown here as one list.");
    expect(sample).toContain("Text beside the JSON: Your open issues: … That is all.");
    expect(sample).toContain('- [].fields.status: "To do", "In progress", "Done"');
  });

  it("keeps the start of text that isn't JSON, up to the end of a line", () => {
    const text = Array.from({ length: 2000 }, (_, i) => `ACME-${i + 1} is open`).join("\n");
    const sample = sampleAnswer([text])!;
    expect(bytes(sample)).toBeLessThanOrEqual(SAMPLE_MAX_BYTES);
    expect(sample).toMatch(/^ARIA shortened this answer \(\d+ KB\): this is its start, and the rest is left out\./);
    expect(sample).toContain("\nACME-1 is open\n");
    expect(sample).toMatch(/\nACME-\d+ is open$/);
  });

  it("never goes past the limit, however many keys or however wide the characters", () => {
    const wide = { items: Array.from({ length: 5 }, () => Object.fromEntries(Array.from({ length: 1500 }, (_, k) => [`custom_field_${k}`, null]))) };
    const many = sampleAnswer([JSON.stringify(wide)])!;
    expect(bytes(many)).toBeLessThanOrEqual(SAMPLE_MAX_BYTES);
    expect(many).toContain("(cut here: the answer has more keys than fit)");
    const emoji = sampleAnswer(["é😀".repeat(9000)])!;
    expect(bytes(emoji)).toBeLessThanOrEqual(SAMPLE_MAX_BYTES);
    expect(emoji).not.toContain("\uFFFD");
  });

  it("lists no field whose values are free text or too many to be a few words", () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ id: i, note: "A long free text that no status ever is. ".repeat(3), kind: "task", at: `2026-11-${(i % 28) + 1}` }));
    const sample = sampleAnswer([JSON.stringify([...rows, ...rows])])!;
    expect(sample).toContain('- [].kind: "task"');
    expect(sample).not.toContain("- [].id:");
    expect(sample).not.toContain("- [].note:");
    expect(sample).toContain("- [].at:");
  });
});
