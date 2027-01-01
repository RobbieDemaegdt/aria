/**
 * What bash itself makes of a command line, for bash-reader.test.ts. Every line runs in a bash of its own, in an empty folder, with
 * nothing on its PATH: a command that isn't one of bash's own ends in `command_not_found_handle`, which writes down its name and its
 * arguments. So nothing real can run, whatever the line says.
 */
import childProcess from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const BASH = ["/bin/bash", "/usr/bin/bash"].find((file) => process.platform !== "win32" && existsSync(file));

/** A line that doesn't end by itself is ended. */
const LIMIT = existsSync("/usr/bin/timeout") ? "/usr/bin/timeout -s KILL 2" : "";

/** What a line did: the commands it ran, with their arguments as they got them, the name first; and the files it made. */
export interface Ran {
  /** Bash could read all of it. */
  ok: boolean;
  commands: string[][];
  files: string[];
}

export const HOME = "/nowhere/home";

/** Several at once: starting a bash per line is most of the time it takes. */
export async function askBash(lines: readonly string[]): Promise<Ran[]> {
  const share = Math.ceil(lines.length / 4) || 1;
  const parts = [0, 1, 2, 3].map((n) => lines.slice(n * share, (n + 1) * share)).filter((part) => part.length > 0);
  return (await Promise.all(parts.map(askOne))).flat();
}

async function askOne(lines: readonly string[]): Promise<Ran[]> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aria-bash-"));
  try {
    const empty = path.join(dir, "bin");
    mkdirSync(empty);
    writeFileSync(path.join(dir, "lines"), lines.map((line) => `${line}\0`).join(""));
    // Loaded by each line's bash. Arguments are kept apart by characters no line has, and each command is written in one go: with a line
    // end in it, two that run at the same time would get mixed.
    writeFileSync(path.join(dir, "env"), `command_not_found_handle() { local IFS=$'\\x1f'; local all="$*"; printf '%s\\x1e' "\${all//$'\\n'/$'\\x1d'}" >>"$ARIA_LOG"; return 0; }
cat() { command_not_found_handle cat "$@"; [ $# = 0 ] || return 0; local text; while IFS= read -r text; do printf '%s\\n' "$text"; done; }\n`);
    writeFileSync(
      path.join(dir, "drive"),
      `n=0
while IFS= read -r -d '' line; do
  export ARIA_LOG="$1/log.$n"
  : >"$ARIA_LOG"
  cd "$1" && /bin/rm -rf work && /bin/mkdir work && cd work
  if ${BASH} --norc --noprofile -n -c "$line" >/dev/null 2>&1 </dev/null; then echo ok; else echo bad; fi
  BASH_ENV="$1/env" HOME=${HOME} PATH="$1/bin" ${LIMIT} ${BASH} -c "$line" >/dev/null 2>&1 </dev/null
  for file in * .[!.]*; do [ -e "$file" ] && printf '%s\\0' "$file"; done >"$1/files.$n"
  n=$((n+1))
done <"$1/lines"
`,
    );
    const work = path.join(dir, "work");
    mkdirSync(work);
    chmodSync(empty, 0o500);
    const said = await new Promise<string>((resolve, reject) => {
      const child = childProcess.spawn(BASH!, ["--norc", "--noprofile", path.join(dir, "drive"), dir], { cwd: work, env: { LC_ALL: "C.UTF-8" }, stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (data: Buffer) => (out += data.toString()));
      child.on("error", reject);
      child.on("close", () => resolve(out));
    });
    const ok = said.trim().split("\n");
    return lines.map((_, n) => ({
      ok: ok[n] === "ok",
      commands: readFileSync(path.join(dir, `log.${n}`), "utf8")
        .split("\x1e")
        .filter((entry) => entry !== "")
        .map((entry) => entry.replaceAll("\x1d", "\n").split("\x1f")),
      files: readFileSync(path.join(dir, `files.${n}`), "utf8").split("\0").filter(Boolean),
    }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
