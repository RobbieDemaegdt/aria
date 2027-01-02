/**
 * The table of everything a client can ask of ARIA (src/api/actions.ts), and the client that asks (protocol's client.ts). What
 * another device may do depends on the levels here, so the ones that keep something from it are written out: a change to
 * them shows up in this file.
 */
import { ACTION_NAMES, type ActionName, type AriaApi } from "@aria/protocol";
import { ariaClient } from "@aria/protocol/client";
import { describe, expect, it } from "vitest";
import { ariaActions, type LanControl, type Shell } from "../src/api/actions.ts";
import type { AriaEngine } from "../src/engine.ts";

/** An engine or a shell that only records what it's asked, and answers with what the test gives it. */
function recorder<T extends object>(answers: Record<string, unknown> = {}): { target: T; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const target = new Proxy({} as T, {
    get: (_target, method) => (...args: unknown[]) => {
      calls.push([method, ...args]);
      return answers[String(method)];
    },
  });
  return { target, calls };
}

function table(answers: Record<string, unknown> = {}) {
  const engine = recorder<AriaEngine>(answers);
  const shell = recorder<Shell>(answers);
  const lan = recorder<LanControl>(answers);
  return { actions: ariaActions(engine.target, shell.target, lan.target), engine: engine.calls, shell: shell.calls };
}

const PC: ActionName[] = [
  "addProjectFolder",
  "allowDevicePin",
  "allowLanFirewall",
  "checkLanAccess",
  "closePairing",
  "decidePairing",
  "importTrackerConfig",
  "openCliTerminal",
  "openExternal",
  "openPairing",
  "openSettingsFile",
  "pickFiles",
  "pickProjectRoot",
  "readClipboardFiles",
  "saveLanCertificate",
  "saveSettingsFile",
  "setDeviceAccess",
  "setKeyStore",
  "setLanAccess",
  "setLanPin",
];

const SENSITIVE: ActionName[] = [
  "acceptOffer",
  "addAgentDirectory",
  "addMarketplace",
  "addPluginDirectory",
  "addSkillDirectory",
  "approveAndSaveOffer",
  "checkSettings",
  "checkTrackerLink",
  "draftTrackerConfig",
  "exportSettings",
  "finishSignIn",
  "forgetIntegrationServer",
  "importCliMcp",
  "importSettings",
  "importTrackerDraft",
  "importTrackerLink",
  "importTrackerText",
  "installPlugin",
  "installUpdate",
  "moveIntegrationRules",
  "removeAgentDirectory",
  "removeDevice",
  "removeMarketplace",
  "removeMcpServer",
  "removePluginDirectory",
  "removeSkillDirectory",
  "resetPolicyRules",
  "resetPrompt",
  "rollbackPrompt",
  "saveMcpServer",
  "savePolicyRules",
  "savePrompt",
  "setActiveTracker",
  "setAnthropicApiKey",
  "setAriaSignInApp",
  "setIntegrationRule",
  "setLocalModels",
  "setMcpKeepInSync",
  "setMcpServerToken",
  "setNativeCreditRate",
  "setOpenAIApiKey",
  "setPhonePushSecrets",
  "setPluginEnabled",
  "setProjectSandbox",
  "setSandbox",
  "setSandboxRollout",
  "setSkillEnabled",
  "setTelegramBotToken",
  "setVoiceCloudApiKey",
  "signIn",
  "testMcpServer",
  "tryTracker",
  "undoSettingsImport",
  "uninstallPlugin",
  "updatePlugin",
];

const LOOK: ActionName[] = [
  "checkRule",
  "filterLog",
  "getAttachmentPreview",
  "getConductorTranscript",
  "getDataState",
  "getLanState",
  "getSettingsSummary",
  "getState",
  "getTaskDiff",
  "getTaskFile",
  "getTimeView",
  "getTranscript",
  "listActivities",
  "listBranches",
  "listPrompts",
  "myWork",
  "previewTrackerChange",
  "promptHistory",
  "releaseConductorTranscript",
  "ruleOffers",
  "search",
  "yourWords",
];

describe("the action table", () => {
  it("has every action, and nothing else", () => {
    expect(Object.keys(table().actions).sort()).toEqual([...ACTION_NAMES].sort());
  });

  it("keeps what's sensitive, what only reads and what needs the PC's screen at the level written here", () => {
    const { actions } = table();
    const levels: Record<string, ActionName[]> = { look: [], act: [], sensitive: [], pc: [], byInput: [] };
    for (const name of ACTION_NAMES) levels[actions[name].fixedLevel ?? "byInput"]!.push(name);
    expect(levels.pc!.sort()).toEqual(PC);
    expect(levels.sensitive!.sort()).toEqual(SENSITIVE);
    expect(levels.look!.sort()).toEqual(LOOK);
    expect(levels.byInput!.sort()).toEqual(["decideConductorPermission", "decidePermission", "saveProfile", "sendMessage", "setAttention"]);
  });

  it("Always allow on a permission card is sensitive; the card's other answers aren't", () => {
    const { decidePermission, decideConductorPermission } = table().actions;
    const input = { taskId: "t", permissionId: "p" };
    expect(decidePermission.level({ ...input, decision: "always" })).toBe("sensitive");
    for (const decision of ["once", "task", "reject"]) expect(decidePermission.level({ ...input, decision })).toBe("act");
    const condInput = { cardId: "c", permissionId: "p" };
    for (const decision of ["always", "session"]) expect(decideConductorPermission.level({ ...condInput, decision })).toBe("sensitive");
    for (const decision of ["once", "reject"]) expect(decideConductorPermission.level({ ...condInput, decision })).toBe("act");
  });

  it("a setting that names a program or where messages go is sensitive, also next to an everyday one", () => {
    const { setAttention } = table().actions;
    expect(setAttention.level({ focusMode: true, awayMinutes: 10 })).toBe("act");
    expect(setAttention.level({ whisperExecutablePath: "C:\\x.exe" })).toBe("sensitive");
    expect(setAttention.level({ focusMode: true, telegramChatId: "1" })).toBe("sensitive");
    for (const input of [{ ntfyServerUrl: "https://x.example" }, { ntfyTopic: "t" }, { voiceCloudEndpoint: "https://x.example" }, { telegramEnabled: true }, { nativeRuntimeKinds: ["conductor"] }]) {
      expect(setAttention.level(input), JSON.stringify(input)).toBe("sensitive");
    }
  });

  it("a chat message that switches the task tracker is as sensitive as the button that does", () => {
    const { sendMessage } = table().actions;
    for (const text of ["/tracker acme", "/tracker none", "/tracker default", "/Tracker\nnew Acme", "  /tracker  acme"]) expect(sendMessage.level({ text }), text).toBe("sensitive");
    for (const text of ["/tracker", "/tracker ", "/status", "use /tracker acme", "/trackers acme"]) expect(sendMessage.level({ text }), text).toBe("act");
  });

  it("changing a profile's instructions is as sensitive as changing that prompt; the rest of a profile isn't", () => {
    const { saveProfile } = table({ profileInstructions: "Use pnpm." }).actions;
    const profile = { id: "p1", name: "Default", model: "m", mode: "autopilot" };
    expect(saveProfile.level({ ...profile, instructions: "Use pnpm." })).toBe("act");
    expect(saveProfile.level({ ...profile, instructions: "Use npm." })).toBe("sensitive");
    // Left out, they'd be gone.
    expect(saveProfile.level(profile)).toBe("sensitive");
    const none = table({ profileInstructions: "" }).actions.saveProfile;
    expect(none.level({ name: "New", model: "m", mode: "autopilot" })).toBe("act");
    expect(none.level({ name: "New", model: "m", mode: "autopilot", instructions: "Anything" })).toBe("sensitive");
  });

  it("a device's new project root goes through the check for devices, the window's as before", () => {
    const { actions, engine } = table();
    void actions.addProjectRoot.run({ path: "C:\\code" }, { device: "Phone", page: "p" });
    void actions.addProjectRoot.run({ path: "C:\\code" });
    expect(engine).toEqual([["addPcRoot", "C:\\code"], ["addProjectRoot", "C:\\code"]]);
  });

  it("checks an input before anything happens, for the level too", () => {
    const { actions, engine, shell } = table();
    expect(() => actions.startTask.run({ brief: "no project" })).toThrow();
    expect(() => actions.decidePermission.run({ taskId: "t", permissionId: "p", decision: "maybe" })).toThrow();
    expect(() => actions.decidePermission.level({ taskId: "t", permissionId: "p", decision: "maybe" })).toThrow();
    expect(() => actions.openExternal.run({ url: "not an address" })).toThrow();
    expect([...engine, ...shell]).toEqual([]);
  });

  it("an input that can be left out may be missing or null; another may not", () => {
    const { actions, engine } = table();
    void actions.setBudgetSettings.run(undefined);
    void actions.setBudgetSettings.run(null);
    expect(engine).toEqual([
      ["setBudgetSettings", {}],
      ["setBudgetSettings", {}],
    ]);
    expect(() => actions.cancelTask.run(undefined)).toThrow();
  });

  it("saves the certificate that ARIA gives other devices, and nothing else of it", async () => {
    const { actions, shell } = table({ certificate: "the certificate", saveCertificate: { file: "C:\\Downloads\\aria-ca.crt" } });
    expect(await actions.saveLanCertificate.run(undefined)).toEqual({ file: "C:\\Downloads\\aria-ca.crt" });
    expect(shell).toEqual([["saveCertificate", "the certificate"]]);
  });

  it("a canceled folder dialog adds nothing", async () => {
    const canceled = table();
    expect(await canceled.actions.addProjectFolder.run(undefined)).toBeNull();
    expect(canceled.engine).toEqual([]);
    const picked = table({ pickFolder: "C:\\repos\\app" });
    await picked.actions.addProjectFolder.run(undefined);
    expect(picked.engine).toEqual([["addProjectFolder", "C:\\repos\\app"]]);
  });

  it("a sign-in page goes to the PC's browser, and only its host to who asked", async () => {
    const { actions, shell } = table({ signIn: { url: "https://login.example/x?state=secret", host: "login.example" } });
    expect(await actions.signIn.run({ server: "mail" })).toEqual({ host: "login.example" });
    expect(shell).toEqual([["openSignInPage", "https://login.example/x?state=secret"]]);
  });

  it("a timesheet edit still answers when its tasks can't be resolved", async () => {
    const { actions } = table({ confirmTimesheetEntry: "saved", resolveTimesheetTasks: Promise.reject(new Error("offline")) });
    expect(await actions.confirmTimesheetEntry.run({ date: "2026-12-26", entryId: "e" })).toBe("saved");
  });
});

describe("the client", () => {
  it("asks for the action each method is named after", async () => {
    const asked: string[] = [];
    const client = ariaClient({
      call: async <Answer>(action: ActionName) => {
        asked.push(action);
        return undefined as Answer;
      },
      getPathForFile: () => "",
      onEvent: () => () => {},
    });
    const methods = Object.keys(client).filter((name) => name !== "getPathForFile" && name !== "onEvent");
    for (const name of methods) await (client[name as keyof AriaApi] as (...args: unknown[]) => Promise<unknown>)("x");
    expect(asked).toEqual(methods);
    expect([...methods].sort()).toEqual([...ACTION_NAMES].sort());
  });

  it("makes one input of a method's arguments", async () => {
    const asked: unknown[][] = [];
    const client = ariaClient({
      call: async <Answer>(...args: unknown[]) => {
        asked.push(args);
        return undefined as Answer;
      },
      onEvent: () => () => {},
    });
    await client.sendMessage("hi", []);
    await client.cancelTask("t1");
    await client.getTaskFile("t1", "a.ts");
    await client.refreshMarketplaces();
    expect(asked).toEqual([
      ["sendMessage", { text: "hi" }],
      ["cancelTask", { taskId: "t1" }],
      ["getTaskFile", { taskId: "t1", path: "a.ts" }],
      ["refreshMarketplaces", {}],
    ]);
  });
});
