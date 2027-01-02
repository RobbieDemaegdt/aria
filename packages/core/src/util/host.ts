/** What differs between the systems ARIA runs on, asked in one place. */

/** The shell a task's commands run in here: the one Copilot's runtime starts on this system. */
export type HostShell = "powershell" | "bash";
export const hostShell = (platform: NodeJS.Platform = process.platform): HostShell => (platform === "win32" ? "powershell" : "bash");
