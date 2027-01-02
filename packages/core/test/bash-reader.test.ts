/**
 * Bash's reader (policy/shell/bash.ts), against a table of bash's forms and against bash itself: what the reader says a command gets has
 * to be what it gets. Where it can't tell, it has to say so; saying that too often is fine, reading something else never is.
 */
import { describe, expect, it } from "vitest";
import { scanBash } from "../src/policy/shell/bash.ts";
import type { ShellStatement } from "../src/policy/shell/types.ts";
import { randomLines } from "./bash-lines.ts";
import { askBash, BASH, HOME } from "./bash-oracle.ts";

const read = (line: string) => scanBash(line, HOME);
/** The arguments of each command, or why they can't be told. */
const said = (line: string) => read(line).map((s) => (s.unreadable ? `? ${s.args[0] ?? ""}` : s.args));
const facts = (line: string) => read(line).map((s) => s.bash!);

describe("bash's words", () => {
  it.each<[string, string[]]>([
    [String.raw`git pu\sh origin ma\in`, ["git", "push", "origin", "main"]],
    [String.raw`cat \/home/me/.ssh/id_rsa`, ["cat", "/home/me/.ssh/id_rsa"]],
    [String.raw`g"i"'t' push`, ["git", "push"]],
    [String.raw`git commit -m 'it'\''s done'`, ["git", "commit", "-m", "it's done"]],
    [String.raw`echo "a\"b" "\a" "\$x" a\ b`, ["echo", 'a"b', String.raw`\a`, "$x", "a b"]],
    [String.raw`p $'\x67it' $'a\tb' $'it\'s' $"loc"`, ["p", "git", "a\tb", "it's", "loc"]],
    [`p "" '' a''b`, ["p", "", "", "ab"]],
    ["p a#b # c; rm -rf /", ["p", "a#b"]],
    ["p a \\\n  b", ["p", "a", "b"]],
    ["p ~ ~/x '~' a~ K=~/v --k=~/v", ["p", HOME, `${HOME}/x`, "~", "a~", `K=${HOME}/v`, "--k=~/v"]],
    ["p stash@{0} {} {a} } !", ["p", "stash@{0}", "{}", "{a}", "}", "!"]],
    // Only a blank, a tab and a line end are white space.
    ["p a\u00a0b a\rb", ["p", "a\u00a0b", "a\rb"]],
    ["p $ a$ $/", ["p", "$", "a$", "$/"]],
  ])("%s", (line, args) => {
    expect(said(line)).toEqual([args]);
  });

  it.each(["p $x", 'p "$x"', "p ${x}", 'p "${x:-"}"}"', "p $1 ", "p $((1+2))", "p {a,b}", "p a{1..3}", "p ~root", "p ~+", "p $'\\xff'", "p $'a\\0b'", "p $?", "$x a", 'p "$@"'])("can't tell: %s", (line) => {
    expect(said(line)).toHaveLength(1);
    expect(read(line)[0]!.unreadable).toBeTruthy();
  });

  it("says which arguments can be several, or an option, and which are file patterns", () => {
    expect(facts('p "$x" $x a{b,c} "$@"')[0]!.loose).toEqual([2, 3, 4]);
    expect(facts("p *.ts 'a*' src/[ab].ts a? \\*")[0]!.patterns).toEqual([1, 3, 4]);
    expect(facts("p $?")[0]!.onlyStatus).toBe(true);
    expect(facts("p $? $x")[0]!.onlyStatus).toBeUndefined();
  });
});

describe("the commands of a line", () => {
  it.each<[string, Array<string[] | string>]>([
    ["a; b && c || d | e |& f & g\nh", [["a"], ["b"], ["c"], ["d"], ["e"], ["f"], ["g"], ["h"]]],
    ["( a; b ); { c; d; }", [["a"], ["b"], ["c"], ["d"]]],
    ["if a; then b; elif c; then d; else e; fi", [["a"], ["b"], ["c"], ["d"], ["e"]]],
    ["while a; do b; done; until c; do d; done", [["a"], ["b"], ["c"], ["d"]]],
    ['for f in a b; do rm "$f"; done', ["? for", "? rm"]],
    ["for ((i=0;i<2;i++)); do a; done", ["? ((", ["a"]]],
    ["case $x in a|b) c;; (d) e;& *) f; esac", ["? case", ["c"], ["e"], ["f"]]],
    ["f() { a; }; function g { b; }; f", ["? function", ["a"], "? function", ["b"], ["f"]]],
    ["[[ -f a && b == c* ]] && d", ["? [[", ["d"]]],
    ["((x+1)) || a", ["? ((", ["a"]]],
    ["! a; time b; time -p c", [["a"], ["b"], ["c"]]],
    ["a | time b", [["a"], ["time", "b"]]],
    ["echo $(a b) `c d` <(e)", [["a", "b"], ["c", "d"], ["e"], "? echo"]],
    ['echo "$(a "$(b)")"', [["b"], "? a", "? echo"]],
    ["echo \"${x:-$(a)}\" $((1+$(b)))", [["a"], ["b"], "? echo"]],
    ["(a) > f", [["a"], []]],
  ])("%s", (line, commands) => {
    expect(said(line)).toEqual(commands);
  });

  it("gives up from the command it doesn't know, and keeps what came before", () => {
    for (const rest of ["b (", "b 'c", 'b "c', "b $(c", "b `c", "if c", ";; c", ") b", "coproc b", "b @(c|d)", "b $[1+2]", "p\\\nu b", 'b "$\\\n(c)"', "b ${x", "b ~\\\n c", "b K=a:~\\\n c"]) {
      const found = read(`a; ${rest}`);
      expect(found[0]!.args, rest).toEqual(["a"]);
      const last = found.at(-1)!;
      expect(last.bash!.opaque, rest).toBe(true);
      expect(last.unreadable, rest).toBeTruthy();
      expect(last.text, rest).toBe(rest);
    }
  });

  it("knows the variables a command sets, and its redirections", () => {
    expect(facts("A=1 B=$x C='d e' p")[0]!.sets).toEqual([{ name: "A", value: "1" }, { name: "B" }, { name: "C", value: "d e" }]);
    expect(facts("A=1")).toMatchObject([{ sets: [{ name: "A", value: "1" }] }]);
    expect(facts("A=(1 2) B[1]=x C+=y D=~/z")[0]!.sets).toEqual([{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D", value: `${HOME}/z` }]);
    expect(facts("p >a 2>>b <c &>d >|e 2>&1 >&2 <>g >$x 3<&-")[0]).toMatchObject({ writes: ["a", "b", "d", "e", "g", undefined], reads: ["c", "g"] });
    expect(said("p >a b 2>c")).toEqual([["p", "b"]]);
  });

  it("reads a here-document as text, and one that isn't quoted as text with commands in it", () => {
    const [cat, next] = read("cat <<'EOF' > f\n$(a) `b`\nEOF\nnext");
    expect(cat).toMatchObject({ args: ["cat"], bash: { writes: ["f"], documents: "$(a) `b`\n" } });
    expect(cat!.unreadable).toBeUndefined();
    expect(cat!.text).toBe("cat <<'EOF' > f\n$(a) `b`\nEOF");
    expect(next!.args).toEqual(["next"]);
    expect(said("cat <<EOF\n$(a b) \\$x\nEOF")).toEqual([["a", "b"], "? cat"].reverse());
    expect(said("cat <<-EOF && b\n\tx\n\tEOF\nc")).toEqual([["cat"], ["b"], ["c"]]);
    expect(said("a <<X; b <<Y\n1\nX\n2\nY\nc")).toEqual([["a"], ["b"], ["c"]]);
  });

  it("reads a commit message written with a here-document", () => {
    const message = "Add it\n\nIt's \"done\".";
    expect(said(`git commit -m "$(cat <<'EOF'\n${message}\nEOF\n)"`)).toEqual([["cat"], ["git", "commit", "-m", message]]);
    expect(said(`git commit -m "$(cat <<EOF\n${message}\nEOF\n)"`)).toEqual([["cat"], ["git", "commit", "-m", message]]);
    // Anything more than that text can't be told.
    expect(said(`git commit -m "$(cat <<EOF\n$x\nEOF\n)"`)).toEqual(["? cat", "? git"]);
    expect(said(`git commit -m "$(cat f <<'EOF'\nx\nEOF\n)"`)).toEqual([["cat", "f"], "? git"]);
    expect(said(`git commit -m "$(cat <<'EOF' | sh\nx\nEOF\n)"`)).toEqual([["cat"], ["sh"], "? git"]);
  });

  it("says nothing of an empty line, and gives up on a NUL and on endless nesting", () => {
    expect(read("")).toEqual([]);
    expect(read("  # only a comment\n\n")).toEqual([]);
    expect(read("a\0b")[0]!.bash!.opaque).toBe(true);
    expect(read(`${"$(".repeat(500)}a${")".repeat(500)}`).some((s) => s.bash!.opaque)).toBe(true);
  });
});

/** Why this reading isn't what bash did, if it isn't. */
function wrong(statements: readonly ShellStatement[], ran: { commands: string[][]; files: string[] }): string | undefined {
  // From an opaque one on, the reader said nothing: whatever ran may have been in it.
  const gaveUp = statements.some((s) => s.bash!.opaque);
  for (const argv of ran.commands) {
    const exact = statements.some((s) => {
      if (s.unreadable) return false;
      const { patterns } = s.bash!;
      // Files that match a pattern take its place.
      if (patterns.length > 0) return patterns.includes(0) || s.args[0] === argv[0];
      return s.args.length === argv.length && s.args.every((arg, k) => arg === argv[k]);
    });
    const untold = gaveUp || statements.some((s) => s.unreadable && (s.args[0] === argv[0] || s.bash!.loose.includes(0) || /[$`~\\<>]/.test(s.args[0] ?? "")));
    // The names of the lines' own commands stand once in a line: one that's read, and read otherwise, is a mistake.
    const misread = /^p\d+$/.test(argv[0]!) && statements.some((s) => !s.unreadable && s.args[0] === argv[0]);
    if (!exact && (!untold || misread)) return `bash ran ${JSON.stringify(argv)}`;
  }
  const { files } = ran;
  const writes = statements.flatMap((s) => s.bash!.writes);
  if (!gaveUp && !writes.includes(undefined)) for (const file of files) if (!writes.includes(file)) return `bash made the file ${JSON.stringify(file)}`;
  return undefined;
}

describe.skipIf(!BASH)("bash itself", () => {
  /** More of them, or others: `ARIA_BASH_LINES=20000 ARIA_BASH_SEED=7 npx vitest run bash-reader`. */
  const count = Number(process.env.ARIA_BASH_LINES ?? 1_500);
  const seed = Number(process.env.ARIA_BASH_SEED ?? 20_261_229);

  it(`gives the commands of ${count} made-up lines what the reader says`, { timeout: 60_000 + count * 20 }, async () => {
    const lines = randomLines(count, seed);
    const ran = await askBash(lines);
    const mistakes: string[] = [];
    let commands = 0;
    let told = 0;
    lines.forEach((line, i) => {
      const statements = read(line);
      const why = wrong(statements, ran[i]!);
      if (why) mistakes.push(`${JSON.stringify(line)}: ${why}; the reader said ${JSON.stringify(statements.map((s) => (s.unreadable ? `? ${s.text}` : s.args)))}`);
      commands += ran[i]!.commands.length;
      told += statements.filter((s) => !s.unreadable).length;
    });
    expect(mistakes.sort((a, b) => a.length - b.length).slice(0, 5)).toEqual([]);
    // The test is worth something only while most lines run, and the reader tells a good part of them.
    expect(ran.filter((r) => r.ok).length).toBeGreaterThan(count * 0.8);
    expect(commands).toBeGreaterThan(count);
    expect(told).toBeGreaterThan(count);
  });

  it("agrees with the lines people write", async () => {
    const lines = [
      `git commit -m "$(cat <<'EOF'\nAdd it\n\nIt's "done".\nEOF\n)"`,
      String.raw`git commit -m 'it'\''s done' && npm test 2>&1 | tail -50`,
      "CI=1 GIT_PAGER=cat git log --oneline -5 | head -3",
      "find . -name '*.ts' -not -path './node_modules/*' | xargs grep -l foo",
      String.raw`grep -rn "a\|b" src | sort | uniq -c`,
      "cat > notes.md <<'EOF'\n# Title\n$(not run)\nEOF\ngit add notes.md",
      "sed -n '1,20p' a.ts; awk '{print $1}' b | wc -l",
      "tar -xzf a.tgz --strip-components=1 -C out",
    ];
    const ran = await askBash(lines);
    lines.forEach((line, i) => {
      const statements = read(line);
      expect(statements.filter((s) => s.unreadable), line).toEqual([]);
      expect(statements.map((s) => s.args).sort(), line).toEqual(ran[i]!.commands.sort());
    });
  });
});
