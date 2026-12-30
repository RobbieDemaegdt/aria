/** ARIA's pages on a server speak of the server (docs/linux-plan.md, Phase G). */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { forHost, systemWords } from "@aria/protocol";
import { parseSync } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isServer, onServer, onThePc, say } from "../src/renderer/src/pc";
import { CUSTOMIZE_PAGES, pageInfo, searchSettings, sectionsIn } from "../src/renderer/src/settingsIndex";
import { tourStops } from "../src/renderer/src/components/Onboarding";

const src = path.resolve(import.meta.dirname, "../src/renderer/src");
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));

/** What's only there at the PC itself, or never on a server: these may say PC. */
const AT_THE_PC: Record<string, RegExp> = {
  // The window's own dialog for adding a device, and Desktop & shortcuts, the keyring and updates.
  "components/CustomizeDevices.tsx": /^(SaveCertificate|Progress|AddDevice|Pin|DevicesSection)$/,
  "components/CustomizeGeneral.tsx": /^(DesktopSection|Keys|VoiceSection|UpdatesSection)$/,
  "components/KeyringBar.tsx": /^KeyringBar$/,
  // Its terminal, opened from a button there.
  "components/Onboarding.tsx": /^handleTerminal$/,
  // Toasts.
  "components/CustomizeNotifications.tsx": /^CustomizeNotifications$/,
  // Copilot's sign-in page opening on the PC: a server's opens where you are.
  "components/CustomizeIntegrations.tsx": /^SignIn$/,
  // The app's own screens, around the ARIAs it shows: only in its window on a PC.
  "shell/AddAria.tsx": /./,
  "shell/AppSettings.tsx": /./,
  "shell/FirstStart.tsx": /./,
  "shell/Shell.tsx": /./,
  // Left out of the search on a server.
  "settingsIndex.ts": /^SETTINGS$/,
};

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

/** The sentences about the PC, or about signing in or your folders there, that neither go through `say` nor stand next to one for a server. */
function unsaid(name: string, code: string): string[] {
  const text = (node: unknown) => code.slice((node as Node).start, (node as Node).end);
  const found: string[] = [];
  const walk = (node: Node, inside: string): void => {
    if (node.type === "CallExpression" && text(node.callee) === "say") return;
    if (node.type === "ConditionalExpression" && text(node.test).includes("isServer()")) return;
    if (node.type === "LogicalExpression" && text(node.left).startsWith("!isServer()")) return;
    const here = (node.type === "FunctionDeclaration" || node.type === "VariableDeclarator") && node.id ? text(node.id).replace(/:.*/s, "") : inside;
    if (["Literal", "JSXText", "TemplateElement"].includes(node.type) && /\b(?:this|the|your) PC\b|`gh auth login`|run `copilot`|~\/Documents/i.test(text(node)) && !AT_THE_PC[name]?.test(here)) {
      found.push(`${name} (${here}): ${text(node).trim().replace(/\s+/g, " ").slice(0, 100)}`);
    }
    for (const value of Object.values(node)) {
      for (const child of Array.isArray(value) ? value : [value]) if (child && typeof (child as Node).type === "string") walk(child as Node, here);
    }
  };
  walk(parseSync(name, code).program as unknown as Node, "");
  return found;
}

const onAServer = () => vi.stubGlobal("document", { documentElement: { dataset: { server: "aria-preview" } } });

afterEach(() => vi.unstubAllGlobals());

describe("a server's pages", () => {
  it("have no sentence left about the PC", () => {
    expect(files(src).flatMap((file) => unsaid(path.relative(src, file).replaceAll("\\", "/"), readFileSync(file, "utf8")))).toEqual([]);
  });

  it("would be caught with one", () => {
    const page = (inside: string) => unsaid("a.tsx", `const Page = () => <p title={say("On this PC")}>${inside}</p>;`);
    expect(page("It runs on this PC now.")).toEqual(["a.tsx (Page): It runs on this PC now."]);
    expect([page('{"Your PC"}'), page("{`The PC ${1}`}"), page('{isRemote() ? "the PC" : ""}')].map((found) => found.length)).toEqual([1, 1, 1]);
    expect([page('{say("Your PC")}'), page('{isServer() ? "the server" : "the PC"}'), page("Another PC")]).toEqual([[], [], []]);
  });

  it("speak of the server, and name its own command", () => {
    vi.stubGlobal("window", { ariaRemote: true });
    expect([isServer(), say("This PC can. Is it your PC, or the PC's? Another PC isn't."), onThePc()]).toEqual([false, "This PC can. Is it your PC, or the PC's? Another PC isn't.", " on the PC"]);
    onAServer();
    expect([isServer(), say("This PC can. Is it your PC, or the PC's? Another PC isn't."), onThePc()]).toEqual([true, "The server can. Is it the server, or the server's? Another PC isn't.", " on the server"]);
    expect(onServer("devices add")).toBe("sudo aria-preview devices add");
  });

  it("say how to sign in there: ARIA is another user than you", () => {
    const text = "Run `gh auth login` in a terminal, then try again. Or `gh auth login`. Run `copilot` once in a terminal.";
    expect(forHost("aria", text)).toBe("Run `sudo aria sign-in` on the server, then try again. Or `sudo aria sign-in` on the server. Run `sudo aria sign-in` on the server.");
    expect(forHost(undefined, text)).toBe(text);
  });

  it("have words of their own for where keys are, and none for a desktop's keys", () => {
    const words = systemWords({ platform: "linux", kind: "service" });
    expect(words.keychain).toContain("on the server");
    expect(words.noSystemVoice).toBeUndefined();
    const tour = JSON.stringify(tourStops("Jira", true, words));
    expect(tour).toContain("Press Ctrl+Space to summon");
    expect(tour).not.toMatch(/undefined|Ctrl\+Alt/);
  });

  it("leave out what's about a desktop, in the menu and in the search", () => {
    const sections = (server: boolean) => CUSTOMIZE_PAGES.flatMap((p) => sectionsIn(p, "stable", "linux", server).map((s) => s.id));
    expect(sections(false).filter((id) => !sections(true).includes(id))).toEqual(["desktop", "keys", "elsewhere", "toasts"]);
    for (const query of ["start aria", "tray", "hotkey", "keyring", "keep awake", "toasts"]) {
      expect(searchSettings(query, 10, "stable", "linux").length, query).toBeGreaterThan(0);
      expect(searchSettings(query, 10, "stable", "linux", true), query).toEqual([]);
    }
    expect(searchSettings("whisper", 10, "stable", "linux", true)).toHaveLength(1);
    expect(pageInfo("general").serverDescription).toBeDefined();
  });
});
