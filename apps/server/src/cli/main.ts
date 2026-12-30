/**
 * The `aria` command (docs/linux-plan.md, "At the server's terminal"): what you do on a server where the app has its window. It asks the
 * running service over its control socket, so it needs `sudo`, as only ARIA's user and `root` can open that.
 */
import { X509Certificate } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isTimeZone } from "@aria/core";
import type { AppState, AriaApi, DoctorReport, Task } from "@aria/protocol";
import { VERSION } from "../build.ts";
import { control, type About, type Control } from "../control.ts";
import { places, serviceIdentity } from "../places.ts";
import { devices, listen, Usage } from "./devices.ts";
import { hand, ownerOf, run, type Hand, type Run, type User } from "./programs.ts";
import { signIn } from "./sign-in.ts";
import { Stopped, terminal, yes, type Terminal } from "./terminal.ts";
import { update } from "./update.ts";

export interface Waiter {
  /** A short while, between two looks. */
  moment(): Promise<void>;
  /** Hears Ctrl+C while nothing is asked. */
  stopped(): { now(): boolean; end(): void };
}

export interface Cli {
  /** `aria`, or `aria-preview`. */
  command: string;
  productName: string;
  api: AriaApi;
  about: Control["about"];
  certificate: Control["certificate"];
  io: Terminal;
  run: Run;
  hand: Hand;
  wait: Waiter;
  /** The user ARIA runs as, and the folder its files are in. */
  user(): User;
  /** A version was just installed, and may still be taken back (install/aria-update.sh). */
  underway(): boolean;
}

const HELP = (command: string, name: string) => `${name} on this server. Most of it needs sudo.

  ${command} status                 Whether it runs, its tasks, and where your devices reach it
  ${command} doctor                 What's missing or wrong, and how to put it right
  ${command} sign-in                Signs in to GitHub and Copilot, with a code you enter in any browser

  ${command} devices                Your devices
  ${command} devices on | off       Lets them reach ARIA, or not
  ${command} devices add            Adds one: a code to scan, and four digits to compare
  ${command} devices remove <device>
  ${command} devices access <device> full | look
  ${command} devices pin            The PIN for sensitive changes from a device
  ${command} devices unlock <device>  After too many wrong PINs
  ${command} listen [network…]      On which of this server's networks ARIA answers
  ${command} certificate [file]     ARIA's certificate, for a device that can't download it

  ${command} timezone [zone]        The time zone your routines and timesheet are in
  ${command} logs [-f]              What the service said
  ${command} restart
  ${command} update                 Installs a newer version, and goes back when that doesn't run
  ${command} uninstall [--data]     Takes ARIA away. Your data stays, unless you say --data
  ${command} version`;

export async function perform(cli: Cli, [what, ...rest]: readonly string[]): Promise<void> {
  const { io, command, api, hand: open } = cli;
  switch (what) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      return io.say(HELP(command, cli.productName));
    case "version":
    case "--version":
      return io.say(`${cli.productName} ${VERSION}`);
    case "status":
      return status(cli, await cli.about());
    case "doctor": {
      doctor(io, await api.runDoctor());
      const state = await api.getState();
      if (state.github.status === "signed_out" || signedOut(state)) io.say(`\nTo sign in, on this server: sudo ${command} sign-in`);
      return;
    }
    case "sign-in":
      return signIn(cli);
    case "devices":
      return devices(cli, rest);
    case "listen":
      return listen(cli, rest);
    case "certificate":
      return certificate(io, await cli.certificate(), rest[0]);
    case "timezone":
      return timezone(cli, rest[0]);
    case "logs":
      await open("journalctl", ["--unit", command, "--unit", `${command}-update`, "--lines", "100", "--no-hostname", ...(rest.includes("-f") ? ["--follow"] : [])]);
      return;
    case "restart": {
      const working = await tasksNow(api);
      if (working > 0 && io.interactive && !(await yes(io, `${working} task${working === 1 ? " is" : "s are"} at work and would be interrupted. Restart?`, "no"))) return;
      if ((await open("systemctl", ["restart", command])) !== 0) throw new Error(`It didn't come up. What it said: sudo ${command} logs`);
      return io.say("Restarted.");
    }
    case "update":
      return update(cli, await tasksNow(api));
    case "uninstall": {
      const data = rest.includes("--data");
      if (io.interactive && !(await yes(io, data ? "Take ARIA away with all its data, your projects on this server included?" : "Take ARIA away? Its data and your projects stay.", "no"))) return;
      await open("/bin/bash", [`/opt/${command}/current/install.sh`, "--uninstall", ...(data ? ["--data"] : [])], { cwd: "/" });
      return;
    }
    default:
      throw new Usage(`${command} help`);
  }
}

const AT_WORK = new Set<Task["state"]>(["queued", "starting", "running"]);
const WAITS = new Set<Task["state"]>(["waiting_input", "waiting_permission", "waiting_plan", "waiting_budget", "interrupted"]);
/** None when it can't be asked: then it isn't running. */
const tasksNow = (api: AriaApi): Promise<number> =>
  api.getState().then(
    (state) => state.tasks.filter((task) => AT_WORK.has(task.state)).length,
    () => 0,
  );

/** Copilot's runtime has nobody signed in. */
export const signedOut = ({ status }: Pick<AppState, "status">): boolean => status.state === "error" && /authenticat|sign(?:ed)?[ -]in|log(?:ged)?[ -]?in|unauthorized|\b401\b/i.test(status.detail ?? "");

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

function tasksLine(state: AppState): string {
  const working = state.tasks.filter((task) => AT_WORK.has(task.state)).length;
  const waiting = state.tasks.filter((task) => WAITS.has(task.state)).length;
  if (working + waiting === 0) return "none at work";
  return [...(working ? [`${working} at work`] : []), ...(waiting ? [`${waiting} waiting for you`] : [])].join(", ");
}

async function status({ io, api, command, productName }: Cli, about: About): Promise<void> {
  const line = (title: string, text: string) => io.say(`${title.padEnd(Math.max(10, productName.length) + 2)}${text}`);
  line(productName, `${about.version}, runs since ${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(about.startedAt)}`);
  if (about.keyProblem) line("Keys", `ARIA has no key, so it keeps none of yours and lets no device in. ${about.keyProblem} Run install.sh again.`);
  if (!about.ready) return io.say("It's still starting.");
  const [state, lan] = await Promise.all([api.getState(), api.getLanState()]);
  const { github } = state;
  const signIn = `not signed in (sudo ${command} sign-in)`;
  line("GitHub", github.status === "ok" ? `signed in${github.login ? ` as ${github.login}` : ""}` : github.status === "signed_out" ? signIn : (github.message ?? github.status));
  line("Copilot", signedOut(state) ? signIn : state.status.state === "error" ? (state.status.detail ?? "doesn't work") : state.status.state === "starting" ? "starting" : `ready${state.status.model ? ` (${state.status.model})` : ""}`);
  line("Tasks", tasksLine(state));
  if (state.availableUpdate) line("Update", `${state.availableUpdate.version} is there (sudo ${command} update)`);
  const { sandbox } = state.policy;
  line("Sandbox", sandbox.supported ? "works" : `doesn't work, so no task starts: ${sandbox.reason ?? "see the doctor"}`);
  line("Devices", !lan.enabled ? `off (sudo ${command} devices on)` : (lan.problem ?? `${lan.addresses.join(", ")} – ${count(lan.devices.length, "device")}, ${lan.devices.filter((device) => device.connected).length} open now`));
  if (state.pc?.timeZone) line("Time zone", `${state.pc.timeZone.name}${state.pc.timeZone.chosen ? "" : " (this server's own)"}`);
  if (state.status.state === "error" || !["ok", "off"].includes(github.status) || !sandbox.supported) {
    io.say();
    io.say(`More, and what to do: sudo ${command} doctor`);
  }
}

const MARKS = { ok: "✓", info: "·", warning: "!", error: "✗" } as const;

function doctor(io: Terminal, report: DoctorReport): void {
  for (const check of report.checks) {
    io.say(`${MARKS[check.status as keyof typeof MARKS] ?? "·"} ${check.title}: ${check.summary}`);
    if (check.remediation && check.status !== "ok") io.say(`    ${check.remediation}`);
  }
}

function certificate(io: Terminal, said: string, to: string | undefined): void {
  // This can run as root, for whom the service is somebody else: nothing but a certificate goes in a file.
  const text = new X509Certificate(said).toString();
  if (!to) return io.say(text.trimEnd());
  // Not over something that's there: this can run as root.
  writeFileSync(path.resolve(to), text, { flag: "wx", mode: 0o644 });
  io.say(`ARIA's certificate is in ${path.resolve(to)}. It's no secret.`);
}

async function timezone({ io, api, command }: Cli, zone: string | undefined): Promise<void> {
  if (zone === undefined) {
    const now = (await api.getState()).pc?.timeZone;
    io.say(now ? `${now.name}${now.chosen ? "" : " (this server's own)"}` : "ARIA doesn't say.");
    io.say(`Another one: sudo ${command} timezone Europe/Brussels. The server's own again: sudo ${command} timezone server`);
    return;
  }
  if (zone !== "server" && !isTimeZone(zone)) throw new Error(`"${zone}" isn't a time zone. One looks like Europe/Brussels.`);
  await api.setTimeZone({ timeZone: zone === "server" ? null : zone });
  io.say(`ARIA lives in ${(await api.getState()).pc?.timeZone?.name ?? zone} now.`);
}

/** What went wrong with the socket, as something to do. */
export function explain(error: unknown, command: string): string {
  const { code, syscall } = error as NodeJS.ErrnoException;
  // Only what the socket says is about the service.
  if (syscall !== "connect") return error instanceof Error ? error.message : String(error);
  if (code === "EACCES" || code === "EPERM") return `That needs sudo: sudo ${command} …`;
  if (code === "ENOENT" || code === "ECONNREFUSED") return `ARIA isn't running. Start it: sudo systemctl start ${command}. What it said last: sudo ${command} logs`;
  return error instanceof Error ? error.message : String(error);
}

const waiter: Waiter = {
  moment: () => new Promise((resolve) => setTimeout(resolve, 400)),
  stopped() {
    let stopped = false;
    const heard = () => void (stopped = true);
    process.on("SIGINT", heard);
    return { now: () => stopped, end: () => void process.off("SIGINT", heard) };
  },
};

export async function main(args: readonly string[]): Promise<number> {
  const { name: command, productName } = serviceIdentity(VERSION);
  // Not from this terminal's environment: `sudo` can pass that on.
  const installed = { STATE_DIRECTORY: `/var/lib/${command}`, RUNTIME_DIRECTORY: `/run/${command}` };
  const development = process.env.ARIA_SERVICE_STATE;
  const at = places(development ? { STATE_DIRECTORY: development, RUNTIME_DIRECTORY: development } : installed, command);
  const io = terminal();
  // `aria status | head` has read enough.
  process.stdout.on("error", (error: NodeJS.ErrnoException) => process.exit(error.code === "EPIPE" ? 0 : 1));
  const { api, about, certificate } = control(at.socket);
  const user = () => {
    // Not a folder in it: that could be a link by now, to somebody else's.
    const found = ownerOf(at.state);
    if (!found) throw new Error("ARIA isn't installed as a service here.");
    return found;
  };
  try {
    await perform({ command, productName, api, about, certificate, io, run, hand, wait: waiter, user, underway: () => existsSync(`/opt/${command}/underway`) }, args);
    return 0;
  } catch (error) {
    if (error instanceof Stopped) {
      io.say();
      return 130;
    }
    if (error instanceof Usage) {
      io.say(`Like this: ${error.message}`);
      return 2;
    }
    io.say(explain(error, command));
    return 1;
  }
}
