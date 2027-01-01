/**
 * PowerShell's reader: a command line's commands and their arguments, the way PowerShell reads them (PLAN.md §4.8, D21). Bash has
 * a reader of its own (bash.ts); what follows from a command is the same for both.
 */
import type { ShellStatement } from "./types.ts";

/**
 * Text that lets an allowed operation reach outside its folder: variables and subexpressions ($env:…, $(…)), script
 * blocks, type literals, escapes, redirection to files, and arguments that move a tool's target or config (--prefix,
 * -C, -c, --git-dir, --output, …). `2>&1` is allowed. Quoted text is ignored, except that `$` and backticks still count
 * inside double quotes, where PowerShell expands them.
 */
const EXPANDING = /[$`]/;
const STRUCTURAL = /[{}[\]<>]/;
const TARGET_FLAGS = /(^|\s)(--prefix|--output|--output-file|-o|--git-dir|--work-tree|--config|--global|--system|--exec|--exec-path|--upload-pack|--receive-pack|--ext-diff|--userconfig|--registry|--cache)(\s|=|$)/i;

export function hasEscapeHatch(command: string): boolean {
  const withoutSingle = command.replace(/'(?:[^']|'')*'/g, "''");
  const withoutQuotes = withoutSingle.replace(/"(?:[^"`]|`.)*"/g, '""').replace(/\s2>&1(?=\s|$|\|)/g, " ");
  return EXPANDING.test(withoutSingle) || STRUCTURAL.test(withoutQuotes) || TARGET_FLAGS.test(withoutQuotes);
}

/** PowerShell's quote characters, typographic ones included (it treats ‘ ’ “ ” like ' and "). */
const SINGLE_QUOTES = new Set(["'", "\u2018", "\u2019", "\u201a", "\u201b"]);
const DOUBLE_QUOTES = new Set(['"', "\u201c", "\u201d", "\u201e"]);
/** Dashes PowerShell reads as `-` in front of a parameter (`–Path:..` is `-Path:..`). */
const DASHES = new Set(["\u2013", "\u2014", "\u2015"]);

/** What PowerShell makes of a backtick followed by this character (`` `n `` is a new line); others are the character. */
const BACKTICK_ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", "0": "\0", a: "\x07", b: "\b", f: "\f", v: "\v", e: "\x1b" };
const backtick = (c: string) => BACKTICK_ESCAPES[c] ?? c;

/** A dollar sign PowerShell expands: a variable or a subexpression (`$x`, `$env:X`, `$(…)`, `${x}`, `$_`, `$?`). */
const EXPANDS = /[\w?^$:{(]/;
/** A redirection at the start of a word (`>`, `>>`, `2>`, `*>`, `2>&1`): neither it nor its file is an argument. */
const REDIRECTION = /^[1-6*]?>>?(?:&[1-6])?/;
const isQuote = (c: string | undefined) => c !== undefined && (SINGLE_QUOTES.has(c) || DOUBLE_QUOTES.has(c));
const isNewline = (c: string | undefined) => c === "\n" || c === "\r";
const COMPUTED = {
  dollar: "PowerShell fills in `$…` when it runs",
  paren: "PowerShell runs `(…)` as an expression",
  at: "PowerShell expands `@…` when it runs",
  list: "PowerShell reads a comma between words as a list",
};

/**
 * A PowerShell line read the way PowerShell reads it (Windows PowerShell 5.1 in the sandbox, PowerShell 7 outside it):
 * its commands (split at `;`, `|`, `&&`, `||`, line ends, and the braces of a script block, whose commands run too),
 * and each one's arguments as the program gets them:
 * - quotes removed and backtick escapes decoded (`` g`it `` is `git`; none inside single quotes); typographic quotes
 *   and dashes outside quotes count as plain ones;
 * - a word that starts with a quote ends with it (`'a'b` is two arguments); a bare word takes quoted parts in
 *   (`HEAD:ma'in'` is one);
 * - `#` starting a word starts a comment, `<#…#>` is one too, a redirection (`2>&1`, `> file`) isn't an argument, and
 *   a here-string (`@'…'@`) is one.
 * `unreadable` says why the text alone doesn't tell what the program gets: PowerShell computes part of it when it runs
 * (`$x`, `${x}`, `$(…)`, `(…)`, `@x`, a list `a, b`), `--%`, or it's text PowerShell 5.1 doesn't run (an unclosed quote,
 * `<`, a stray `&`).
 */
export function scanPowerShell(line: string): ShellStatement[] {
  const statements: ShellStatement[] = [];
  const n = line.length;
  let start = 0;
  let args: string[] = [];
  let withEmpty: string[] = [];
  let unreadable: string | undefined;
  const why = (reason: string | undefined) => {
    if (reason) unreadable ??= reason;
  };
  const close = (at: number, next: number) => {
    const text = line.slice(start, at).trim();
    if (text) statements.push({ text, args, ...(withEmpty.length !== args.length ? { withEmpty } : {}), ...(unreadable ? { unreadable } : {}) });
    args = [];
    withEmpty = [];
    unreadable = undefined;
    start = next;
  };
  /** An argument; an empty one only in the reading where PowerShell 7 passes it. */
  const add = (arg: string, empty: boolean) => {
    if (!empty) args.push(arg);
    withEmpty.push(arg);
  };

  /** A quoted part from its opening quote: its text, where it ends (after the closing quote), and whether it's computed. */
  const quoted = (from: number): { text: string; end: number; computed?: string } => {
    const single = SINGLE_QUOTES.has(line[from]!);
    const quotes = single ? SINGLE_QUOTES : DOUBLE_QUOTES;
    let text = "";
    let computed: string | undefined;
    for (let k = from + 1; k < n; k++) {
      const c = line[k]!;
      if (!single && c === "`" && k + 1 < n) {
        text += backtick(line[++k]!);
        continue;
      }
      if (!single && c === "$" && EXPANDS.test(line[k + 1] ?? "")) computed ??= COMPUTED.dollar;
      if (quotes.has(c)) {
        // A doubled quote is a literal quote.
        if (quotes.has(line[k + 1] ?? "")) {
          text += c;
          k++;
          continue;
        }
        return { text, end: k + 1, ...(computed ? { computed } : {}) };
      }
      text += c;
    }
    return { text, end: n, computed: computed ?? "a quote isn't closed" };
  };

  /** A here-string from its `@'` or `@"`, through the `'@` or `"@` that starts a line. */
  const hereString = (from: number): { text: string; end: number; computed?: string } => {
    const single = SINGLE_QUOTES.has(line[from + 1]!);
    const quotes = single ? SINGLE_QUOTES : DOUBLE_QUOTES;
    const body: string[] = [];
    let k = line.indexOf("\n", from) + 1;
    while (k > 0) {
      const lineEnd = line.indexOf("\n", k);
      const text = line.slice(k, lineEnd < 0 ? n : lineEnd).replace(/\r$/, "");
      if (quotes.has(text[0] ?? "") && text[1] === "@") {
        const content = body.join("\n");
        const computed = !single && /(^|[^`])\$[\w?^$:{(]/.test(content) ? COMPUTED.dollar : undefined;
        return { text: single ? content : content.replace(/`(.)/g, (_, c: string) => backtick(c)), end: k + 2, ...(computed ? { computed } : {}) };
      }
      body.push(text);
      if (lineEnd < 0) break;
      k = lineEnd + 1;
    }
    return { text: body.join("\n"), end: n, computed: "a here-string isn't closed" };
  };

  /** A word from its first character: a quoted one ends with its quote; a bare one takes quoted parts in. */
  const word = (from: number): { text: string; raw: string; end: number; computed?: string; list?: boolean } => {
    if (isQuote(line[from])) {
      const part = quoted(from);
      return { ...part, raw: line.slice(from, part.end) };
    }
    let text = "";
    let computed: string | undefined;
    let last = "";
    let k = from;
    while (k < n) {
      const c = line[k]!;
      // A brace opens or closes a script block, whose commands are commands of their own.
      if (/\s/.test(c) || c === ";" || c === "|" || c === "&" || c === "{" || c === "}") break;
      if (c === "`") {
        // At a word's start it continues the command on the next line; inside a word it escapes the line break.
        if (isNewline(line[k + 1]) && k === from) break;
        if (line[k + 1] === "\r" && line[k + 2] === "\n") {
          text += "\r\n";
          k += 3;
        } else {
          if (k + 1 < n) text += backtick(line[k + 1]!);
          k += 2;
        }
        last = "";
        continue;
      }
      if (isQuote(c)) {
        const part = quoted(k);
        computed ??= part.computed;
        text += part.text;
        k = part.end;
        last = "";
        continue;
      }
      if (c === "$" && line[k + 1] === "{") {
        // A variable written with braces (`${x}`): its name runs to the closing brace.
        const end = line.indexOf("}", k + 2);
        computed ??= COMPUTED.dollar;
        text += line.slice(k, end < 0 ? n : end + 1);
        k = end < 0 ? n : end + 1;
        last = "";
        continue;
      }
      if (c === "$" && EXPANDS.test(line[k + 1] ?? "")) computed ??= COMPUTED.dollar;
      else if (c === "(" || c === ")") computed ??= COMPUTED.paren;
      text += DASHES.has(c) ? "-" : c;
      last = c;
      k++;
    }
    return { text, raw: line.slice(from, k), end: Math.min(k, n), ...(computed ? { computed } : {}), ...(last === "," ? { list: true } : {}) };
  };

  let i = 0;
  while (i < n) {
    const c = line[i]!;
    if (isNewline(c)) {
      close(i, i + 1);
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "`" && isNewline(line[i + 1])) {
      i += line[i + 1] === "\r" && line[i + 2] === "\n" ? 3 : 2;
      continue;
    }
    if (c === ";" || c === "|" || c === "{" || c === "}") {
      const length = c === "|" && line[i + 1] === "|" ? 2 : 1;
      close(i, i + length);
      i += length;
      continue;
    }
    if (c === "&") {
      if (line[i + 1] === "&") {
        close(i, i + 2);
        i += 2;
        continue;
      }
      // The call operator, in front of the program; anywhere else PowerShell 5.1 doesn't run it.
      if (args.length === 0) add("&", false);
      else why("PowerShell 5.1 doesn't run a `&` there");
      i++;
      continue;
    }
    // At the start of a word.
    if (c === "#") {
      while (i < n && !isNewline(line[i])) i++;
      continue;
    }
    if (c === "<") {
      if (line[i + 1] === "#") {
        const end = line.indexOf("#>", i + 2);
        i = end < 0 ? n : end + 2;
      } else {
        why("PowerShell 5.1 doesn't run `<`");
        i++;
      }
      continue;
    }
    const redirection = REDIRECTION.exec(line.slice(i, i + 4))?.[0];
    if (redirection) {
      i += redirection.length;
      if (!redirection.includes("&")) {
        // Its file: attached, or the next word ($null is the usual one).
        while (i < n && (line[i] === " " || line[i] === "\t")) i++;
        if (i < n && !isNewline(line[i]) && !";|&".includes(line[i]!)) {
          const target = word(i);
          if (target.raw.toLowerCase() !== "$null") why(target.computed);
          i = target.end;
        }
      }
      continue;
    }
    if (c === "@" && isQuote(line[i + 1]) && /^[ \t]*\r?\n/.test(line.slice(i + 2))) {
      const here = hereString(i);
      add(here.text, here.text === "");
      why(here.computed);
      i = here.end;
      continue;
    }
    if (c === "@" && /[\w$({@]/.test(line[i + 1] ?? "")) why(COMPUTED.at);
    if (c === ",") why(COMPUTED.list);
    if (line.startsWith("--%", i) && (i + 3 >= n || /\s/.test(line[i + 3]!))) why("`--%` passes the rest as written, with %VARIABLES% filled in");
    const next = word(i);
    // Windows PowerShell 5.1 leaves an empty argument ('' or "") out; PowerShell 7 passes it.
    add(next.text, next.text === "" && isQuote(line[i]));
    why(next.computed);
    if (next.list) why(COMPUTED.list);
    i = next.end > i ? next.end : i + 1;
  }
  close(n, n);
  return statements;
}
