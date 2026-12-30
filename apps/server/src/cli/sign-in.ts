/**
 * `aria sign-in`: GitHub CLI's own sign-in, as the user ARIA runs as, with a code you enter in a browser anywhere. Then Copilot's, if GitHub
 * CLI's isn't enough for it. ARIA sees neither: both programs keep their own.
 */
import path from "node:path";
import { signedOut, type Cli } from "./main.ts";
import type { User } from "./programs.ts";

/** Not on every PATH: it's `root`'s. */
const RUNUSER = "/usr/sbin/runuser";

/** What these programs get: ARIA's user, and nothing of the terminal's that could be a token or another home. */
export function asUser(user: User, env: NodeJS.ProcessEnv = process.env): { env: NodeJS.ProcessEnv; cwd: string } {
  const kept = ["TERM", "COLORTERM", "LANG", "LC_ALL", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"];
  return {
    cwd: user.home,
    env: {
      ...Object.fromEntries(kept.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]]))),
      HOME: user.home,
      USER: user.name,
      LOGNAME: user.name,
      PATH: `${path.posix.join(user.home, ".local/bin")}:/usr/local/bin:/usr/bin:/bin`,
      // No browser here: the address is said, and you open it where you are.
      GH_BROWSER: "/bin/echo",
      BROWSER: "/bin/echo",
    },
  };
}

export async function signIn(cli: Cli, uid: number | undefined = process.getuid?.()): Promise<void> {
  const { io, api, command, wait } = cli;
  const user = cli.user();
  if (uid !== 0 && uid !== user.uid) throw new Error(`That needs sudo: sudo ${command} sign-in`);
  /** Runs a program as ARIA's user. In a terminal of its own, so it can't type in this one, which may be `root`'s. */
  const as = (program: string, ...args: string[]) => {
    const options = asUser(user);
    return uid === user.uid ? cli.hand(program, args, options) : cli.hand(RUNUSER, ["--pty", "--user", user.name, "--", program, ...args], options);
  };

  const before = await api.getState();
  if (before.github.status === "ok") io.say(`GitHub: signed in${before.github.login ? ` as ${before.github.login}` : ""} already.`);
  else {
    if (!(await cli.run("gh", ["--version"]))) throw new Error(`GitHub CLI isn't installed. \`sudo ${command} doctor\` says how.`);
    io.say("GitHub gives you a code. Open the address it says in a browser, on any device, and enter the code there.");
    io.say();
    if ((await as("gh", "auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--skip-ssh-key")) !== 0) throw new Error("You aren't signed in to GitHub.");
  }

  io.say();
  io.say("Now Copilot…");
  let copilot = await copilotNow(cli);
  if (copilot === "signed_out") {
    const program = path.posix.join(user.home, ".local/bin/copilot");
    const own = (await cli.run("test", ["-x", program])) ?? { code: 1 };
    if (own.code !== 0) {
      io.say("Copilot wants a sign-in of its own, and for that its own program. Install it for ARIA's user, and then do this again:");
      io.say(`  sudo runuser --user ${user.name} -- env HOME=${user.home} bash -c 'curl -fsSL https://gh.io/copilot-install | bash'`);
      return;
    }
    io.say("Copilot wants a sign-in of its own.");
    io.say();
    if ((await as(program, "login")) !== 0) throw new Error("You aren't signed in to Copilot.");
    copilot = await copilotNow(cli);
  }
  if (copilot === "ready") io.say("Copilot: ready.");
  else throw new Error(copilot === "signed_out" ? `Copilot still isn't signed in. More: sudo ${command} doctor` : copilot);
  await wait.moment();
}

/** ARIA connects again, and says how it went: ready, signed out, or what's wrong. */
async function copilotNow({ api, wait }: Cli): Promise<"ready" | "signed_out" | (string & {})> {
  await api.reconnect();
  for (let looks = 0; looks < 150; looks++) {
    const { status } = await api.getState();
    if (status.state === "ready" || status.state === "busy") return "ready";
    if (status.state === "error") return signedOut({ status }) ? "signed_out" : (status.detail ?? "Copilot doesn't work.");
    await wait.moment();
  }
  return "Copilot didn't answer within a minute.";
}
