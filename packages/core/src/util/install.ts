/** How the programs ARIA works with are installed here, by what this system has. The words are for the doctor and for errors. */
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

type Exists = (file: string) => boolean;

const MANAGERS = [
  { program: "/usr/bin/apt", command: "sudo apt install" },
  { program: "/usr/bin/dnf", command: "sudo dnf install" },
  { program: "/usr/bin/pacman", command: "sudo pacman -S" },
  { program: "/usr/bin/zypper", command: "sudo zypper install" },
  { program: "/sbin/apk", command: "sudo apk add" },
] as const;

/** The command that installs packages on this Linux. Undefined when ARIA doesn't know its package manager. `also`: by another name there. */
export function installCommand(packages: string, exists: Exists = existsSync, also: Partial<Record<(typeof MANAGERS)[number]["program"], string>> = {}): string | undefined {
  const manager = MANAGERS.find(({ program }) => exists(program));
  return manager && `${manager.command} ${also[manager.program] ?? packages}`;
}

/** How to install Copilot's CLI or GitHub's, in Markdown: "`sudo apt install gh`". */
export function howToInstall(program: "copilot" | "gh", platform: NodeJS.Platform = process.platform, exists: Exists = existsSync): string {
  if (platform === "win32") return program === "gh" ? "`winget install GitHub.cli`" : "`winget install GitHub.Copilot` or `npm i -g @github/copilot`";
  if (program === "copilot") return "`curl -fsSL https://gh.io/copilot-install | bash` or `npm i -g @github/copilot`";
  if (platform === "darwin") return "`brew install gh`";
  const command = installCommand(exists("/usr/bin/pacman") || exists("/sbin/apk") ? "github-cli" : "gh", exists);
  return command ? `\`${command}\`` : "see cli.github.com";
}

/** Where a program that isn't on PATH can be all the same on Linux: ARIA was started before it was installed, or from a menu that doesn't know your folders. */
export const usualFolders = (home: string = os.homedir()): string[] => [path.posix.join(home, ".local", "bin"), "/usr/local/bin", "/usr/bin", "/home/linuxbrew/.linuxbrew/bin", "/snap/bin"];
