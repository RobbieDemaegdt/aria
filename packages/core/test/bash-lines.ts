/** Made-up bash lines for bash-reader.test.ts: the same ones for the same seed. */

/** A small random number generator (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pieces of words, the awkward ones most of all. Files only under a folder that isn't there, or by a plain name. */
const PIECES = [
  "a", "b", "x1", "main", "-r", "--opt", "--k=v", "k=v", "K=~/v", "K=a:~/v", "~", "~/x", "~x/y", "~+", "/nowhere/f", "./s", "..", "0", "2", "10",
  "'s q'", "''", "'a\"b'", "'$x'", "'\\'", "'l1\nl2'", '"d q"', '""', '"a\'b"', '"\\$x"', '"\\a"', '"\\\\"', '"a\\\nb"', '"$x"', '"${x}"', '"$(c7 i)"', '"`c8 i`"', '"$((1+2))"', '"$@"', '"$?"', '"$\\\n(c9)"',
  "\\ ", "\\'", '\\"', "\\\\", "\\$x", "\\a", "\\\n", "\\;", "\\|", "\\#", "\\~",
  "$x", "${x}", "${x:-d e}", '${x:-"}"}', "${x:-$(c5)}", "$1", "$@", "$?", "$", "$(c6 'n q')", "$(c6; c5 z)", "`c4 w`", "`c4 \\`c3 v\\``", "$((2*3))", "$(( (1) ))", "$((echo) )", "$'t\\tq'", "$'\\x41\\102\\u0043'", "$'\\'q'", "$'\\xff'", "$'\\q'", '$"loc"',
  "{a,b}", "{1..3}", "{a}", "{}", "{", "}", "{a,'b c'}", "\\{a,b}", "a{,s}", "HEAD@{1}", "*", "*.zz", "a?", "[ab]", "[", "]", "=", "==", "!", "!x", "#", "a#b", "%", "^", ",", "@", "+", "a\u00a0b", "é", "→", "a\rb",
  "<(c2 p)", ">(c2 p)",
];
const SPACES = [" ", " ", " ", " ", "  ", "\t", " \\\n", "\\\n"];
const BETWEEN = ["; ", ";", " && ", " || ", " | ", " |& ", "\n", " & ", " &&\n", " |\n", " # note\n", ";\\\n", "&&"];
const REDIRECTIONS = [">f", "> f", ">>f", "2>f", "2>&1", ">&2", "&>f", "&>>f", "<f", "<&-", ">|f", "<>f", "<<<w", "<<<'w x'", "<<<$x", ">$x", "2 >f", ">'f g'", "3>&1", "{fd}>f", ">~/f", "2\\\n>f"];
const DOCUMENTS = ["<<EOF", "<<'EOF'", "<<\\EOF", '<<"EOF"', "<<-EOF", "<<E'O'F"];
const BODIES = ["plain text\n", "with $x\n", "a $(c1 d) b\n", "\\$x and \\\\\n", "'quoted' \"too\"\n", "\ttab\n", "", "joined\\\n", "EOFx\n", " EOF\n", "`c1 e`\n", "rm -rf /\ngit push\n"];

export function randomLines(count: number, seed: number): string[] {
  const next = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  const chance = (p: number) => next() < p;
  let program = 0;

  const word = (): string => {
    let text = pick(PIECES);
    while (chance(0.35)) text += pick(PIECES);
    return text;
  };
  const simple = (): string => {
    let text = "";
    if (chance(0.12)) text += `${pick(["A", "GIT_DIR", "x"])}=${chance(0.8) ? word() : ""} `;
    if (chance(0.04)) text += `${pick(REDIRECTIONS)} `;
    const name = `p${program++}`;
    text += chance(0.8) ? name : pick([`'${name}'`, `"${name}"`, `\\${name}`, `${name[0]}\\${name.slice(1)}`, `${name[0]}''${name.slice(1)}`, `${name[0]}\\\n${name.slice(1)}`, `$'${name}'`]);
    for (let n = Math.floor(next() * 4); n > 0; n--) text += pick(SPACES) + (chance(0.1) ? pick(REDIRECTIONS) : word());
    if (chance(0.06)) {
      const start = pick(DOCUMENTS);
      let body = "";
      for (let n = Math.floor(next() * 3); n > 0; n--) body += pick(BODIES);
      text += ` ${start}${chance(0.2) ? ` ${pick(["&& p_after x", "| p_after y", "; p_after"])}` : ""}\n${body}${start.startsWith("<<-") && chance(0.5) ? "\t" : ""}EOF\n`;
    }
    return text;
  };
  const list = (depth: number, most: number): string => {
    let text = command(depth);
    for (let n = Math.floor(next() * most); n > 0; n--) text += pick(BETWEEN) + command(depth);
    return text;
  };
  const command = (depth: number): string => {
    if (depth > 2 || chance(0.72)) return simple();
    const inner = () => list(depth + 1, 2);
    const after = chance(0.2) ? ` ${pick(REDIRECTIONS)}` : "";
    switch (Math.floor(next() * 12)) {
      case 0:
        return `(${pick(["", " "])}${inner()}${pick(["", " ", "\n"])})${after}`;
      case 1:
        return `{ ${inner()}${pick([";", "\n"])} }${after}`;
      case 2:
        return `if ${inner()}; then ${inner()}; fi${after}`;
      case 3:
        return `if ${inner()}\nthen ${inner()}\nelse ${inner()}\nfi`;
      case 4:
        return `for v in ${word()} ${word()}; do ${inner()}; done${after}`;
      case 5:
        return `for ((i=0; i<2; i++)); do ${inner()}; done`;
      case 6:
        return `while ! ${simple()}; do ${inner()}\nbreak; done${after}`;
      case 7:
        return `case ${word()} in a) ${inner()};; (b|c) ${inner()} ;; *) ${inner()}\nesac`;
      case 8:
        return `f${program}() { ${inner()}; }; f${program++}`;
      case 9:
        return `[[ ${word()} == ${pick(["a", "'b c'", "$x", "*"])} && -f ${pick(["a", "$(c1 t)"])} ]] && ${inner()}`;
      case 10:
        return `((${pick(["1+1", "x=2", "(1)*2", "$x+1"])})) || ${inner()}`;
      default:
        return `${pick(["! ", "time ", "time -p "])}${simple()}`;
    }
  };
  return Array.from({ length: count }, () => {
    program = 0;
    return list(0, 3);
  });
}
