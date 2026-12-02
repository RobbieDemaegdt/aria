/**
 * A stand-in for ssh in e2e/ui-sandbox-access.spec.ts (GIT_SSH_COMMAND, with GIT_SSH_VARIANT=simple): git asks
 * `git@github.com` for `git-upload-pack '<owner>/<repo>.git'`, and this serves that repository from a local folder
 * (ARIA_E2E_GITHUB_ROOT) instead, so ARIA's fetch from a github.com remote runs without the network. Fetches only:
 * no push, no other host, nothing outside that folder.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";

const [host, command] = process.argv.slice(2);
const root = process.env.ARIA_E2E_GITHUB_ROOT;
const wanted = /^git[- ]upload-pack '([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.git)'$/.exec(command ?? "");
if (!root || host !== "git@github.com" || !wanted || wanted[1].split("/").some((part) => part === "." || part === "..")) {
  process.stderr.write(`fake ssh: not serving ${host ?? "(no host)"} ${command ?? ""}\n`);
  process.exit(128);
}
const child = spawn("git", ["upload-pack", path.join(root, wanted[1])], { stdio: "inherit", windowsHide: true });
child.on("exit", (code) => process.exit(code ?? 1));
