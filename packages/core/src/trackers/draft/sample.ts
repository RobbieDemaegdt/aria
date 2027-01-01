/**
 * What the drafting session gets in place of a large MCP answer (D98, docs/tracker-drafter-plan.md). The runtime gives
 * a model no answer over about 20 KB: it gets "Output too large…", the first 500 characters and advice to use tools the
 * drafter doesn't have. A config is written from an answer's shape, so the sample keeps that: every key, the first
 * items of each list and, for short fields, the different values across all the items. ARIA's own readers lose nothing:
 * Try it reads the whole answer.
 */
import { extractJsonPayloads } from "../../util/mcp-payloads.ts";

/** An answer up to this goes to the model as it is, and a sample is never larger. */
export const SAMPLE_MAX_BYTES = 16 * 1024;

/** How short a sample is made, the gentlest first: the items shown of each list, and the length a text is cut at. */
const ROUNDS = [
  { items: 3, text: 200 },
  { items: 2, text: 80 },
  { items: 1, text: 40 },
] as const;
type Limits = (typeof ROUNDS)[number];

/** A field's different values are listed when there are at most this many, none longer than this. */
const MAX_VALUES = 30;
const MAX_VALUE_LENGTH = 60;
const VALUES_MAX_BYTES = 4 * 1024;
/** The fields listed first when there is no room for all: `closedStatuses` and `statusRank` come from them. */
const ENUM_NAME = /status|state|priority|type|category|closed|done|complete/i;
/** The text beside the JSON that a sample keeps, and how much of it makes an answer text rather than JSON. */
const AROUND_MAX_BYTES = 600;
const OTHER_TEXT_MAX_BYTES = 2 * 1024;
const MAX_EXTRA_KEYS = 40;
/** The values of an answer a sample looks at: resolved `$ref`s repeat what they point at, far past the text's size. */
const MAX_NODES = 200_000;

const AGAIN = "ARIA reads the whole answer itself when it tries a config, so don't read again to see more.";
const CUT = "… (cut here: the answer has more keys than fit)";

const bytes = (text: string) => Buffer.byteLength(text, "utf8");
const kb = (size: number) => `${Math.round(size / 1024)} KB`;
const join = (...parts: string[]) => parts.filter(Boolean).join("\n\n");
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** The start of `text`, at most `max` bytes, without half a character. */
function head(text: string, max: number): string {
  const all = Buffer.from(text, "utf8");
  if (all.length <= max) return text;
  let end = Math.max(0, max);
  while (end > 0 && (all[end]! & 0xc0) === 0x80) end--;
  return all.subarray(0, end).toString("utf8");
}

/** `text` cut to `max` characters, without half a surrogate pair. */
const clip = (text: string, max: number) => text.slice(0, /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max);

/** A block's JSON as ARIA's readers read it (`$ref`s resolved, the text around it left aside), and that text. */
interface Block {
  value: object;
  before: string;
  after: string;
}

function parseBlock(text: string): Block | undefined {
  const [value] = extractJsonPayloads(text);
  if (!value || typeof value !== "object") return undefined;
  const trimmed = text.trim();
  const last = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  return { value, before: trimmed.slice(0, trimmed.search(/[[{]/)).trim(), after: trimmed.slice(last + 1).trim() };
}

interface Budget {
  left: number;
}

/** The key paths of an object and of the objects in it (not of lists), each with its parent's path. */
function keyPaths(value: unknown, prefix: string, into: Map<string, string>, budget: Budget): void {
  if (!isRecord(value) || budget.left-- <= 0) return;
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    into.set(path, prefix);
    keyPaths(child, path, into, budget);
  }
}

/** What stands for the items a list doesn't show, with the keys that only they have. */
function leftOut(list: readonly unknown[], shown: number, budget: Budget): string {
  const seen = new Map<string, string>();
  const hidden = new Map<string, string>();
  for (const item of list.slice(0, shown)) keyPaths(item, "", seen, budget);
  for (const item of list.slice(shown)) keyPaths(item, "", hidden, budget);
  const only = [...hidden].filter(([path, parent]) => !seen.has(path) && (parent === "" || seen.has(parent))).map(([path]) => path);
  const more = list.length - shown;
  const note = `… ${more} more ${more === 1 ? "item" : "items"} left out`;
  if (only.length === 0) return note;
  const extra = only.length > MAX_EXTRA_KEYS ? ` and ${only.length - MAX_EXTRA_KEYS} more` : "";
  return `${note}; some of them also have: ${only.slice(0, MAX_EXTRA_KEYS).join(", ")}${extra}`;
}

/** `value` with each list cut to its first items and each long text cut. */
function shorten(value: unknown, limits: Limits, show: Budget, scan: Budget): unknown {
  if (show.left-- <= 0) return "…";
  if (typeof value === "string") return value.length > limits.text ? `${clip(value, limits.text)}… (${value.length} characters)` : value;
  if (Array.isArray(value)) {
    const items = value.slice(0, limits.items).map((item) => shorten(item, limits, show, scan));
    if (value.length > limits.items) items.push(leftOut(value, limits.items, scan));
    return items;
  }
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, shorten(child, limits, show, scan)]));
  return value;
}

interface Field {
  values: Set<string>;
  /** Too many different values, or one too long: a free text or an ID, not one of a few words. */
  skip: boolean;
}

/** The values of each short field under a list that isn't shown whole. */
function collectValues(value: unknown, path: string, hidden: boolean, items: number, into: Map<string, Field>, budget: Budget): void {
  if (budget.left-- <= 0) return;
  if (Array.isArray(value)) {
    const partly = hidden || value.length > items;
    for (const item of value) collectValues(item, `${path}[]`, partly, items, into, budget);
    return;
  }
  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === "$id" || key === "$ref" || key === "$type") continue;
      collectValues(child, path ? `${path}.${key}` : key, hidden, items, into, budget);
    }
    return;
  }
  if (!hidden || value === null || value === undefined) return;
  let field = into.get(path);
  if (!field) into.set(path, (field = { values: new Set(), skip: false }));
  if (field.skip) return;
  if (typeof value === "string" && value.length > MAX_VALUE_LENGTH) field.skip = true;
  else field.values.add(JSON.stringify(value));
  if (field.values.size > MAX_VALUES) field.skip = true;
}

function valuesSection(value: unknown, items: number): string {
  const fields = new Map<string, Field>();
  const budget = { left: MAX_NODES };
  collectValues(value, "", false, items, fields, budget);
  const rows = [...fields]
    .filter(([, field]) => !field.skip)
    .sort(([a, x], [b, y]) => Number(!ENUM_NAME.test(a)) - Number(!ENUM_NAME.test(b)) || x.values.size - y.values.size || a.localeCompare(b));
  if (rows.length === 0) return "";
  const scope = budget.left < 0 ? "the items ARIA looked at" : "all the items";
  const lines = [`The different values of the short fields across ${scope} ([] is a list's items):`];
  let size = bytes(lines[0]!);
  for (const [index, [path, field]] of rows.entries()) {
    const line = `- ${path}: ${[...field.values].join(", ")}`;
    size += bytes(line) + 1;
    if (size > VALUES_MAX_BYTES) {
      lines.push(`- … and ${rows.length - index} more fields`);
      break;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

function sampleJson(blocks: readonly Block[], rest: readonly string[], size: number): string {
  const value = blocks.length === 1 ? blocks[0]!.value : blocks.map((block) => block.value);
  const around = [...rest, ...blocks.flatMap((block) => [block.before, block.after])].map((text) => text.trim()).filter(Boolean);
  const beside = around.length ? `Text beside the JSON: ${head(around.join(" … "), AROUND_MAX_BYTES)}` : "";
  const several = blocks.length > 1 ? ` It came as ${blocks.length} blocks, shown here as one list.` : "";
  const parts = (limits: Limits) => {
    const first = limits.items === 1 ? "first item" : `first ${limits.items} items`;
    const note = `ARIA shortened this answer (${kb(size)}): every key is kept, with the ${first} of each list and long texts cut. ${AGAIN}${several}`;
    return { intro: join(note, beside), json: JSON.stringify(shorten(value, limits, { left: MAX_NODES }, { left: MAX_NODES })), values: valuesSection(value, limits.items) };
  };
  for (const limits of ROUNDS.slice(0, -1)) {
    const { intro, json, values } = parts(limits);
    const sample = join(intro, json, values);
    if (bytes(sample) <= SAMPLE_MAX_BYTES) return sample;
  }
  const { intro, json, values } = parts(ROUNDS[ROUNDS.length - 1]!);
  const room = SAMPLE_MAX_BYTES - bytes(join(intro, values)) - bytes(CUT) - 2;
  return join(intro, bytes(json) > room ? `${head(json, room)}${CUT}` : json, values);
}

function sampleText(text: string, size: number): string {
  const note = `ARIA shortened this answer (${kb(size)}): this is its start, and the rest is left out. ${AGAIN}`;
  let start = head(text, SAMPLE_MAX_BYTES - bytes(note) - 2);
  const lineEnd = start.lastIndexOf("\n");
  if (lineEnd > start.length * 0.9) start = start.slice(0, lineEnd);
  return join(note, start);
}

/** What the drafter's model gets for an MCP answer of these text blocks: a sample when it is large, else undefined. */
export function sampleAnswer(texts: readonly string[]): string | undefined {
  const size = texts.reduce((sum, text) => sum + bytes(text), 0);
  if (size <= SAMPLE_MAX_BYTES) return undefined;
  const parsed = texts.map(parseBlock);
  const blocks = parsed.filter((block): block is Block => block !== undefined);
  const rest = texts.filter((_, i) => !parsed[i]);
  if (blocks.length === 0 || rest.reduce((sum, text) => sum + bytes(text), 0) > OTHER_TEXT_MAX_BYTES) return sampleText(texts.join("\n"), size);
  return sampleJson(blocks, rest, size);
}
