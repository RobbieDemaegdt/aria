/** The server's own programs, as the `aria` command starts them. */
import { execFile, spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

/** What a program said. Undefined when it isn't there. */
export type Run = (program: string, args: readonly string[]) => Promise<{ code: number; stdout: string } | undefined>;
/** Runs one in your terminal, and gives what it ended with. */
export type Hand = (program: string, args: readonly string[], options?: { env?: NodeJS.ProcessEnv; cwd?: string }) => Promise<number>;

export const run: Run = (program, args) =>
  new Promise((resolve) => {
    execFile(program, args, { timeout: 10_000, encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }, (error, stdout) => {
      if (!error) resolve({ code: 0, stdout });
      else resolve(typeof error.code === "number" ? { code: error.code, stdout } : undefined);
    });
  });

export const hand: Hand = (program, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: "inherit", ...options });
    // Ctrl+C is for the program in front.
    const ignore = () => undefined;
    process.on("SIGINT", ignore);
    const end = () => process.off("SIGINT", ignore);
    child.on("error", (error) => {
      end();
      reject(error);
    });
    child.on("exit", (code) => {
      end();
      resolve(code ?? 1);
    });
  });

export interface User {
  name: string;
  uid: number;
  home: string;
}

/** Whose a folder of the service's is: the user ARIA runs as. */
export function ownerOf(dir: string, read: (file: string) => string = (file) => readFileSync(file, "utf8")): User | undefined {
  const uid = statSync(dir, { throwIfNoEntry: false })?.uid;
  if (uid === undefined) return undefined;
  const fields = read("/etc/passwd")
    .split("\n")
    .map((line) => line.split(":"))
    .find((parts) => parts[2] === String(uid));
  return fields?.[0] && fields[5] ? { name: fields[0], uid, home: fields[5] } : undefined;
}
