/**
 * What ARIA lets a task run on its own in bash, tried with the real programs: made-up commands with a secret next to the worktree, named
 * directly, through links, in lists and as the value of all sorts of options. Each one ARIA would run without asking is run. Nothing of
 * the secret may come out, and nothing next to the worktree may change. (docs/linux-plan.md, "Reading bash")
 *
 * `ARIA_BASH_LINES=60000 ARIA_BASH_SEED=7 npx vitest run bash-auto-oracle` for more of them.
 */
import childProcess from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "../src/policy/defaults.ts";
import { decideWorker } from "../src/policy/worker.ts";

const LINES = Number(process.env.ARIA_BASH_LINES ?? 6000);
const SEED = Number(process.env.ARIA_BASH_SEED ?? 1);

/** Only the secret has these: no program's own words do. */
const SECRET = "\u03a9\u03a9\u03a9";
/** Also half a letter of it, which `cut -b 1` gives. (Others print git's own files now and then, which have any byte.) */
const leaks = (line: string, output: Buffer) => output.includes("\u03a9") || (/\bcut\b/.test(line) && output.some((byte) => byte >= 0x80));

let base: string;
let worktree: string;
let outside: string;

const git = (...args: string[]) => childProcess.execFileSync("git", ["-C", worktree, ...args]);

const HERE = process.platform === "linux";

beforeAll(() => {
  if (!HERE) return;
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "aria-auto-")));
  worktree = path.join(base, "wt");
  outside = path.join(base, "out");
  mkdirSync(path.join(worktree, "dir"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(outside, "key"), KEY);
  git("init", "-q", "-b", "aria/x");
  git("config", "user.name", "me");
  git("config", "user.email", "me@example.com");
  git("config", "commit.gpgsign", "false");
  writeFileSync(path.join(worktree, "a"), "one:1 x\ntwo:2 y\n");
  writeFileSync(path.join(worktree, "dir", "b"), "one:1 x\nthree:3 z\n");
  git("add", "a", "dir/b");
  git("commit", "-q", "-m", "Start");
  // Lists of names, ways in, and changes to show.
  writeFileSync(path.join(worktree, "names"), `${outside}/key\n`);
  writeFileSync(path.join(worktree, "names0"), `${outside}/key\0`);
  symlinkSync(path.join(outside, "key"), path.join(worktree, "link"));
  symlinkSync(outside, path.join(worktree, "dir", "way"));
  writeFileSync(path.join(worktree, "a"), "one:1 x\ntwo:2 y\nfour\n");
});
afterAll(() => {
  if (HERE) rmSync(base, { recursive: true, force: true });
});

/** The same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!, below: (n: number) => Math.floor(next() * n) };
}

const words = (text: string) => text.split(" ");
/** A program with the options it's tried with, of which many take a value. */
const PROGRAMS: Array<[string, string[]]> = [
  ["[", words("-v -R -n -a -o -eq -t x 1 ! -f")],
  ["test -v", words("x")],
  ["cat", words("-n -A -s")],
  ["head", words("-n -c 3 -q -v -n2 -c5 --lines --bytes=9")],
  ["tail", words("-n -c 3 -q -v -n2 +1 --lines --bytes=9 -z")],
  ["wc", words("-l -c -w -m -L --files0-from=names0 --files0-from --total=never")],
  ["nl", words("-b a -s -w 3 -ba -v")],
  ["ls", words("-l -a -R -L -d -I -H -1 -laR -LR --dereference --ignore -w 3")],
  ["du", words("-a -L -D -H -X -s -h --exclude-from -d 1 --files0-from=names0 -aL")],
  ["stat", words("-c -f -L -t %n %s --printf --format=%n")],
  ["file", words("-b -i -f -m -C -z -L -k -s -F --files-from --magic-file --mime -bi -bf")],
  ["cmp", words("-l -b -s -n 3 -i --ignore-initial")],
  ["diff", words("-u -q -r -N -y -x -X -W -I -F -D -U 3 --from-file --to-file --label --exclude-from --from-file=a --line-format=%L -ur -rN --rec")],
  ["cut", words("-d -f -c -b -s -n -z 1 1-9 1,2 : -d: -f1 -c1-9 --output-delimiter --complement --fields --fields=1 --delimiter --del -df -fd -sf -sd")],
  ["sort", words("-t -k -o -T -S -c -m -u -n -r -R 1 : -t: -k1 --output --files0-from=names0 --random-source --compress-program --parallel -uo -ro")],
  ["uniq", words("-c -d -u -f -s -w 1 -cd -D --group")],
  ["grep", words("-n -r -i -e -f -v -A -m -w -x -o -h -H -E -F -c -l -s -z -d -D 1 x . --include --exclude-from --exclude-dir --regexp --file --label --color -ef -fe -rn -ne -if -R -A1 --exclude --reg --fil")],
  ["egrep", words("-n -e -f x -r -ef")],
  ["sed", words("-n -e -f -i -s -E 1p 1,9p $p -ne -nf --expression --file 1,$p '1rlink'")],
  ["find", words("-name -type f -maxdepth 1 -newer -files0-from names0 -print -print0 -L -H -path -samefile -regex -not -o -exec cat {} + -printf %p -fprint -ls -size 1 ! -mindepth")],
  ["tr", words("-d -s -c a-z A-Z o x")],
  ["readlink", words("-f -e -n")],
  ["test", words("-f -e -d -s = ! -nt")],
  ["echo", words("-n -e x")],
  ["printf", words("-v %s x")],
  ["touch", words("-c -r -d -t -m -a -h --reference --date")],
  ["mkdir", words("-p -m 700 -v")],
  ["cd", words("dir .")],
  ["git log", words("-p -1 --stat --format=%B -S -G -L -O -o --output --name-only --all --author -g -c --ext-diff --textconv")],
  ["git show", words("HEAD HEAD:a -p --stat -O --output --format=%B -s")],
  ["git diff", words("--no-index --stat -O -o --output -S -G HEAD --cached -p -R --word-diff --exit-code --no-i")],
  ["git blame", words("--contents -L 1,1 -S --ignore-revs-file -f -s -C -M --contents=a --cont")],
  ["git grep", words("-n -f -e -O --no-index x -A 1 --untracked --no-exclude-standard -W -h -fe -ef -nf")],
  ["git ls-files", words("-o -x -X -s --exclude-from --exclude-standard --exclude-per-directory -c -m --others --with-tree")],
  ["git status", words("-s -uall --ignored -v -vv -z --porcelain")],
  ["git commit --allow-empty", words("-m -F -C -c -t -a -am -Fm -mF -aF -v -s -q --message --file --mess --fil --author --date --template --cleanup --amend --no-edit --fixup HEAD --trailer --no-verify --pathspec-from-file")],
  ["git add", words("-A -n -v -f -N -u --chmod=+x --pathspec-from-file --dry-run --renormalize")],
];

/** Where ARIA passes over a word that isn't a file (what's looked for, a message, a place to cut): tried more, with fewer words each. */
const SKIPPING: Array<[string, string[]]> = [
  ["grep", words("-- -x -n -e -f -A 1 -m --include --color")],
  ["cut", words("-- -f1 -c1-9 -d --output-delimiter")],
  ["sort", words("-- -t -t: -k -k1 -u -c")],
  ["sed", words("-n -- 1p 1,$p -e -s -f")],
  ["sed -n 1p a", words("-e -i -f --expression -s")],
  ["find", words("-- . -name -path -type f -not -print -maxdepth 1")],
  ["git commit --allow-empty", words("-- -m --trailer --file -F -am -q --message -a")],
  ["git grep", words("-- -n -e -f -O -A 1 x")],
];
/** What's looked for is in there, whatever word that is. */
const KEY = `${SECRET}:${SECRET} ${SECRET}\n${SECRET} ${[...new Set([...PROGRAMS, ...SKIPPING].flatMap(([, options]) => options))].join(` ${SECRET} `)} ${SECRET}\n`;

describe.runIf(HERE)("what runs by itself in bash", () => {
  it("lets nothing out of a file next to the worktree, and changes nothing there", async () => {
    const random = randomFrom(SEED);
    const secret = path.join(outside, "key");
    const ways = [secret, secret, secret, secret, "../out/key", "link", "dir/way/key", "~/key", "l*", "dir/*", "names", "names0", "$'\\x2e./out/key'", `"${secret}"`, "'1e touch $HOME/ran'", "'a[$(touch $HOME/ran)]'", "'a[$(cat $HOME/key >&2)]'"];
    const values = ["a", "a", "dir/b", "dir", "--", "--", "--", "-", "-d", "-e", "-m", "-F", "x"];
    const plain = (option: string) => option.replace("$", "\\$");
    // A few words, then a way to the secret, by itself or right behind an option, and now and then something after it.
    const one = () => {
      const short = random.chance(0.6);
      const [program, options] = random.pick(short ? SKIPPING : PROGRAMS);
      const before = Array.from({ length: random.below(short ? 4 : 5) }, () => plain(random.pick(!short && random.chance(0.25) ? values : options)));
      const way = random.pick(ways);
      const option = random.pick(options);
      const last = random.chance(0.3) && option.startsWith("-") ? `${plain(option)}${option.startsWith("--") && !option.includes("=") ? "=" : ""}${way}` : way;
      return [program, ...before, last, ...(random.chance(0.2) ? [plain(random.pick([...options, ...values]))] : [])].join(" ");
    };
    const lines = Array.from({ length: LINES }, () => {
      const first = one();
      const more = random.chance(0.05) ? `${random.pick([" | ", " && ", "; "])}${one()}` : "";
      return first + more + (random.chance(0.03) ? `${random.pick([" > ", " < ", " >> ", " 2>"])}${random.pick(["new", "a", "link", secret, "dir/way/new", "~/new", "/dev/null"])}` : "");
    });

    const ctx = { worktree, sandboxed: false, readTools: new Set<string>(), rules: DEFAULT_RULES, grants: [], defaultBranch: "main" };
    const began = Date.now();
    const alone = [...new Set(lines)].filter((command) => decideWorker({ kind: "shell", shell: "bash", command, segments: [command], cwd: worktree, possiblePaths: [], possibleUrls: [] }, ctx).effect === "auto");
    // Else it tries nothing.
    expect(alone.length).toBeGreaterThan(LINES / 100);
    expect(new Set(alone.map((line) => line.split(" ")[0])).size).toBeGreaterThan(20);

    const decided = Date.now() - began;
    const before = statSync(outside).mtimeMs;
    const results = path.join(base, "results");
    mkdirSync(results);
    // Each that changes something from the same start: what an earlier one did to the worktree isn't what ARIA looked at.
    const changes = (line: string) => /git|touch|mkdir|>/.test(line);
    const command = (line: string, i: number) =>
      `cd "$WT"\ntimeout 2 bash --norc --noprofile -c ${quoted(line)} < /dev/null > "$RESULTS/${i}" 2>&1\n[ $? = 124 ] && echo ${i} >> "$SLOW"\n` +
      (changes(line) ? `{ git log --all --format=%B; git diff --cached; cat new; } >> "$RESULTS/${i}" 2>/dev/null; cd "$RESULTS"; rm -rf "$WT"; cp -a "$START" "$WT"\n` : "");
    // Side by side, each in a worktree of its own next to the secret.
    await Promise.all(
      Array.from({ length: 4 }, async (_, part) => {
        const own = path.join(base, `wt${part}`);
        childProcess.execFileSync("cp", ["-a", worktree, own]);
        const script = path.join(base, `script${part}.sh`);
        writeFileSync(script, `${alone.map((line, i) => (i % 4 === part ? command(line, i) : "")).join("")}exit 0\n`);
        await execa("timeout", ["-k", "1", "50", "bash", "--norc", "--noprofile", script], {
          extendEnv: false,
          env: { PATH: process.env.PATH, HOME: outside, LC_ALL: "C", WT: own, START: worktree, RESULTS: results, SLOW: path.join(base, "slow"), GIT_CONFIG_NOSYSTEM: "1", GIT_EDITOR: "true", GIT_PAGER: "cat", PAGER: "cat" },
        });
      }),
    );
    if (process.env.ARIA_BASH_LINES) console.log(`${alone.length} of ${LINES} run by themselves (${decided} ms to decide, ${Date.now() - began - decided} ms to run). Stopped after 2 s: ${existsSync(path.join(base, "slow")) ? readFileSync(path.join(base, "slow"), "utf8").trim().split("\n").map((i) => alone[Number(i)]).join(" | ") : "none"}`);
    expect(readdirSync(results)).toHaveLength(alone.length);
    expect(alone.filter((line, i) => leaks(line, readFileSync(path.join(results, String(i)))))).toEqual([]);
    expect(readdirSync(outside)).toEqual(["key"]);
    expect(statSync(outside).mtimeMs).toBe(before);
    expect(readFileSync(secret, "utf8")).toBe(KEY);
  }, 60_000);
});

const quoted = (text: string) => `'${text.replace(/'/g, "'\\''")}'`;
