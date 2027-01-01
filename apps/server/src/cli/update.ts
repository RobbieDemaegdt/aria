/** `aria update`: the same as Update now on a device's page, and it says how it ended. */
import type { UpdateStatus } from "@aria/protocol";
import type { Cli } from "./main.ts";
import { yes } from "./terminal.ts";

/** Checking, stopping, installing and starting take a minute or so; the download is on top of that, and moves. */
const PATIENCE_MS = 10 * 60_000;

export async function update(cli: Cli, working: number): Promise<void> {
  const { io, api, about, wait, productName, underway } = cli;
  const { version } = await about();
  const found = await api.checkForUpdates();
  if (found.status === "failed") throw new Error(found.reason);
  if (found.status === "latest") return io.say(`${productName} ${version} is the newest.`);
  const next = found.update.version;
  if (!(await api.getState()).canInstallUpdates) throw new Error(`${productName} ${next} is there, and this ARIA can't install it itself. Download it, and run its install.sh.`);
  const tasks = working > 0 ? ` ${working} task${working === 1 ? " is" : "s are"} at work and would be interrupted.` : "";
  if (io.interactive && !(await yes(io, `${productName} ${next} is there, and this is ${version}.${tasks} Update?`, tasks ? "no" : "yes"))) return;

  await api.installUpdate();
  let said = "";
  const say = (text: string) => {
    if (text !== said) io.say(text);
    said = text;
  };
  let status: UpdateStatus | undefined;
  for (let last = Date.now(); Date.now() - last < PATIENCE_MS; ) {
    // While it's replaced, nobody answers.
    const now = await about().catch(() => undefined);
    if (now?.version === next && now.ready && !underway()) return io.say(`${productName} ${next} runs.`);
    const before = status;
    status = now?.ready ? await api.getState().then((state) => state.updateStatus, () => undefined) : undefined;
    if (status?.phase === "failed" && status.version === next) throw new Error(`Not updated to ${next}. ${status.reason}`);
    if (status?.phase === "downloading") {
      const { received, total } = status;
      if (!(before?.phase === "downloading" && before.received === received)) last = Date.now();
      // Ten lines at most: this can go to a file.
      say(`Downloading it: ${Math.floor((received / Math.max(total, 1)) * 10) * 10}%`);
    } else if (status?.phase === "installing" || !now) say("Installing it. ARIA stops, and starts again.");
    await wait.moment();
  }
  throw new Error(`It takes longer than it should. What happens: sudo ${cli.command} logs`);
}
