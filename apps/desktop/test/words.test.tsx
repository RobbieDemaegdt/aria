import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { systemWords } from "@aria/protocol";
import { describe, expect, it } from "vitest";
import { searchSettings, sectionsIn, pageInfo } from "../src/renderer/src/settingsIndex";
import { tourStops } from "../src/renderer/src/components/Onboarding";

const src = path.resolve(import.meta.dirname, "..", "src");
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));

describe("ARIA's words for the system it runs on", () => {
  it("are on Windows, to the letter, what they were before there was a choice", () => {
    expect(systemWords({ platform: "win32" })).toEqual({
      signInTo: "sign in to Windows",
      startAtLoginHint: "Launches ARIA automatically on Windows sign-in. Also available in the system tray menu.",
      startHiddenHint: "Starts quietly in the tray when Windows boots without popping up the main window until you open it or press",
      completionOf: "Visual Studio IntelliSense",
      keychain: "OS keychain",
      theKeychain: "the OS keychain",
      systemVoice: "System voice (Windows speechSynthesis · free)",
      usingSystemVoice: "Using Windows system voice.",
      whisperPrograms: ["whisper-cli.exe", "main.exe"],
      whisperExample: String.raw`C:\tools\whisper\whisper-cli.exe`,
      whisperModelExample: String.raw`C:\tools\whisper\models\ggml-base.en.bin`,
      toasts:
        "Windows may only show toasts for an installed app (one with a Start Menu shortcut). While ARIA runs from its source folder they may not appear; the chat and the tray dot still show everything.",
      projectRootExample: String.raw`C:\Users\...\Documents\GitHub`,
      reposExample: String.raw`C:\Users\...\Repos`,
      readablePathExample: String.raw`C:\Users\...\Downloads`,
      readablePathInWords: String.raw`C:\Users\sam\Downloads`,
      attachmentExample: String.raw`src/index.ts or C:\data\schema.sql`,
      tooBroad: String.raw`Drive roots (e.g. C:\) and entire user profile folders are blocked.`,
      worktrees: String.raw`under C:\wt`,
      hotkeyFrom: "from any application on Windows",
      allowFirewall: "Allow in Windows Firewall",
      allowFirewallHint: "Windows asks for an administrator",
    });
    // An older engine says nothing about the PC.
    expect(systemWords(undefined)).toEqual(systemWords({ platform: "win32" }));
  });

  it("never speak of Windows on Linux", () => {
    const words = JSON.stringify(systemWords({ platform: "linux" }));
    expect(words).not.toMatch(/Windows|[A-Z]:\\|\.exe|Start Menu|OS keychain/);
    expect(JSON.stringify(tourStops("Jira", true, systemWords({ platform: "linux" })))).not.toMatch(/Windows|[A-Z]:\\/);
    expect(JSON.stringify(tourStops("Jira"))).toContain("from any application on Windows");
  });

  it("say where your keys are: the keyring, or the file you chose", () => {
    const keys = (state: "keyring" | "file") => systemWords({ platform: "linux", keys: { state, file: "/f" } }).keychain;
    expect(keys("keyring")).toBe("your keyring");
    expect(keys("file")).toBe("ARIA's key file");
  });

  it("are in one place: no page has a sentence of its own about Windows", () => {
    const own: string[] = [];
    for (const file of files(path.join(src, "renderer", "src"))) {
      const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      for (const line of code.split("\n")) {
        // A phone's page names the PC or laptop it's opened on; the search has Linux' own title next to Windows'.
        if (/[\\/]web[\\/]/.test(file) || line.includes("linuxTitle")) continue;
        if (/\bWindows\b|\b[A-Z]:\\|\.exe\b(?!c)|winget|Start Menu|OS keychain/.test(line)) own.push(`${path.basename(file)}: ${line.trim()}`);
      }
    }
    expect(own).toEqual([]);
  });

  it("find Linux' settings on Linux, and not elsewhere", () => {
    const titles = (query: string, platform?: "linux" | "win32") => searchSettings(query, 10, "stable", platform).map((m) => m.entry.title);
    expect(titles("sign in")[0]).toBe("Start ARIA when I sign in to Windows");
    expect(titles("autostart", "linux")).toEqual(["Start ARIA when I sign in"]);
    expect(titles("keyring", "linux")).toEqual(["Where your keys are kept"]);
    expect(titles("keyring", "win32")).toEqual([]);
    const general = (platform?: "linux") => sectionsIn(pageInfo("general"), "stable", platform).map((s) => s.id);
    expect(general("linux")).toContain("keys");
    expect(general()).not.toContain("keys");
  });
});
