/**
 * Bash's reader: a command line's commands and their arguments, the way bash reads them (docs/linux-plan.md, "Reading bash"). It answers
 * the same question as PowerShell's reader (powershell.ts), so the rules above it are one set.
 *
 * **It never guesses.** It knows a list of bash's forms, and what's outside it makes a command unreadable, which never runs on its own
 * and is refused for git and gh. It may say that more often than needed; it may never read something else than bash does, and
 * bash-reader.test.ts holds it to that by asking bash itself.
 *
 * What it knows:
 * - quotes (`'…'`, `"…"`, `$'…'`), `\` before a character and at the end of a line, comments;
 * - `;`, `&`, `&&`, `||`, `|`, `|&` and line ends between commands, `( … )` and `{ …; }` around them, and `if`, `for`, `while`, `until`,
 *   `select`, `case`, functions, `[[ … ]]` and `(( … ))`: the commands in them are commands of their own, and what isn't one (a loop's
 *   head, a redirection after `done`) stands as an unreadable one, so nothing of a line goes unseen;
 * - what bash fills in when it runs (`$x`, `${…}`, `$(…)`, `` `…` ``, `$((…))`, `{a,b}`, `<(…)`): the argument can't be told, and the
 *   commands inside run too, so they're read as well. `$(cat <<'EOF' … EOF)` is only a way to write a text, and is read as that text;
 * - `~`, which is your home folder; file patterns (`*.ts`); redirections with their files, and here-documents.
 */
import os from "node:os";
import type { BashFacts, ShellStatement, ShellVariable } from "./types.ts";

const COMPUTED = {
  variable: "bash fills in `$…` when it runs",
  command: "bash runs the command in `$(…)` or backticks and puts its output there",
  arithmetic: "bash works out `$((…))` when it runs",
  braces: "bash makes several words of `{…}`",
  process: "bash puts a file there for `<(…)`",
  user: "`~name` is a folder bash looks up",
  bytes: "it has a character ARIA can't write out",
  array: "it's a list",
} as const;
const STATUS = "bash fills in `$?` when it runs";

/** Deeper than this is no command anyone writes. */
const MAX_DEPTH = 20;

/** Ends a word, outside quotes. Not every white space: to bash a no-break space or a carriage return is a letter like any other. */
const isMeta = (c: string | undefined): boolean => c === undefined || c === " " || c === "\t" || c === "\n" || c === ";" || c === "&" || c === "|" || c === "<" || c === ">" || c === "(" || c === ")";
const isBlank = (c: string | undefined): boolean => c === " " || c === "\t";

const REDIRECTION = /(?:\d+|\{[A-Za-z_]\w*\})?(?:<<<|<<-|<<|<>|<&|<|>>|>\||>&|>)|&>>|&>/y;
const ASSIGNMENT = /([A-Za-z_]\w*)(?:\[([^\]\s'"\\$`]*)\])?\+?=/y;
const NAME = /^[A-Za-z_]\w*$/;
/** Commands whose arguments can be `name=(…)` and get `~` filled in after the `=`. */
const DECLARING = new Set(["declare", "typeset", "local", "export", "readonly"]);
/** Words that mean something only where a command starts. */
const RESERVED = new Set(["!", "time", "if", "then", "elif", "else", "fi", "for", "select", "while", "until", "do", "done", "case", "esac", "function", "coproc", "{", "}", "[["]);

/** On Windows bash is a cloud task's, and its home isn't this PC's: any folder outside the worktree says that. */
const HOME = os.homedir().startsWith("/") ? os.homedir() : "/home/user";

/** The text has a form ARIA doesn't know, or isn't bash. */
class Unknown extends Error {}

interface Word {
  /** As the program gets it; what's computed stands in it as written. */
  text: string;
  computed?: string;
  /** It can become several words, or none. */
  loose: boolean;
  /** It has a file pattern. */
  pattern: boolean;
  /** Nothing in it was quoted, escaped or filled in: only such a word can be a reserved one. */
  bare: boolean;
}

interface Document {
  end: string;
  literal: boolean;
  tabs: boolean;
  owner: ShellStatement;
  facts: BashFacts;
}

const emptyFacts = (): BashFacts => ({ sets: [], writes: [], reads: [], patterns: [], loose: [] });

/** A command ARIA doesn't know the form of: its words are there for the rules that look for a mention. */
export function opaqueStatement(text: string, why: string): ShellStatement {
  const trimmed = text.trim();
  return { text: trimmed, args: trimmed.split(/\s+/).filter(Boolean), unreadable: why, bash: { ...emptyFacts(), opaque: true } };
}

/** A line's commands, in the order they're written; the ones inside another command come before it. */
export function scanBash(line: string, home: string = HOME): ShellStatement[] {
  return new BashReader(line, home, 0).read();
}

class BashReader {
  private at = 0;
  private readonly found: ShellStatement[] = [];
  /** Here-documents whose text starts on the next line. */
  private documents: Document[] = [];
  /** Commands whose output another one gets. */
  private readonly handedOn = new Set<ShellStatement>();
  /** How many commands deep the reader is inside `$(…)`. */
  private nested = 0;
  /** Where the command being read starts, outside any other. */
  private from = 0;
  /** How many loops and functions deep. */
  private repeated = 0;
  /** How many compound commands deep: only a command outside all of them starts a new part of the line. */
  private compound = 0;

  constructor(
    private readonly line: string,
    private readonly home: string,
    private readonly depth: number,
  ) {}

  read(): ShellStatement[] {
    try {
      if (this.depth > MAX_DEPTH) throw new Unknown("it's nested too deep");
      // A NUL ends a line for bash, wherever it is.
      if (this.line.includes("\0")) throw new Unknown("it has a NUL character");
      this.list({});
    } catch (error) {
      if (!(error instanceof Unknown)) throw error;
      // What came before it was read and stands. From this command on nothing is certain, so the rest is one command that can't be told.
      this.found.push(opaqueStatement(this.line.slice(this.from), error.message));
    }
    // A stream or a function can take a text to another command of the line.
    if (this.found.some((statement) => statement.bash!.writes.includes(undefined) || ["exec", "function"].includes(statement.args[0] ?? ""))) return this.found;
    for (const statement of this.found) {
      const facts = statement.bash!;
      if (facts.documents !== undefined && !facts.nested && !statement.unreadable && !this.handedOn.has(statement) && ["cat", "tee"].includes(statement.args[0] ?? "")) facts.onlyText = true;
    }
    return this.found;
  }

  /** The text of a here-document that isn't quoted: what bash fills in there. */
  readDocument(): Word {
    const word: Word = { text: "", loose: false, pattern: false, bare: false };
    while (this.at < this.line.length) {
      const c = this.line[this.at]!;
      if (c === "\\") {
        const next = this.line[this.at + 1];
        if (next === "\n") this.at += 2;
        else if (next === "$" || next === "`" || next === "\\") {
          word.text += next;
          this.at += 2;
        } else {
          word.text += c;
          this.at++;
        }
      } else if (c === "$" || c === "`") this.expansion(word, true);
      else {
        word.text += c;
        this.at++;
      }
    }
    return word;
  }

  statements(): ShellStatement[] {
    return this.found;
  }

  // ── lists and compound commands ──────────────────────────────────────────────────────────────────────────────────

  /**
   * Commands up to the end, or up to what ends this list: one of the reserved words (which stays to be read), `)`, or a `case` item's
   * `;;`. The word it stopped at.
   */
  private list(until: { words?: readonly string[]; paren?: boolean; item?: boolean }): string | undefined {
    /** After a `|`, where `time` is a command like any other. */
    let piped = false;
    for (;;) {
      this.gap(true);
      if (this.nested === 0 && this.compound === 0) this.from = this.at;
      const c = this.line[this.at];
      if (c === undefined) {
        if (until.words || until.paren || until.item) throw new Unknown("it isn't complete");
        return undefined;
      }
      if (c === ")") {
        if (until.paren) return ")";
        throw new Unknown("a `)` has no beginning");
      }
      if (c === ";" && (this.line[this.at + 1] === ";" || this.line[this.at + 1] === "&")) {
        if (until.item) return ";;";
        throw new Unknown("bash doesn't run `;;` there");
      }
      const word = this.reservedHere();
      if (word && until.words?.includes(word)) return word;
      if (piped && word === "!") throw new Unknown("ARIA doesn't read a `!` there");
      if (c === ";" || c === "&" || c === "|") throw new Unknown(`bash doesn't run a \`${c}\` there`);
      const first = this.found.length;
      if (piped && word === "time") this.simple();
      else this.command();
      piped = false;
      this.gap(false);
      // What goes on through a pipe is another command's input.
      if (this.line[this.at] === "|" && this.line[this.at + 1] !== "|") for (const statement of this.found.slice(first)) this.handedOn.add(statement);
      const next = this.line[this.at];
      if (next === undefined || next === "\n" || next === ")") continue;
      if (next === ";" && (this.line[this.at + 1] === ";" || this.line[this.at + 1] === "&")) continue;
      const operator = /^(?:&&|\|\||\|&|[;&|])/.exec(this.line.slice(this.at, this.at + 2))?.[0];
      if (!operator) throw new Unknown("ARIA can't tell where the command ends");
      this.at += operator.length;
      piped = operator === "|" || operator === "|&";
      // `&&`, `||` and `|` go on after a line end; another one of them right after doesn't run.
      if (operator !== ";" && operator !== "&") {
        this.gap(true);
        if (this.line[this.at] === undefined || /[;&|)]/.test(this.line[this.at]!)) throw new Unknown(`nothing follows \`${operator}\``);
        const after = this.reservedHere();
        if (after && until.words?.includes(after)) throw new Unknown(`nothing follows \`${operator}\``);
      }
    }
  }

  /** The reserved word at this place, unread. */
  private reservedHere(): string | undefined {
    const word = /(?:[!{}]|\[\[|[a-z]+)/y;
    word.lastIndex = this.at;
    const text = word.exec(this.line)?.[0];
    if (!text || !RESERVED.has(text)) return undefined;
    let end = this.at + text.length;
    // A line that goes on after a `\` may finish another word there.
    while (this.line.startsWith("\\\n", end)) end += 2;
    return isMeta(this.line[end]) ? text : undefined;
  }

  private take(word: string): void {
    this.gap(true);
    if (this.reservedHere() !== word) throw new Unknown(`it has no \`${word}\``);
    this.at += word.length;
  }

  private command(): void {
    const start = this.at;
    const word = this.reservedHere();
    switch (word) {
      case undefined:
        break;
      case "!":
      case "time": {
        this.at += word.length;
        this.gap(false);
        if (word === "time") {
          const option = /-p(?=[ \t\n;&|()]|$)/y;
          option.lastIndex = this.at;
          if (option.test(this.line)) this.at += 2;
          this.gap(false);
        }
        const next = this.line[this.at];
        if (next === undefined || next === "\n" || next === ";" || next === "&" || next === "|" || next === ")") {
          if (word === "time") return;
          throw new Unknown("nothing follows `!`");
        }
        this.command();
        return;
      }
      case "[[":
        this.conditional(start);
        this.after();
        return;
      case "{":
      case "if":
      case "while":
      case "until":
      case "for":
      case "select":
      case "case":
        this.compound++;
        this.at += word.length;
        if (word !== "{" && word !== "if" && word !== "case") this.repeated++;
        this.body(word, start);
        if (word !== "{" && word !== "if" && word !== "case") this.repeated--;
        this.compound--;
        this.after();
        return;
      case "function": {
        this.at += word.length;
        this.gap(false);
        const name = this.word();
        if (!name.bare || !name.text) throw new Unknown("a function has no plain name");
        this.gap(false);
        if (this.line[this.at] === "(") this.emptyParens();
        this.definition(start, name.text);
        return;
      }
      case "coproc":
        throw new Unknown("ARIA doesn't read `coproc`");
      default:
        throw new Unknown(`bash doesn't run \`${word}\` there`);
    }
    if (this.line[this.at] === "(") {
      if (this.line[this.at + 1] === "(" && this.arithmeticCommand(start)) {
        this.after();
        return;
      }
      this.at++;
      this.compound++;
      this.list({ paren: true });
      this.compound--;
      this.at++;
      this.after();
      return;
    }
    this.simple();
  }

  private body(word: string, start: number): void {
    switch (word) {
      case "{":
        this.filled({ words: ["}"] });
        this.take("}");
        return;
      case "if": {
        this.filled({ words: ["then"] });
        this.take("then");
        for (;;) {
          const next = this.filled({ words: ["elif", "else", "fi"] });
          this.take(next);
          if (next === "fi") return;
          if (next === "elif") {
            this.filled({ words: ["then"] });
            this.take("then");
          } else {
            this.filled({ words: ["fi"] });
            this.take("fi");
            return;
          }
        }
      }
      case "while":
      case "until":
        this.filled({ words: ["do"] });
        this.loop();
        return;
      case "for":
      case "select":
        this.head(word, start);
        return;
      default:
        this.cases(start);
    }
  }

  /** A list with at least one command in it, as every part of a compound command has. */
  private filled(until: { words: readonly string[] }): string {
    const before = this.at;
    const ended = this.list(until)!;
    if (/^\s*$/.test(this.line.slice(before, this.at))) throw new Unknown(`nothing stands before \`${ended}\``);
    return ended;
  }

  private loop(): void {
    this.take("do");
    this.filled({ words: ["done"] });
    this.take("done");
  }

  /** `for x in a b; do … done`, `for ((…)); do … done`. The head runs nothing, but says what the variable is. */
  private head(word: string, start: number): void {
    this.gap(false);
    if (word === "for" && this.line.startsWith("((", this.at)) {
      if (!this.arithmeticCommand(start)) throw new Unknown("ARIA can't read the loop's `((`");
      this.gap(false);
      if (this.line[this.at] === ";") this.at++;
    } else {
      const name = this.word();
      if (!name.bare || !NAME.test(name.text)) throw new Unknown("a loop has no plain variable");
      const args = [word, name.text];
      this.gap(true);
      if (/^in(?=[ \t\n;&|()]|\\\n|$)/.test(this.line.slice(this.at, this.at + 4))) {
        this.at += 2;
        args.push("in");
        for (;;) {
          this.gap(false);
          const c = this.line[this.at];
          if (c === undefined || c === ";" || c === "\n") break;
          if (isMeta(c) && !this.processHere()) throw new Unknown("ARIA can't read the loop's list");
          args.push(this.word().text);
        }
        this.push({ text: this.line.slice(start, this.at), args, unreadable: "it's the head of a loop", bash: { ...emptyFacts(), sets: [{ name: name.text }] } });
        if (this.line[this.at] === ";") this.at++;
      } else {
        this.push({ text: `${word} ${name.text}`, args, unreadable: "it's the head of a loop", bash: { ...emptyFacts(), sets: [{ name: name.text }] } });
        if (this.line[this.at] === ";") this.at++;
      }
    }
    this.gap(true);
    if (this.reservedHere() === "{") {
      this.take("{");
      this.filled({ words: ["}"] });
      this.take("}");
    } else this.loop();
  }

  private cases(start: number): void {
    this.gap(false);
    const word = this.word();
    this.gap(true);
    if (!/^in(?=[ \t\n;&|()]|\\\n|$)/.test(this.line.slice(this.at, this.at + 4))) throw new Unknown("it has no `in`");
    this.at += 2;
    this.push({ text: this.line.slice(start, this.at), args: ["case", word.text, "in"], unreadable: "it's the head of a `case`" });
    for (;;) {
      this.gap(true);
      if (this.reservedHere() === "esac") break;
      if (this.line[this.at] === "(") this.at++;
      for (;;) {
        this.gap(false);
        if (isMeta(this.line[this.at])) throw new Unknown("ARIA can't read a pattern of the `case`");
        this.word();
        this.gap(false);
        const c = this.line[this.at++];
        if (c === ")") break;
        if (c !== "|") throw new Unknown("ARIA can't read a pattern of the `case`");
      }
      const ended = this.list({ words: ["esac"], item: true });
      if (ended === "esac") break;
      this.at += this.line.startsWith(";;&", this.at) ? 3 : 2;
    }
    this.take("esac");
  }

  private emptyParens(): void {
    this.at++;
    this.gap(false);
    if (this.line[this.at] !== ")") throw new Unknown("ARIA can't read what's in the `(`");
    this.at++;
  }

  /** What a function does is read as if it ran: something in the line will call it. */
  private definition(start: number, name: string): void {
    this.push({ text: this.line.slice(start, this.at), args: ["function", name], unreadable: "it defines a function" });
    this.gap(true);
    const word = this.reservedHere();
    if (this.line[this.at] !== "(" && !(word && ["{", "if", "while", "until", "for", "select", "case", "[["].includes(word))) throw new Unknown("a function has no body");
    this.compound++;
    this.repeated++;
    this.command();
    this.repeated--;
    this.compound--;
  }

  /** Redirections after a compound command (`done > file`): they stand as a command of their own. */
  private after(): void {
    const from = this.at;
    const facts = emptyFacts();
    const statement: ShellStatement = { text: "", args: [], bash: facts };
    let any = false;
    for (;;) {
      this.gap(false);
      if (!this.redirectionHere()) break;
      this.redirection(statement, facts);
      any = true;
    }
    if (!any) return;
    statement.text = this.line.slice(from, this.at).trim();
    this.push(statement);
  }

  /** `[[ … ]]` compares and looks at files. What it says isn't read, but a command in it runs. */
  private conditional(start: number): void {
    this.at += 2;
    for (;;) {
      this.gap(true);
      const c = this.line[this.at];
      if (c === undefined || c === ";") throw new Unknown("a `[[` isn't closed");
      if (this.line.startsWith("]]", this.at) && isMeta(this.line[this.at + 2])) break;
      if (c === "&" && this.line[this.at + 1] !== "&") throw new Unknown("ARIA can't read what's in the `[[`");
      if (c === "&") this.at += 2;
      else if (isMeta(c) && !this.processHere()) this.at++;
      else this.word();
    }
    this.at += 2;
    this.push({ text: this.line.slice(start, this.at), args: ["[["], unreadable: "it's a test ARIA doesn't read" });
  }

  /** `((…))` as a command. False when it's two brackets that only stand together: `((a); b)`. */
  private arithmeticCommand(start: number): boolean {
    const before = this.at;
    const kept = this.found.length;
    this.at += 2;
    if (!this.arithmetic({ text: "", loose: false, pattern: false, bare: false })) {
      this.at = before;
      this.found.length = kept;
      return false;
    }
    this.push({ text: this.line.slice(start, this.at), args: ["(("], unreadable: "it's arithmetic ARIA doesn't read" });
    return true;
  }

  // ── a simple command ─────────────────────────────────────────────────────────────────────────────────────────────

  private simple(): void {
    const start = this.at;
    const facts = emptyFacts();
    const statement: ShellStatement = { text: "", args: [], bash: facts };
    let unreadable: string | undefined;
    let other = false;
    const why = (reason: string | undefined) => {
      if (!reason) return;
      if (reason !== STATUS) other = true;
      if (!unreadable || unreadable === STATUS) unreadable = reason;
    };
    let end = this.at;
    for (;;) {
      this.gap(false);
      const c = this.line[this.at];
      if (this.redirectionHere()) {
        this.redirection(statement, facts);
        end = this.at;
        continue;
      }
      if (c === "(") {
        // `name()` is a function; any other bracket here isn't bash.
        const name = statement.args[0];
        if (statement.args.length !== 1 || facts.sets.length > 0 || facts.writes.length > 0 || facts.reads.length > 0 || unreadable || this.line.slice(start, end) !== name) throw new Unknown("ARIA can't read the `(` there");
        this.emptyParens();
        this.definition(start, name);
        return;
      }
      if (isMeta(c) && !this.processHere()) break;
      if (statement.args.length === 0) {
        ASSIGNMENT.lastIndex = this.at;
        const assignment = ASSIGNMENT.exec(this.line);
        if (assignment) {
          this.at = ASSIGNMENT.lastIndex;
          this.assignment(facts.sets, assignment[1]!, assignment[2] !== undefined || assignment[0].endsWith("+="));
          end = this.at;
          continue;
        }
      }
      const place = statement.args.length;
      const declares = place > 0 && DECLARING.has(statement.args[0]!);
      const word = this.word();
      if (declares && this.line[this.at] === "(" && /^[A-Za-z_]\w*\+?=$/.test(word.text)) {
        this.items();
        why(COMPUTED.array);
      }
      statement.args.push(word.text);
      why(word.computed);
      if (word.loose) facts.loose.push(place);
      if (word.pattern) facts.patterns.push(place);
      end = this.at;
    }
    if (end === start) throw new Unknown("ARIA can't tell where the command starts");
    statement.text = this.line.slice(start, end);
    if (unreadable) {
      statement.unreadable = unreadable;
      if (!other) facts.onlyStatus = true;
    }
    this.push(statement);
  }

  /** The value after `name=`. */
  private assignment(sets: ShellVariable[], name: string, partial: boolean): void {
    if (this.line[this.at] === "(") {
      this.items();
      sets.push({ name });
      return;
    }
    const value: Word = isMeta(this.line[this.at]) && !this.processHere() ? { text: "", loose: false, pattern: false, bare: true } : this.word(true);
    sets.push(value.computed || partial ? { name } : { name, value: value.text });
  }

  /** The items of a list: `(a b)`. */
  private items(): void {
    this.at++;
    for (;;) {
      this.gap(true);
      const c = this.line[this.at];
      if (c === ")") break;
      if (isMeta(c) && !this.processHere()) throw new Unknown("ARIA can't read the list");
      this.word();
    }
    this.at++;
  }

  private redirectionHere(): boolean {
    if (this.processHere()) return false;
    REDIRECTION.lastIndex = this.at;
    return REDIRECTION.test(this.line);
  }

  private processHere(): boolean {
    const c = this.line[this.at];
    return (c === "<" || c === ">") && this.line[this.at + 1] === "(";
  }

  private redirection(statement: ShellStatement, facts: BashFacts): void {
    REDIRECTION.lastIndex = this.at;
    const whole = REDIRECTION.exec(this.line)![0];
    this.at += whole.length;
    const operator = whole.replace(/^(?:\d+|\{\w+\})/, "");
    // `{x}>file` puts the stream's number in `x`, and `{PATH}>file` in PATH.
    const variable = /^\{(\w+)\}/.exec(whole)?.[1];
    if (variable) facts.sets.push({ name: variable });
    this.gap(false);
    if (operator === "<<" || operator === "<<-") {
      this.documents.push({ ...this.documentEnd(), tabs: operator === "<<-", owner: statement, facts });
      return;
    }
    if (isMeta(this.line[this.at]) && !this.processHere()) throw new Unknown("a redirection has no file");
    const word = this.word();
    // A name that becomes several isn't one bash takes.
    const file = word.computed || word.loose || word.pattern ? undefined : word.text;
    switch (operator) {
      case "<<<":
        facts.documents = `${facts.documents ?? ""}${word.text}\n`;
        return;
      case "<":
        facts.reads.push(file);
        return;
      case "<>":
        facts.reads.push(file);
        facts.writes.push(file);
        return;
      case "<&":
      case ">&":
        // `2>&1`, `>&-`: another of its own streams. `>& file` is a file.
        if (file !== undefined && /^(?:\d+-?|-)$/.test(file)) return;
        (operator === "<&" ? facts.reads : facts.writes).push(file);
        return;
      default:
        facts.writes.push(file);
    }
  }

  // ── here-documents ───────────────────────────────────────────────────────────────────────────────────────────────

  /** The word that ends a here-document. Quoted in any part, its text is taken as it is. */
  private documentEnd(): { end: string; literal: boolean } {
    let end = "";
    let literal = false;
    const from = this.at;
    while (!isMeta(this.line[this.at])) {
      const c = this.line[this.at]!;
      if (c === "'" || c === '"') {
        const close = this.line.indexOf(c, this.at + 1);
        const text = close < 0 ? undefined : this.line.slice(this.at + 1, close);
        if (text === undefined || text.includes("\n") || (c === '"' && /[\\$`]/.test(text))) throw new Unknown("ARIA can't read where a here-document ends");
        end += text;
        literal = true;
        this.at = close + 1;
      } else if (c === "\\") {
        const next = this.line[this.at + 1];
        if (next === undefined || next === "\n") throw new Unknown("ARIA can't read where a here-document ends");
        end += next;
        literal = true;
        this.at += 2;
      } else if (c === "$" || c === "`") {
        throw new Unknown("ARIA can't read where a here-document ends");
      } else {
        end += c;
        this.at++;
      }
    }
    if (this.at === from) throw new Unknown("a here-document has no end");
    return { end, literal };
  }

  /** A line end: the texts of the here-documents started on this line follow it. */
  private newline(): void {
    this.at++;
    const waiting = this.documents;
    this.documents = [];
    for (const document of waiting) {
      const from = this.at;
      let text = "";
      let closed = false;
      while (this.at < this.line.length) {
        let end = this.line.indexOf("\n", this.at);
        if (end < 0) end = this.line.length;
        let line = this.line.slice(this.at, end);
        this.at = Math.min(end + 1, this.line.length);
        // Unquoted, a `\` at the end of a line joins the next one to it, before bash looks for the end.
        while (!document.literal && /(?:^|[^\\])(?:\\\\)*\\$/.test(line) && end < this.line.length) {
          const next = this.line.indexOf("\n", this.at);
          end = next < 0 ? this.line.length : next;
          line = line.slice(0, -1) + this.line.slice(this.at, end);
          this.at = Math.min(end + 1, this.line.length);
        }
        if (document.tabs) line = line.replace(/^\t+/, "");
        if (line === document.end) {
          closed = true;
          break;
        }
        // Inside `$(…)` some versions of bash take `EOF)` as the end as well.
        if (this.nested > 0 && line.startsWith(document.end)) throw new Unknown("ARIA can't tell where a here-document ends");
        text += `${line}\n`;
      }
      if (!closed && this.nested > 0) throw new Unknown("a here-document isn't closed");
      if (!document.literal) {
        const inner = new BashReader(text, this.home, this.depth + 1);
        let word: Word;
        try {
          word = inner.readDocument();
        } catch (error) {
          if (error instanceof Unknown) throw new Unknown("ARIA can't read a here-document");
          throw error;
        }
        for (const statement of inner.statements()) this.push(statement, true);
        text = word.text;
        if (word.computed) {
          document.owner.unreadable ??= word.computed;
          delete document.facts.onlyStatus;
        }
      }
      document.facts.documents = `${document.facts.documents ?? ""}${text}`;
      document.owner.text += `\n${this.line.slice(from, this.at).replace(/\n$/, "")}`;
    }
  }

  // ── words ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Blanks, lines that go on after a `\`, comments, and line ends when `lines`. */
  private gap(lines: boolean): void {
    for (;;) {
      const c = this.line[this.at];
      if (isBlank(c)) this.at++;
      else if (c === "\\" && this.line[this.at + 1] === "\n") this.at += 2;
      else if (c === "#" && (this.at === 0 || isMeta(this.before()))) {
        while (this.at < this.line.length && this.line[this.at] !== "\n") this.at++;
      } else if (c === "\n" && lines) this.newline();
      else return;
    }
  }

  /** The character before this place, as bash sees it: a `\` at the end of a line isn't there. */
  private before(): string | undefined {
    let k = this.at - 1;
    while (k >= 1 && this.line[k] === "\n" && this.line[k - 1] === "\\") k -= 2;
    return k < 0 ? undefined : this.line[k];
  }

  /** A word from its first character. `value`: it's what stands after `name=`. */
  private word(value = false): Word {
    const word: Word = { text: "", loose: false, pattern: false, bare: true };
    /** The word without what's quoted, where a brace or a bracket counts. */
    let plain = "";
    const unquoted = (c: string) => {
      plain += c;
      word.text += c;
    };
    for (;;) {
      const c = this.line[this.at];
      if (this.processHere()) {
        const start = this.at;
        this.at += 2;
        this.inside({ paren: true });
        word.text += this.line.slice(start, this.at);
        plain += "\u0001";
        word.computed ??= COMPUTED.process;
        word.bare = false;
        continue;
      }
      if (isMeta(c)) break;
      switch (c) {
        case "\\": {
          const next = this.line[this.at + 1];
          if (next === "\n") {
            // Bash reads on as if the line end weren't there, so what stands on both sides is one word, or one operator (`2\⏎>x`).
            while (this.line.startsWith("\\\n", this.at)) this.at += 2;
            const after = this.line[this.at];
            if (!isMeta(after) || ((after === "<" || after === ">" || after === "(") && !isBlank(this.line[this.at - 1]))) throw new Unknown("a word goes on after the end of its line");
            return this.finish(word, plain);
          }
          // Alone at the very end it's itself.
          word.text += next ?? "\\";
          plain += "\u0001";
          word.bare = false;
          this.at += 2;
          continue;
        }
        case "'": {
          const end = this.line.indexOf("'", this.at + 1);
          if (end < 0) throw new Unknown("a quote isn't closed");
          word.text += this.line.slice(this.at + 1, end);
          plain += "\u0001";
          word.bare = false;
          this.at = end + 1;
          continue;
        }
        case '"':
          this.at++;
          this.doubleQuoted(word);
          plain += "\u0001";
          word.bare = false;
          continue;
        case "$":
        case "`":
          if (c === "$" && (this.line[this.at + 1] === "'" || this.line[this.at + 1] === '"')) {
            this.at++;
            if (this.line[this.at] === "'") this.ansi(word);
            else {
              this.at++;
              this.doubleQuoted(word);
            }
            plain += "\u0001";
            word.bare = false;
            continue;
          }
          if (this.expansion(word, false)) {
            plain += "\u0001";
            word.bare = false;
          } else plain += "$";
          continue;
        case "~":
          if (this.homeHere(plain, value)) {
            this.at++;
            const next = this.line[this.at];
            // `~\⏎` : bash drops the line end first, and what follows decides.
            if (next === "\\" && this.line[this.at + 1] === "\n") throw new Unknown("a `~` goes on after the end of its line");
            // Up to a slash it's a name: nobody's is yours.
            if (isMeta(next) || next === "/" || (next === ":" && (value || plain.includes("=")))) {
              word.text += this.home;
              plain += "\u0001";
            } else if (/[\w.+-]/.test(next!)) {
              word.text += "~";
              plain += "~";
              word.computed ??= COMPUTED.user;
            } else unquoted("~");
            continue;
          }
          unquoted(c);
          this.at++;
          continue;
        case "*":
        case "?":
          word.pattern = true;
          unquoted(c);
          this.at++;
          continue;
        default:
          unquoted(c!);
          this.at++;
      }
    }
    return this.finish(word, plain);
  }

  private finish(word: Word, plain: string): Word {
    if (/\[.*\]/s.test(plain)) word.pattern = true;
    if (/\{.*(?:,|\.\.).*\}/s.test(plain)) {
      word.computed ??= COMPUTED.braces;
      word.loose = true;
    }
    return word;
  }

  /** Whether a `~` here is a home folder: at a word's start, and in `name=value` also after the `=` and each `:`. */
  private homeHere(plain: string, value: boolean): boolean {
    if (plain === "") return true;
    if (value) return plain.endsWith(":");
    return /^[A-Za-z_]\w*\+?=(?:.*:)?$/s.test(plain);
  }

  /** From after the opening `"` to after the closing one. */
  private doubleQuoted(word: Word): void {
    for (;;) {
      const c = this.line[this.at];
      if (c === undefined) throw new Unknown("a quote isn't closed");
      if (c === '"') {
        this.at++;
        return;
      }
      if (c === "\\") {
        const next = this.line[this.at + 1];
        if (next === undefined) throw new Unknown("a quote isn't closed");
        if (next !== "\n") word.text += next === "$" || next === "`" || next === '"' || next === "\\" ? next : `\\${next}`;
        this.at += 2;
        continue;
      }
      if (c === "$" || c === "`") {
        this.expansion(word, true);
        continue;
      }
      word.text += c;
      this.at++;
    }
  }

  /** `$'…'` from its quote. */
  private ansi(word: Word): void {
    this.at++;
    const simple: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
    for (;;) {
      const c = this.line[this.at];
      if (c === undefined) throw new Unknown("a quote isn't closed");
      this.at++;
      if (c === "'") return;
      if (c !== "\\") {
        word.text += c;
        continue;
      }
      const rest = this.line.slice(this.at);
      const plain = simple[rest[0] ?? ""];
      if (plain !== undefined) {
        word.text += plain;
        this.at++;
        continue;
      }
      const code = /^(?:([0-7]{1,3})|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8}))/.exec(rest);
      if (!code) {
        // `\c` is a control character; what else follows stays with its backslash.
        if (rest[0] === "c" || rest[0] === "x" || rest[0] === "u" || rest[0] === "U") word.computed ??= COMPUTED.bytes;
        word.text += "\\";
        continue;
      }
      this.at += code[0].length;
      const value = code[1] !== undefined ? parseInt(code[1], 8) & 0xff : parseInt((code[2] ?? code[3] ?? code[4])!, 16);
      // A byte of a longer character, or a NUL, which ends the text for bash.
      const byte = code[1] !== undefined || code[2] !== undefined;
      if (value === 0 || (byte ? value > 0x7f : value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff))) {
        word.computed ??= COMPUTED.bytes;
        word.text += `\\${code[0]}`;
      } else word.text += String.fromCodePoint(value);
    }
  }

  // ── what bash fills in ───────────────────────────────────────────────────────────────────────────────────────────

  /** From a `$` or a backtick. False when the `$` is only that. */
  private expansion(word: Word, quoted: boolean): boolean {
    const start = this.at;
    const computed = (why: string, several = !quoted) => {
      word.text += this.line.slice(start, this.at);
      if (!word.computed || word.computed === STATUS) word.computed = why;
      if (several) word.loose = true;
      return true;
    };
    if (this.line[start] === "`") {
      this.backticks(quoted);
      return computed(COMPUTED.command);
    }
    const next = this.line[start + 1];
    // Bash drops the line end first, and then it may be `$(` or `${`.
    if (next === "\\" && this.line[start + 2] === "\n") throw new Unknown("a `$` goes on after the end of its line");
    if (next === "(") {
      if (this.line[start + 2] === "(") {
        const kept = this.found.length;
        this.at = start + 3;
        if (this.arithmetic(word)) return computed(COMPUTED.arithmetic);
        this.found.length = kept;
      }
      this.at = start + 2;
      const text = this.inside({ paren: true });
      if (text !== undefined && quoted) {
        this.found.at(-1)!.bash!.onlyText = true;
        word.text += text;
        return true;
      }
      return computed(COMPUTED.command);
    }
    if (next === "{") {
      this.at = start + 2;
      const many = this.parameter(quoted);
      return computed(COMPUTED.variable, !quoted || many);
    }
    if (next === "[") throw new Unknown("ARIA doesn't read `$[…]`");
    if (next !== undefined && /[A-Za-z_]/.test(next)) {
      const name = /[A-Za-z_]\w*/y;
      name.lastIndex = start + 1;
      this.at = start + 1 + name.exec(this.line)![0].length;
      return computed(COMPUTED.variable);
    }
    if (next !== undefined && /[0-9@*#?$!-]/.test(next)) {
      this.at = start + 2;
      if (next === "?") {
        word.text += "$?";
        word.computed ??= STATUS;
        return true;
      }
      return computed(COMPUTED.variable, !quoted || next === "@");
    }
    word.text += "$";
    this.at++;
    return false;
  }

  /** `${…}` from after its brace to after the closing one. True when it can be several words even in quotes. */
  private parameter(quoted: boolean): boolean {
    const start = this.at;
    const inner: Word = { text: "", loose: false, pattern: false, bare: false };
    for (;;) {
      const c = this.line[this.at];
      if (c === undefined) throw new Unknown("a `${` isn't closed");
      if (c === "}") {
        this.at++;
        return /[@*]/.test(this.line.slice(start, this.at));
      }
      if (c === "\\") this.at += 2;
      else if (c === '"') {
        this.at++;
        this.doubleQuoted(inner);
      } else if (c === "'") {
        // In `"${x#'…'}"` bash takes it as a quote for some operators and as itself for others.
        if (quoted) throw new Unknown("ARIA can't read a quote in `${…}`");
        const end = this.line.indexOf("'", this.at + 1);
        if (end < 0) throw new Unknown("a quote isn't closed");
        this.at = end + 1;
      } else if (c === "$" && (this.line[this.at + 1] === "'" || this.line[this.at + 1] === '"')) {
        throw new Unknown("ARIA can't read a quote in `${…}`");
      } else if (c === "$" || c === "`") this.expansion(inner, quoted);
      else if ((c === "<" || c === ">") && this.line[this.at + 1] === "(") throw new Unknown("ARIA can't read `<(` in `${…}`");
      else this.at++;
    }
  }

  /** `((…))` from after its brackets to after the closing ones. False when they aren't arithmetic's. */
  private arithmetic(word: Word): boolean {
    let open = 0;
    for (;;) {
      const c = this.line[this.at];
      if (c === undefined) return false;
      if (c === "(") open++;
      else if (c === ")") {
        if (open > 0) open--;
        else if (this.line[this.at + 1] === ")") {
          this.at += 2;
          return true;
        } else return false;
      } else if (c === "$" || c === "`") {
        this.expansion({ ...word }, true);
        continue;
      } else if (c === "'" || c === '"' || c === "\\" || c === "#") throw new Unknown("ARIA can't read what's in the `((`");
      else if (c === "\n" && this.documents.length > 0) throw new Unknown("ARIA can't read a here-document there");
      this.at++;
    }
  }

  /**
   * The commands in `$(…)` or `<(…)`, from after the bracket to after the closing one. They run too. When all of it is a `cat` of a
   * here-document that says everything itself, its text: that's how a commit message of several lines is written.
   */
  private inside(until: { paren: true }): string | undefined {
    if (this.depth + this.nested > MAX_DEPTH) throw new Unknown("it's nested too deep");
    // The here-documents of the line around it come after it; bash's versions don't agree on a line end in between.
    const waiting = this.documents;
    const from = this.at;
    this.documents = [];
    this.nested++;
    const first = this.found.length;
    this.list(until);
    this.at++;
    this.nested--;
    if (this.documents.length > 0) throw new Unknown("a here-document isn't closed");
    if (waiting.length > 0 && this.line.slice(from, this.at).includes("\n")) throw new Unknown("ARIA can't read a here-document there");
    this.documents = waiting;
    const inner = this.found.slice(first);
    const only = inner.length === 1 ? inner[0]! : undefined;
    const facts = only?.bash;
    if (!only || !facts || only.unreadable || only.args.length !== 1 || only.args[0] !== "cat") return undefined;
    if (facts.sets.length > 0 || facts.writes.length > 0 || facts.reads.length > 0 || facts.documents === undefined) return undefined;
    return facts.documents.replace(/\n+$/, "");
  }

  /** From a backtick to after the closing one. Inside, a `\` before `$`, a backtick or a `\` goes away first. */
  private backticks(quoted: boolean): void {
    let text = "";
    this.at++;
    for (;;) {
      const c = this.line[this.at];
      if (c === undefined) throw new Unknown("a backtick isn't closed");
      this.at++;
      if (c === "`") break;
      const next = this.line[this.at];
      if (c === "\\" && next !== undefined && (next === "`" || next === "\\" || next === "$" || (quoted && next === '"'))) {
        text += next;
        this.at++;
      } else text += c;
    }
    if (this.documents.length > 0 && text.includes("\n")) throw new Unknown("ARIA can't read a here-document there");
    for (const statement of new BashReader(text, this.home, this.depth + this.nested + 1).read()) this.push(statement, true);
  }

  private push(statement: ShellStatement, nested = this.nested > 0): void {
    statement.bash ??= emptyFacts();
    if (nested) statement.bash.nested = true;
    if (this.repeated > 0) statement.bash.again = true;
    this.found.push(statement);
  }
}
