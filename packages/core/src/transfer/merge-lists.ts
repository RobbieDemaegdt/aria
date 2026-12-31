/** Putting a file's settings together with the ones here: one list, or one set of single settings, at a time. Pure. */
import type { SettingsChange, SettingsGroup, SettingsKind, TransferMode } from "@aria/protocol";

/**
 * The id an entry has here (a rule's, a note's), carried along so that applying it changes that one. It's a symbol, so it's in no file
 * and makes no difference between two entries.
 */
export const ID = Symbol("the id it has here");
export type Known<T> = T & { [ID]?: string | number };
export const withId = <T extends object>(entry: T, id: string | number): Known<T> => ({ ...entry, [ID]: id });

/** The same text for the same value: keys in order, what's undefined left out. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
export const alike = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

/** The entries by key; the second one with a key counts as another entry, not as the first one changed. */
export function byKey<T>(list: readonly T[], keyOf: (entry: T) => string): Map<string, T> {
  const out = new Map<string, T>();
  const seen = new Map<string, number>();
  for (const entry of list) {
    const key = keyOf(entry);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    out.set(n === 1 ? key : `${key}\u0000${n}`, entry);
  }
  return out;
}

export interface ListMerge<T> {
  group: SettingsGroup;
  what: SettingsKind;
  mode: TransferMode;
  here: readonly Known<T>[];
  file: readonly T[];
  /** Two entries with the same key are the same one, maybe changed. */
  key: (entry: T) => string;
  /** What the preview calls it. */
  name: (entry: T) => string;
  /** The most ARIA keeps: what's new past it is `over`. */
  max?: number;
  /** Where new entries go: after yours (the default), or before them (a list the first match decides, or one with the newest first). */
  front?: boolean;
}

export interface MergedList<T> {
  next: Known<T>[];
  change: SettingsChange;
  over: T[];
}

export function mergeList<T extends object | string>({ group, what, mode, here, file, key, name, max = Infinity, front = false }: ListMerge<T>): MergedList<T> {
  const mine = byKey(here, key);
  const theirs = byKey(file, key);
  const change: SettingsChange = { group, what, added: [], replaced: [], removed: [], same: 0 };
  const over: T[] = [];
  const kept = new Map<string, Known<T>>();
  const fresh: T[] = [];
  let room = max - (mode === "add" ? mine.size : [...mine.keys()].filter((k) => theirs.has(k)).length);
  for (const [k, entry] of theirs) {
    const before = mine.get(k);
    if (before === undefined) {
      if (room <= 0) {
        over.push(entry);
        continue;
      }
      room--;
      change.added.push(name(entry));
      fresh.push(entry);
    } else if (alike(before, entry)) {
      change.same++;
      kept.set(k, before);
    } else {
      change.replaced.push(name(entry));
      const id = typeof before === "object" ? (before as Known<object>)[ID] : undefined;
      kept.set(k, id === undefined ? entry : (withId(entry as object, id) as Known<T>));
    }
  }
  if (mode === "add") {
    const yours = [...mine].map(([k, entry]) => kept.get(k) ?? entry);
    return { next: front ? [...fresh, ...yours] : [...yours, ...fresh], change, over };
  }
  for (const [k, entry] of mine) if (!theirs.has(k)) change.removed.push(name(entry));
  const left = new Set(over);
  return { next: [...theirs].filter(([, entry]) => !left.has(entry)).map(([k, entry]) => kept.get(k) ?? entry), change, over };
}

/**
 * Single settings: the file's value counts, and one it doesn't give stays (add) or goes back to ARIA's own (overwrite). `changed` has
 * the ids of the ones that aren't what they were.
 */
export function mergeSingles<T extends object>(here: T, file: T | undefined, defaults: Partial<T>, mode: TransferMode, prefix = ""): { next: T; changed: string[] } {
  const next = { ...(mode === "add" ? here : defaults), ...given(file ?? ({} as T)) } as T;
  const now = { ...defaults, ...given(here) } as Record<string, unknown>;
  const then = { ...defaults, ...given(next) } as Record<string, unknown>;
  const changed = [...new Set([...Object.keys(now), ...Object.keys(then)])].filter((id) => !alike(now[id], then[id])).map((id) => `${prefix}${id}`);
  // Nothing changed: what's here stays as it is written, so that nothing is saved for it.
  return { next: changed.length > 0 ? next : here, changed };
}

const given = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
