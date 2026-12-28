/**
 * Runs a script in Windows PowerShell, for Check and Allow in Windows Firewall (Customize › General › Devices, D109). The
 * script goes in encoded, so nothing in it is read by a command line on the way.
 */
import { execFile } from "node:child_process";

const encoded = (script: string): string => Buffer.from(script, "utf16le").toString("base64");
const ARGS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];

/** As administrator: Windows asks you first, and a No there makes `Start-Process` fail. */
export function elevated(script: string): string {
  const args = [...ARGS, "-EncodedCommand", encoded(script)].map((arg) => `'${arg}'`).join(",");
  return `$ErrorActionPreference = 'Stop'; $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList ${args}; exit $p.ExitCode`;
}

export function runPowerShell(script: string, timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    // PowerShell writes progress and its errors as XML when it's given an encoded command: only what it answers counts.
    execFile("powershell.exe", [...ARGS, "-EncodedCommand", encoded(`$ProgressPreference = 'SilentlyContinue'; ${script}`)], { windowsHide: true, timeout: timeoutMs, encoding: "utf8" }, (error, stdout) => {
      if (error) reject(new Error(`PowerShell stopped with ${error.code ?? error.signal ?? "an error"}`));
      else resolve(stdout);
    });
  });
}

/** You have two minutes to answer Windows' question. */
export async function runElevated(script: string): Promise<void> {
  try {
    await runPowerShell(elevated(script), 120_000);
  } catch {
    throw new Error("Windows didn't change its firewall: the question about administrator rights was refused, or it failed.");
  }
}
