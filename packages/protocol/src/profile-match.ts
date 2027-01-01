/**
 * Which worker profile a message to ARIA asks for, read from its text (docs/chat-profile-choice-plan.md, D131, D132):
 * - `!deep` is a reference: your choice, which ARIA can't change.
 * - A profile you say ("use Deep", "the Deep profile", "(deep)", ", deep" at the end) is applied.
 * - A word that only sounds like one ("deep copy", "make it fast") is a guess: the window offers it, and nothing applies it.
 * The window shows this while you type and the engine holds ARIA to it, so both read the text here. No model.
 */
import type { ModelOption, Profile } from "./index.ts";

export type MatchedProfile = Pick<Profile, "id" | "name" | "model" | "reasoningEffort" | "isDefault">;
export type MatchedModel = Pick<ModelOption, "id" | "name" | "category">;

export interface ProfileReference<P extends MatchedProfile = MatchedProfile> {
  /** Where it is in the text. */
  start: number;
  end: number;
  profile: P;
}

export interface ProfileReading<P extends MatchedProfile = MatchedProfile> {
  /** The `!profile` references. */
  references: ProfileReference<P>[];
  /** The profiles your words ask for, once each. */
  said: P[];
  /** A profile a word of yours sounds like, when you neither referred to one nor said one. Never the default. */
  guess?: P;
}

/** Further into a message than this, words aren't looked at (a pasted log). References are found anywhere. */
const WORDS_SCANNED = 20_000;

/** Whole-word, case-insensitive: does the text name this? */
export function mentions(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "iu").test(text);
}

// ── `!profile` references ───────────────────────────────────────────────────────────────────────────────────────────

const token = (name: string) => name.trim().replace(/\s+/g, "-");

/** Each profile's reference in lower case, longest first. Two names that come out the same have none. */
function referenceKeys<P extends MatchedProfile>(profiles: readonly P[]): Array<{ key: string; profile: P }> {
  const keys = new Map<string, P | null>();
  for (const profile of profiles) {
    const key = token(profile.name).toLowerCase();
    if (key) keys.set(key, keys.has(key) ? null : profile);
  }
  return [...keys].flatMap(([key, profile]) => (profile ? [{ key, profile }] : [])).sort((a, b) => b.key.length - a.key.length);
}

/** How you refer to a profile: `!deep`, `!ci-fix`. */
export function profileReference(profile: MatchedProfile, profiles: readonly MatchedProfile[]): string | undefined {
  const own = referenceKeys(profiles).find((k) => k.profile.id === profile.id);
  return own && `!${own.key}`;
}

/** The text with its references blanked out, for what else reads it: `!quick` isn't a word about a project called quick. */
export function withoutProfileReferences(text: string, profiles: readonly MatchedProfile[]): string {
  return profileReferences(text, profiles).reduce((t, r) => t.slice(0, r.start) + " ".repeat(r.end - r.start) + t.slice(r.end), text);
}

/** Inline code and code blocks. */
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;
const inCode = (text: string, at: number) => [...text.matchAll(CODE)].some((m) => at >= m.index && at < m.index + m[0].length);

/**
 * Whether a `!` here can start a reference. In code it says "not" (`!deep`, `if !quick`, `a && !deep`), so it stands at the
 * start or after a space, and not after an operator, `return` or `if`.
 */
function mayStartReference(text: string, at: number): boolean {
  if (at === 0) return true;
  if (!/\s/.test(text[at - 1]!)) return false;
  const before = text.slice(Math.max(0, at - 16), at).trimEnd();
  return !/[=&|(<>+*{[]$/.test(before) && !/(?<![\p{L}\p{N}_])(?:return|if)$/iu.test(before) && !inCode(text, at);
}

/** Whether a reference can end here: at a space or a sentence's punctuation, with nothing after it that makes it code. */
function mayEndReference(text: string, end: number): boolean {
  const next = text[end];
  if (next === undefined) return true;
  if (!/[\s,.!?:]/.test(next) || (/[.:]/.test(next) && /[\p{L}\p{N}_]/u.test(text[end + 1] ?? ""))) return false;
  return !/^\s*(?:[=&|]|!=)/.test(text.slice(end, end + 16));
}

export function profileReferences<P extends MatchedProfile>(text: string, profiles: readonly P[]): ProfileReference<P>[] {
  const found: ProfileReference<P>[] = [];
  if (!text.includes("!")) return found;
  const keys = referenceKeys(profiles);
  for (let at = text.indexOf("!"); at !== -1; at = text.indexOf("!", at + 1)) {
    if (!mayStartReference(text, at)) continue;
    const hit = keys.find(({ key }) => text.slice(at + 1, at + 1 + key.length).toLowerCase() === key && mayEndReference(text, at + 1 + key.length));
    if (hit) found.push({ start: at, end: at + 1 + hit.key.length, profile: hit.profile });
  }
  return found;
}

/** The `!…` being typed at the cursor, for the list of profiles. */
export function profileReferenceAt(text: string, cursor: number): { start: number; end: number; query: string } | undefined {
  if (cursor < 1) return undefined;
  const at = text.lastIndexOf("!", cursor - 1);
  if (at === -1 || cursor - at > 60 || !mayStartReference(text, at)) return undefined;
  const query = text.slice(at + 1, cursor);
  if (!/^[\p{L}\p{N}_.-]*$/u.test(query)) return undefined;
  let end = cursor;
  while (end < text.length && /[\p{L}\p{N}_-]/u.test(text[end]!)) end++;
  return { start: at, end, query };
}

/**
 * The profiles to offer for what's typed after `!`, in your own order: the one it names whole first, then those that start
 * with it. The default comes after the others once you type: you'd rarely ask for what you get anyway.
 */
export function profileCandidates<P extends MatchedProfile>(profiles: readonly P[], query: string): P[] {
  const asked = query.toLowerCase();
  const keys = new Map(referenceKeys(profiles).map((k) => [k.profile.id, k.key]));
  const later = (p: P) => {
    const key = keys.get(p.id)!;
    return (key === asked ? 0 : key.startsWith(asked) ? 2 : 4) + Number(asked !== "" && p.isDefault);
  };
  return profiles.filter((p) => keys.get(p.id)?.includes(asked)).sort((a, b) => later(a) - later(b));
}

// ── Names, typos and tiers ──────────────────────────────────────────────────────────────────────────────────────────

const NON_PROFILE_WORDS = new Set(
  (
    "deeper deepest deeply deepen deepened deepening deepness quickly quicker quickest quicken quickened quickening quickness keep keeps kept beep " +
    "peep seep weep jeep deer deed deem step need feed seed weed meet feel seem been seen teen keen peer week seek peek geek leek reek meek free tree " +
    "quirk quirks quirky quack quite quiet quit quiz click stick thick trick brick kick pick sick wick nick lick dock docks does dogs dots done dont " +
    "code mode node load road test best rest west next text task last past cast vast mast fact fall fail fair far six mix this that with from into " +
    "only some more most much many make made main"
  ).split(" "),
);

const GENERIC_MODEL_TOKENS = new Set(["fake", "model", "default", "preview", "latest", "auto", "standard"]);

const collapseRuns = (s: string) => s.replace(/(.)\1+/g, "$1");
const normalizeCompact = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function isAdjacentSwap(a: string, b: string): boolean {
  if (a.length !== b.length || a === b) return false;
  for (let i = 0; i < a.length - 1; i++) {
    if (a[i] !== b[i]) {
      const swapped = a.slice(0, i) + a[i + 1]! + a[i]! + a.slice(i + 2);
      return swapped === b;
    }
  }
  return false;
}

function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + 1);
      }
      dp[i]![j] = val;
    }
  }
  return dp[m]![n]!;
}

function fuzzyScoreName(candidate: string, profileName: string, inExplicitContext: boolean): number {
  const w = candidate.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const t = profileName.toLowerCase().trim();
  if (!w || !t || NON_PROFILE_WORDS.has(w)) return 0;
  if (w === t) return inExplicitContext ? 100 : 92;

  const wCompact = normalizeCompact(w);
  const tCompact = normalizeCompact(t);
  if (!wCompact || !tCompact || NON_PROFILE_WORDS.has(wCompact)) return 0;
  if (wCompact === tCompact && tCompact.length >= 2) return inExplicitContext ? 96 : 90;
  if (tCompact.length < 3 || wCompact.length < 3) return 0;

  if (collapseRuns(wCompact) === collapseRuns(tCompact)) {
    if (wCompact.length >= tCompact.length) return inExplicitContext ? 90 : 84;
    if (inExplicitContext && wCompact.length >= tCompact.length - 1) return 84;
  }

  if (wCompact.replace(/ck/g, "k") === tCompact.replace(/ck/g, "k")) {
    return inExplicitContext ? 90 : 84;
  }

  if (isAdjacentSwap(wCompact, tCompact)) {
    return inExplicitContext ? 90 : 82;
  }

  if (Math.abs(wCompact.length - tCompact.length) > 2) return 0;
  const dist = damerauLevenshtein(wCompact, tCompact);
  if (inExplicitContext) {
    if (dist === 1 && tCompact.length >= 4 && (wCompact[0] === tCompact[0] || wCompact.at(-1) === tCompact.at(-1))) return 82;
    if (dist <= 2 && tCompact.length >= 6 && wCompact[0] === tCompact[0]) return 76;
  } else if (dist === 1 && tCompact.length >= 4 && wCompact.length >= 4 && wCompact[0] === tCompact[0] && wCompact.at(-1) === tCompact.at(-1)) {
    if (tCompact.length >= 5) return 78;
    if (wCompact.length > tCompact.length || [...wCompact].every((ch) => tCompact.includes(ch))) return 78;
  }

  return 0;
}

/** The profiles that "fast", "thorough" and "bugfix" stand for: by name first, else by model and effort. */
function tierProfiles<P extends MatchedProfile>(profiles: readonly P[], models: readonly MatchedModel[]) {
  const modelById = new Map(models.map((m) => [m.id, m]));
  const nonDefault = profiles.filter((p) => !p.isDefault);
  return {
    quick: profiles.find((p) => p.name.toLowerCase() === "quick") ?? nonDefault.find((p) => modelById.get(p.model)?.category === "lightweight" || p.reasoningEffort === "low"),
    deep: profiles.find((p) => p.name.toLowerCase() === "deep") ?? nonDefault.find((p) => modelById.get(p.model)?.category === "powerful" || p.reasoningEffort === "high" || p.reasoningEffort === "xhigh"),
    ci: profiles.find((p) => normalizeCompact(p.name) === "cifix" || p.name.toLowerCase() === "ci"),
  };
}

/** A CI fix profile on the default's model doesn't own that model's name. */
function ownsModel<P extends MatchedProfile>(profiles: readonly P[], ci: P | undefined): (p: P) => boolean {
  const defaultProfile = profiles.find((p) => p.isDefault);
  return (p) => !(p.id === ci?.id && defaultProfile !== undefined && p.model === defaultProfile.model);
}

const modelParts = (names: ReadonlyArray<string | undefined>) =>
  new Set(
    names
      .flatMap((n) => (n ? n.toLowerCase().split(/[-_.\s/]+/) : []))
      .filter((tok) => tok.length >= 2 && !GENERIC_MODEL_TOKENS.has(tok) && !/^\d+$/.test(tok)),
  );

// ── What you say ────────────────────────────────────────────────────────────────────────────────────────────────────

const WORD = String.raw`[\p{L}\p{N}_]+(?:[-.][\p{L}\p{N}_]+)*`;
/** The name of a profile, a model or a tier, of up to four words: "CI fix", "Claude Sonnet 4.6", "most powerful". */
const NAME = `${WORD}(?:[ \\t]+${WORD}){0,3}`;
const SHORTEST_NAME = `${WORD}(?:[ \\t]+${WORD}){0,3}?`;
const NOT_IN_WORD = String.raw`(?<![\p{L}\p{N}_])`;

/** The words that pick: "use Deep", "run it with quick", "with the Deep profile". */
const PICKS = String.raw`(use|using|with|via|run(?: (?:it|this|that|them))? (?:with|on|in|as)|start(?: (?:it|this|that|the session))? (?:with|on|in|as))`;
/** These also tell what someone did ("when I select Deep"), so they count only as an order. The space before is bounded: this runs while you type. */
const ORDERS = String.raw`(?<=(?:^|[,.;:!?(\n]|${NOT_IN_WORD}(?:please|pls|and|then|also))\s{0,3})(pick|choose|select|switch to)`;
/** "on Deep" and "in Deep" say a profile only with "profile" or the like after it. */
const PLACES = String.raw`(on|in)`;
const DETERMINER = String.raw`\s+(?:(?:the|a|an|my)\s+)?(?:profile\s+(?=\S))?`;

/** What may follow a name that's said: the end, punctuation, or a word that goes on about the task. Not "deep copy". */
const THEN = /^(?=\s*(?:$|[,.;:!?()[\]{}"'`—–#]|-(?:\s|$))|\s+(?:for|on|to|in|and|with|please|pls|thanks|here|instead|this|now)(?![\p{L}\p{N}_]))/iu;
/** After "model": "use the cheapest model for summaries" asks for a feature, "… for this" asks for a profile. */
const MODEL_THEN = /^(?=\s*(?:$|[,.;:!?()[\]{}"'`—–#]|-(?:\s|$))|\s+(?:and|please|pls|thanks|here|instead|for (?:this|it|that|these)|on (?:this|it))(?![\p{L}\p{N}_]))/iu;
const NOUN = /^[ \t]+(profile|worker|preset|model|session|one|mode|reasoning|effort|thinking)(?![\p{L}\p{N}_])/iu;
const PROFILE_NOUN = /^(?:profile|worker|preset)$/i;
/** Words before "profile" that are never part of its name. */
const FILLER = /^(?:the|a|an|my|this|that|with|use|using|via|on|in|as|run|to|for|of|and|pick|choose|select)$/i;
/** "don't use Deep", "without the Deep profile". */
const NEGATED = /(?<![\p{L}\p{N}_])(?:don['’]?t|do not|never|not|no|without|stop|instead of|rather than|avoid)(?:\s+[\p{L}\p{N}'’]+){0,2}\s*$/iu;

/** What the word after a name makes of it: a profile or model, the effort of one, or something else ("session", "mode"). */
type Noun = "profile" | "effort" | "other";
const nounOf = (word: string): Noun => (PROFILE_NOUN.test(word) || /^model$/i.test(word) ? "profile" : /^(?:reasoning|effort|thinking)$/i.test(word) ? "effort" : "other");

const QUICK_TIER = /^(?:fast|fastest|quick|speedy|rapid|lightweight|light|cheap|cheapest|smallest)$/i;
const DEEP_TIER = /^(?:deep|thorough|heavy|complex|powerful|strong|strongest|best|biggest|largest|most (?:powerful|capable)|intensive|rigorous|exhaustive)$/i;
const CI_TIER = /^(?:ci|ci[ _-]?fix|bug[ _-]?fix|hot[ _-]?fix)$/i;
const LOW_EFFORT = /^(?:low|minimal)$/i;
const HIGH_EFFORT = /^(?:deep|high|xhigh|max|maximum|extended|extra high)$/i;
/** Model families that are also everyday words: "fails with flash" isn't a choice. */
const EVERYDAY_FAMILY = /^(?:mini|flash|nano|light|fast|strong)$/i;
/** Well-known families the catalog may not have. */
const DEEP_FAMILY = /^(?:claude(?:[- ]?(?:opus|sonnet))?(?:[- ]?\d+(?:\.\d+)?)?|(?:opus|sonnet)(?:[- ]?\d+(?:\.\d+)?)?|gpt[- ]?5(?:\.\d+)?|codex|o1|o3)$/i;
const QUICK_FAMILY = /^(?:(?:claude[- ]?)?haiku(?:[- ]?\d+(?:\.\d+)?)?|(?:gemini[- ]?)?flash|(?:gpt[- ]?4o?[- ]?)?mini|o4[- ]?mini|nano)$/i;

/** The profile a name stands for, where you say one: a profile's name (typos too), a tier, or a model only one of them has. */
function resolveName<P extends MatchedProfile>(name: string, noun: Noun | undefined, profiles: readonly P[], models: readonly MatchedModel[]): P | undefined {
  const tiers = tierProfiles(profiles, models);
  if (noun === "effort") return LOW_EFFORT.test(name) ? tiers.quick : HIGH_EFFORT.test(name) ? tiers.deep : undefined;

  const exact = profiles.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
  if (exact) return exact;
  const scored = profiles
    .map((profile) => ({ profile, score: fuzzyScoreName(name, profile.name, true) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored[0] && (!scored[1] || scored[0].score - scored[1].score >= 15)) return scored[0].profile;

  // "fast" alone says nothing: "use the fast profile" does.
  if (noun === "profile") {
    if (QUICK_TIER.test(name)) return tiers.quick;
    if (DEEP_TIER.test(name)) return tiers.deep;
    if (CI_TIER.test(name)) return tiers.ci;
  }

  const modelById = new Map(models.map((m) => [m.id, m]));
  const owners = profiles.filter(ownsModel(profiles, tiers.ci));
  const one = (found: P[]) => {
    const others = found.filter((p) => !p.isDefault);
    return found.length === 1 ? found[0] : others.length === 1 ? others[0] : undefined;
  };
  const compact = normalizeCompact(name);
  const byName = owners.filter((p) => [p.model, modelById.get(p.model)?.name].some((n) => n && normalizeCompact(n) === compact));
  if (byName.length > 0) return one(byName);
  const parts = name.toLowerCase().split(/[-_\s]+/).filter((w) => !/^\d+(?:\.\d+)?$/.test(w));
  const partsOf = (p: P) => modelParts([p.model, modelById.get(p.model)?.name]);
  const family = parts.length > 0 ? owners.filter((p) => parts.every((w) => partsOf(p).has(w))) : [];
  if (family.length > 0) return one(family);
  const inCatalog = (families: string[]) => owners.some((p) => families.some((f) => partsOf(p).has(f)));
  if (DEEP_FAMILY.test(name) && !inCatalog(["opus", "sonnet", "claude", "gpt", "codex", "o1", "o3"])) return tiers.deep;
  if (QUICK_FAMILY.test(name) && !inCatalog(["haiku", "flash", "mini", "nano"])) return tiers.quick;
  return undefined;
}

/** The profiles the text asks for in so many words, and those it says not to use. */
function saidProfiles<P extends MatchedProfile>(text: string, profiles: readonly P[], models: readonly MatchedModel[]): { said: P[]; negated: Set<string> } {
  const said = new Map<string, P>();
  const negated = new Set<string>();
  // A name in code is code.
  const words = text.slice(0, WORDS_SCANNED).replace(CODE, (code) => " ".repeat(code.length));
  const take = (profile: P | undefined, at: number) => {
    if (!profile) return;
    if (NEGATED.test(words.slice(Math.max(0, at - 40), at))) negated.add(profile.id);
    else said.set(profile.id, profile);
  };
  /** The longest name right at `from` that stands for a profile and is followed as a said one is. */
  const nameAt = (from: number, needsNoun: boolean, verb: string): P | undefined => {
    const rest = words.slice(from, from + 120);
    for (let size = 4; size >= 1; size--) {
      const name = new RegExp(`^${WORD}(?:[ \\t]+${WORD}){${size - 1}}`, "u").exec(rest)?.[0];
      if (!name) continue;
      const after = rest.slice(name.length);
      const noun = NOUN.exec(after);
      const word = noun?.[1] ?? "";
      if (noun && (/^model$/i.test(word) ? MODEL_THEN : THEN).test(after.slice(noun[0].length)) && (!needsNoun || PROFILE_NOUN.test(word))) {
        const profile = resolveName(name, nounOf(word), profiles, models);
        if (profile) return profile;
      }
      if (needsNoun || !THEN.test(after) || (/^(?:with|via)$/i.test(verb) && EVERYDAY_FAMILY.test(name))) continue;
      const profile = resolveName(name, undefined, profiles, models);
      if (profile) return profile;
    }
    return undefined;
  };

  for (const [verbs, needsNoun] of [[PICKS, false], [ORDERS, false], [PLACES, true]] as const) {
    for (const match of words.matchAll(new RegExp(`${NOT_IN_WORD}${verbs}${DETERMINER}`, "giu"))) {
      take(nameAt(match.index + match[0].length, needsNoun, match[1]!), match.index);
    }
  }
  // "Deep profile: rework it", "I want the CI fix profile for this." The name is the longest one before the word.
  for (const match of words.matchAll(/(?<=[ \t])(?:profile|worker|preset)(?![\p{L}\p{N}_])/giu)) {
    if (!THEN.test(words.slice(match.index + match[0].length))) continue;
    const ahead = words.slice(Math.max(0, match.index - 80), match.index).trimEnd();
    const end = match.index - 80 > 0 ? match.index - 80 + ahead.length : ahead.length;
    const before = new RegExp(`${NOT_IN_WORD}(?:${WORD}[ \\t]+){0,3}${WORD}$`, "u").exec(ahead)?.[0];
    const parts = before?.split(/[ \t]+/) ?? [];
    for (let from = 0; from < parts.length; from++) {
      if (FILLER.test(parts[from]!)) continue;
      const name = parts.slice(from).join(" ");
      const profile = resolveName(name, "profile", profiles, models);
      if (!profile) continue;
      take(profile, end - name.length);
      break;
    }
  }
  for (const match of words.matchAll(new RegExp(String.raw`${NOT_IN_WORD}profile\s*[:=]\s*(?=${WORD})`, "giu"))) {
    const rest = words.slice(match.index + match[0].length, match.index + match[0].length + 120);
    for (let size = 4; size >= 1; size--) {
      const name = new RegExp(`^${WORD}(?:[ \\t]+${WORD}){${size - 1}}`, "u").exec(rest)?.[0];
      const profile = name ? resolveName(name, "profile", profiles, models) : undefined;
      if (!profile) continue;
      take(profile, match.index);
      break;
    }
  }
  for (const match of words.matchAll(/(?<![\p{L}\p{N}_])(?:effort|reasoning)\s*[:=]\s*(low|minimal|high|xhigh|max|deep)(?![\p{L}\p{N}_])/giu)) {
    take(resolveName(match[1]!, "effort", profiles, models), match.index);
  }
  // A tag in front ("[Quick] …", "deep: …") or behind ("… (deep)", "…, deep", "… — use quick", "… /quick").
  const inBrackets = String.raw`[[(]\s*(?:(?:use|with)\s+|profile(?:\s*[:=-])?\s*)?(${NAME})(?:\s+profile)?\s*[\])]`;
  const leading = new RegExp(String.raw`^\s*(?:${inBrackets}|(${SHORTEST_NAME})(?:\s+profile)?(?:\s*[:—–]|\s+-(?=\s)))(?=[\s\S]*\S)`, "iu").exec(words);
  const trailing = new RegExp(String.raw`(?:${inBrackets}|(?:\s[-—–]|[,;]|\s/(?!\s))\s*(?:(?:use|with|on)\s+)?(?:the\s+)?(${NAME})(?:\s+profile)?(?:\s+please)?)[\s.!?;]*$`, "iu").exec(words);
  // "levels: shallow, deep" is a list, not a tag.
  const inList = trailing && /^[,;]/.test(trailing[0]) && /[:,;(]\s*[\p{L}\p{N}_-]+\s*$/u.test(words.slice(0, trailing.index));
  for (const tag of [leading, inList ? null : trailing]) {
    if (!tag) continue;
    // In brackets a tier counts too: "(thorough)". After a comma only a name: "make it work, fast" isn't a choice.
    take(resolveName(tag[1] ?? tag[2]!, tag[1] ? "profile" : undefined, profiles, models), tag.index);
  }
  // "Fix the dates. Deep." and "Deep please": a sentence that is only a profile's name.
  const alone = new RegExp(String.raw`(?:(?:^|[.!?]\s+)(${SHORTEST_NAME})\s+please|[.!?]\s+(${NAME}))[\s.!]*$`, "iu").exec(words);
  // The whole message is the name, as when you answer which profile: "Deep", "the deep one", "ok, quick please".
  const answer = new RegExp(String.raw`^\s*(?:(?:yes|yeah|ok|okay|sure)(?:[,.!]\s*|\s+))?(?:the\s+)?(${SHORTEST_NAME})(?:\s+(?:one|profile|please|pls|thanks))*[\s.!]*$`, "iu").exec(words);
  for (const found of [alone, answer]) {
    if (!found) continue;
    const name = (found[1] ?? found[2]!).toLowerCase();
    take(profiles.find((p) => p.name.trim().toLowerCase() === name), found.index);
  }

  return { said: [...said.values()], negated };
}

// ── What a word sounds like ─────────────────────────────────────────────────────────────────────────────────────────

function extractExplicitPhrases(text: string): Set<string> {
  const phrases = new Set<string>();
  const add = (raw: string | undefined) => {
    const cleaned = raw?.trim().toLowerCase().replace(/^["'`[\]()]+|["'`[\]().,!?;:]+$/g, "").trim();
    if (!cleaned) return;
    phrases.add(cleaned);
    for (const part of cleaned.split(/\s+/)) {
      if (part) phrases.add(part);
    }
  };

  for (const m of text.matchAll(/\bprofile\s*[:=-]\s*([a-z0-9_-]+(?:\s+[a-z0-9_-]+)?)/gi)) add(m[1]);
  for (const m of text.matchAll(/\b(?:the\s+|a\s+|an\s+)?([a-z0-9_-]+(?:\s+[a-z0-9_-]+)?)\s+profile\b/gi)) add(m[1]);
  for (const m of text.matchAll(/\bprofile\s+([a-z0-9_-]+(?:\s+[a-z0-9_-]+)?)\b/gi)) add(m[1]);
  for (const m of text.matchAll(/\b(?:in|on)\s+(?:the\s+|a\s+|an\s+)?([a-z0-9_.-]+(?:\s+[a-z0-9_.-]+)?)\s+(?:profile|model|preset|worker)\b/gi)) {
    add(m[1]);
  }
  for (const m of text.matchAll(
    /\b(?:use|using|with|via|pick|choose|select|run\s+with|run\s+on|run\s+in|start\s+with|start\s+on|switch\s+to)\s+(?:the\s+|a\s+|an\s+)?([a-z0-9_.-]+(?:\s+[a-z0-9_.-]+)?)(?:\s+(?:profile|model|mode|one|preset|worker|session))?(?=\s+(?:for|on|to|in|and|with|please)\b|\s*[,.!?;:)\]]|\s*$)/gi,
  )) {
    add(m[1]);
  }
  const leading = /^\s*(?:[[(]\s*(?:profile(?:\s*[:=-])?\s*)?([a-z0-9][a-z0-9 _.-]{0,24}?)(?:\s*profile)?\s*[\])]\s*[:—–-]?|([a-z0-9][a-z0-9 _-]{0,18}?)(?:\s*profile)?\s*[:—–-])\s+\S/i.exec(text);
  if (leading) add(leading[1] ?? leading[2]);

  const trailing = /\S\s+(?:[[(]\s*(?:use\s+|with\s+|profile(?:\s*[:=-])?\s*)?([a-z0-9][a-z0-9 _.-]{0,24}?)(?:\s*profile)?\s*[\])]|[—–-]\s*(?:use\s+|with\s+|profile(?:\s*[:=-])?\s*)?([a-z0-9][a-z0-9 _.-]{0,20}?)(?:\s+profile)?|\/([a-z0-9_-]{2,20}))(?:\s*[.!?;]+)?\s*$/i.exec(
    text,
  );
  if (trailing) add(trailing[1] ?? trailing[2] ?? trailing[3]);

  return phrases;
}

/**
 * The profile the words sound like: exact, normalized and hyphenated names, typos, words such as "fast" or "thorough", and
 * model names and families. Undefined when nothing matches with confidence or the best two are too close. Only a guess.
 */
function guessProfile<P extends MatchedProfile>(text: string, profiles: readonly P[], models: readonly MatchedModel[]): P | undefined {
  const explicitPhrases = extractExplicitPhrases(text);
  // Once each: a pasted log repeats its words, and this runs while you type.
  const rawTokens = [...new Set(Array.from(text.matchAll(/[\p{L}\p{N}]+(?:[-_.][\p{L}\p{N}]+)*/gu), (m) => m[0].toLowerCase()))];
  const inOrder = Array.from(text.matchAll(/[\p{L}\p{N}]+/gu), (m) => m[0].toLowerCase());
  const wordTokens = [...new Set(inOrder)];
  const bigrams = [...new Set(inOrder.slice(1).map((word, i) => `${inOrder[i]!} ${word}`))];

  const scores = new Map<string, number>();
  const bump = (profile: P | undefined, score: number) => {
    if (!profile || score <= 0) return;
    const prev = scores.get(profile.id) ?? 0;
    if (score > prev) scores.set(profile.id, score);
  };

  // 1. Profile name matching (exact, normalized, prefix/suffix, and typo/fuzzy).
  for (const profile of profiles) {
    const lowerName = profile.name.toLowerCase().trim();
    if (mentions(text, profile.name)) {
      const isExplicit = explicitPhrases.has(lowerName) || explicitPhrases.has(normalizeCompact(lowerName));
      bump(profile, isExplicit ? 100 : 92);
    }
    for (const phrase of explicitPhrases) {
      bump(profile, fuzzyScoreName(phrase, profile.name, true));
    }
    for (const word of rawTokens) {
      bump(profile, fuzzyScoreName(word, profile.name, explicitPhrases.has(word)));
    }
    for (const word of wordTokens) {
      bump(profile, fuzzyScoreName(word, profile.name, explicitPhrases.has(word)));
    }
    for (const bg of bigrams) {
      bump(profile, fuzzyScoreName(bg, profile.name, explicitPhrases.has(bg)));
    }
  }

  // Identify canonical profiles for semantic intent & model-tier fallbacks.
  const modelById = new Map(models.map((m) => [m.id, m]));
  const { quick: quickProfile, deep: deepProfile, ci: ciProfile } = tierProfiles(profiles, models);

  // 2. Semantic intent keywords & aliases.
  if (quickProfile) {
    if (
      /\b(?:fast|quick|speedy|rapid|lightweight|brief|cheap)\s+(?:profile|mode|model|worker|session|preset)\b/i.test(text) ||
      /\blight\s+(?:profile|model|worker|session|preset)\b/i.test(text) ||
      /\bprofile(?:\s*[:=-])?\s*(?:fast|quick|speedy|rapid|lightweight|light|speed|low)\b/i.test(text) ||
      /\b(?:use|using|with|in|on)\s+(?:a\s+|the\s+)?(?:fast|speedy|rapid|lightweight)\b/i.test(text) ||
      /\b(?:low|minimal)\s+(?:effort|reasoning|thinking)\b/i.test(text) ||
      /\b(?:effort|reasoning)(?:\s*[:=-])?\s*low\b/i.test(text) ||
      ["fast", "speed", "speedy", "rapid", "lightweight", "low effort", "low reasoning"].some((k) => explicitPhrases.has(k))
    ) {
      bump(quickProfile, 82);
    } else if (
      /\b(?:fast|speedy|lightweight|rapid)\b(?!(?:\s*[-–])?\s*forward\b)/i.test(text) ||
      /\b(?:for\s+speed|with\s+speed|prioritize\s+speed)\b/i.test(text)
    ) {
      bump(quickProfile, 68);
    }
  }

  if (deepProfile) {
    if (
      /\b(?:deep|thorough|heavy|complex|intensive|exhaustive|rigorous|careful|powerful|strong|hard)\s+(?:profile|mode|model|worker|session|preset)\b/i.test(text) ||
      /\b(?:deep|high|xhigh|max|maximum|extra|extended|thorough|heavy|strong|intensive)\s+(?:reasoning|effort|thinking|thought|analysis)\b/i.test(text) ||
      /\b(?:reasoning|effort)(?:\s*[:=-])?\s*(?:high|xhigh|max|deep)\b/i.test(text) ||
      /\bprofile(?:\s*[:=-])?\s*(?:deep|thorough|heavy|complex|strong|powerful|high|xhigh|max)\b/i.test(text) ||
      /\b(?:use|using|with|in|on)\s+(?:a\s+|the\s+)?(?:thorough|heavy|powerful|strong|intensive|rigorous|exhaustive|in-depth|indepth)\b/i.test(text) ||
      /\b(?:think\s+hard|think\s+deeply|be\s+thorough|in-depth|indepth)\b/i.test(text) ||
      ["thorough", "heavy", "complex", "powerful", "strong", "intensive", "rigorous", "exhaustive", "high reasoning", "deep reasoning", "high effort"].some((k) =>
        explicitPhrases.has(k),
      )
    ) {
      bump(deepProfile, 82);
    } else if (
      /\b(?:thorough|thoroughly|exhaustive|rigorous)\b/i.test(text) ||
      /\b(?:heavy|complex)\s+(?:refactor|refactoring|task|analysis|investigation|audit|architecture|migration)\b/i.test(text)
    ) {
      bump(deepProfile, 68);
    }
  }

  if (ciProfile) {
    if (
      /\b(?:ci|ci\s*fix|cifix|bug\s*fix|bugfix|hotfix)\s+(?:profile|mode|worker|session|preset)\b/i.test(text) ||
      /\bprofile(?:\s*[:=-])?\s*(?:ci|ci\s*fix|cifix|bugfix|bug\s*fix|hotfix)\b/i.test(text) ||
      /\b(?:use|using|with|in|on)\s+(?:the\s+|a\s+)?(?:ci|ci\s*fix|cifix|bugfix|hotfix)\b/i.test(text) ||
      ["ci", "ci fix", "cifix", "ci-fix", "bugfix", "bug fix", "hotfix"].some((k) => explicitPhrases.has(k))
    ) {
      bump(ciProfile, 82);
    } else if (
      /\b(?:bugfix|hotfix)\b/i.test(text) ||
      /\b(?:fix\s+(?:the\s+)?(?:failing\s+|red\s+|broken\s+)?ci|failing\s+ci|red\s+ci|broken\s+ci|ci\s+failure)\b/i.test(text)
    ) {
      bump(ciProfile, 68);
    }
  }

  // 3. Model ID, display name, and model family matching.
  const owns = ownsModel(profiles, ciProfile);
  const profilesByModel = new Map<string, P[]>();
  for (const p of profiles) {
    if (!owns(p)) continue;
    const list = profilesByModel.get(p.model) ?? [];
    list.push(p);
    profilesByModel.set(p.model, list);
  }

  const catalogTokens = new Map<string, P[]>();
  for (const p of profiles) {
    if (!owns(p)) continue;
    const rm = modelById.get(p.model);
    const exactNames = [p.model, rm?.name].filter((v): v is string => Boolean(v));
    for (const exact of exactNames) {
      if (mentions(text, exact) || rawTokens.some((t) => normalizeCompact(t) === normalizeCompact(exact))) {
        const owners = profilesByModel.get(p.model) ?? [p];
        const nonDefaultOwners = owners.filter((o) => !o.isDefault);
        if (owners.length === 1) bump(p, 84);
        else if (nonDefaultOwners.length === 1 && !p.isDefault) bump(p, 76);
      }
    }
    for (const tok of modelParts(exactNames)) {
      const list = catalogTokens.get(tok) ?? [];
      if (!list.some((x) => x.id === p.id)) list.push(p);
      catalogTokens.set(tok, list);
    }
  }

  const AMBIGUOUS_ADJECTIVE_TOKENS = new Set(["strong", "light", "fast", "deep", "quick"]);
  for (const [tok, owners] of catalogTokens) {
    if (tok === "light" && /\blight\s+(?:mode|theme)\b/i.test(text)) continue;
    const isAdjective = AMBIGUOUS_ADJECTIVE_TOKENS.has(tok);
    const mentionedInContext =
      explicitPhrases.has(tok) ||
      new RegExp(`\\b(?:use|using|with)\\s+(?:the\\s+|a\\s+)?${tok}(?!\\s+(?:mode|theme)\\b)\\b`, "i").test(text) ||
      new RegExp(`\\b${tok}\\s+(?:model|profile|worker)\\b`, "i").test(text);
    const mentionedStandalone = !isAdjective && (mentions(text, tok) || rawTokens.some((r) => r.startsWith(`${tok}-`) || r.startsWith(`${tok}_`)));
    if (!mentionedInContext && !mentionedStandalone) continue;

    const nonDefaultOwners = owners.filter((o) => !o.isDefault);
    if (owners.length === 1) {
      bump(owners[0], mentionedInContext ? 80 : 74);
    } else if (nonDefaultOwners.length === 1) {
      bump(nonDefaultOwners[0], mentionedInContext ? 74 : 68);
    }
  }

  // Fallback well-known model family/tier names when not present as distinct models in the catalog.
  const hasCatalogFamily = (family: string[]) => family.some((f) => catalogTokens.has(f));
  if (deepProfile && !hasCatalogFamily(["opus", "sonnet", "claude", "gpt", "codex", "o1", "o3"])) {
    if (
      /\b(?:claude[-\s]?(?:opus|sonnet)|(?:opus|sonnet)(?:[-\s]?\d+(?:\.\d+)?)?|gpt[-\s]?5(?:\.\d+)?|o1|o3)\b/i.test(text) ||
      /\b(?:use|using|with|on|in)\s+(?:the\s+|a\s+)?(?:claude|sonnet|opus|codex)\b/i.test(text) ||
      /\b(?:claude|sonnet|opus|codex)\s+(?:model|profile|mode|worker)\b/i.test(text) ||
      ["claude", "sonnet", "opus", "codex", "o1", "o3", "gpt-5"].some((k) => explicitPhrases.has(k))
    ) {
      bump(deepProfile, 78);
    }
  }
  if (quickProfile && !hasCatalogFamily(["haiku", "flash", "mini", "nano"])) {
    if (
      /\b(?:claude[-\s]?haiku|haiku(?:[-\s]?\d+(?:\.\d+)?)?|gemini[-\s]?flash|gpt[-\s]?4o?[-\s]?mini|o4[-\s]?mini)\b/i.test(text) ||
      /\b(?:use|using|with|on|in)\s+(?:the\s+|a\s+)?(?:haiku|flash|mini|nano)\b/i.test(text) ||
      /\b(?:haiku|flash|mini|nano)\s+(?:model|profile|mode|worker)\b/i.test(text) ||
      ["haiku", "flash", "mini", "nano"].some((k) => explicitPhrases.has(k))
    ) {
      bump(quickProfile, 78);
    }
  }

  // 4. Thresholding & disambiguation.
  const THRESHOLD = 65;
  const MIN_MARGIN = 15;
  const ranked = profiles
    .map((profile) => ({ profile, score: scores.get(profile.id) ?? 0 }))
    .filter((entry) => entry.score >= THRESHOLD)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) return undefined;
  const best = ranked[0]!;
  const second = ranked[1];
  if (second && best.score - second.score < MIN_MARGIN) return undefined;
  return best.profile;
}

// ── The whole message ───────────────────────────────────────────────────────────────────────────────────────────────

export function readProfiles<P extends MatchedProfile>(text: string, profiles: readonly P[], models: readonly MatchedModel[] = []): ProfileReading<P> {
  if (!text.trim() || profiles.length === 0) return { references: [], said: [] };
  const references = profileReferences(text, profiles);
  // What's in a reference isn't a word of yours as well.
  const words = references.length > 0 ? withoutProfileReferences(text, profiles) : text;
  const { said, negated } = saidProfiles(words, profiles, models);
  if (references.length > 0 || said.length > 0) return { references, said };
  const guess = guessProfile(words.slice(0, WORDS_SCANNED), profiles, models);
  return guess && !guess.isDefault && !negated.has(guess.id) ? { references, said, guess } : { references, said };
}
