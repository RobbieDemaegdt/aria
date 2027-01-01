/**
 * Where every setting is (D81): Customize's pages in the side menu's order, the sections on each, and the settings
 * search. Pure (no React, no store), so a unit test can hold it to the pages: each section here is on its page, and
 * every section can be found.
 */
import type { AppEdition, CustomizePage, PcState, UiState } from "@aria/protocol";

type Platform = PcState["platform"];

export interface SettingsSectionInfo {
  /** The section's id: its element is `setting-<id>` (`settingDomId`). */
  id: string;
  title: string;
  /** Only in this app (D94): ARIA Preview's own sections. */
  edition?: AppEdition;
  /** Only on this system. */
  platform?: Platform;
  /** About a desktop: not on a server, which has no screen. */
  desktop?: true;
}

export interface SettingsPageInfo {
  page: CustomizePage;
  label: string;
  /** One line under the page's title. */
  description: string;
  /** The same on a server, where that's something else. */
  serverDescription?: string;
  sections: readonly SettingsSectionInfo[];
}

export const CUSTOMIZE_PAGES: readonly SettingsPageInfo[] = [
  {
    page: "general",
    label: "General",
    description: "How ARIA starts, its shortcuts, other devices, voice and updates.",
    serverDescription: "Your devices, voice and updates.",
    sections: [
      { id: "desktop", title: "Desktop & shortcuts", desktop: true },
      { id: "keys", title: "Your keys", platform: "linux", desktop: true },
      { id: "devices", title: "Devices" },
      { id: "elsewhere", title: "ARIA on other computers", desktop: true },
      { id: "voice", title: "Voice & push-to-talk" },
      { id: "updates", title: "Updates" },
    ],
  },
  {
    page: "models",
    label: "Models & budget",
    description: "The models ARIA and its tasks use, and what they may spend.",
    sections: [
      { id: "chat-model", title: "ARIA (the chat)" },
      { id: "worker-profiles", title: "Background tasks (worker profiles)" },
      { id: "daily-budget", title: "Daily budget & alerts" },
      { id: "timekeeper-model", title: "Timekeeper (daily timesheet)" },
      { id: "utility-model", title: "Utility model" },
      { id: "native-runtime", title: "ARIA's own runtime (preview)", edition: "preview" },
    ],
  },
  {
    page: "permissions",
    label: "Permissions",
    description: "Where ARIA finds your projects, and what tasks may do on their own.",
    sections: [
      { id: "project-folders", title: "Project folders" },
      { id: "sandbox", title: "Sandbox for background tasks" },
      { id: "project-sandbox", title: "Sandbox per project" },
      { id: "commands", title: "Commands" },
      { id: "sandbox-rollout", title: "Rolling out" },
    ],
  },
  {
    page: "notifications",
    label: "Notifications",
    description: "When ARIA interrupts you, and how it reaches you away from your desk.",
    sections: [
      { id: "focus-mode", title: "Focus mode" },
      { id: "away-summary", title: "“While you were away” summary" },
      { id: "phone-push", title: "Phone push notifications" },
      { id: "telegram", title: "Telegram two-way relay" },
      { id: "toasts", title: "Toasts", desktop: true },
    ],
  },
  {
    page: "proactive",
    label: "Proactive",
    description: "What is for you and what isn't, and what ARIA prepares by itself.",
    sections: [
      { id: "proactive-overview", title: "Overview & limits" },
      { id: "task-plans", title: "Task plans" },
      { id: "outlook", title: "Outlook emails" },
      { id: "mail-addresses", title: "My addresses" },
      { id: "mail-rules", title: "Email: hard rules" },
      { id: "mail-ai-rules", title: "Email: AI rules" },
      { id: "mail-hidden", title: "Email: hidden" },
      { id: "mail-drafts", title: "Email: draft replies" },
      { id: "github-inbox", title: "GitHub inbox" },
      { id: "github-rules", title: "GitHub: hard rules" },
      { id: "github-ai-rules", title: "GitHub: AI rules" },
      { id: "github-read", title: "GitHub: marked as read" },
    ],
  },
  {
    page: "integrations",
    label: "Integrations",
    description: "GitHub, your task tracker, and the MCP servers and tools ARIA uses.",
    sections: [
      { id: "github", title: "GitHub" },
      { id: "tracker", title: "Task tracker" },
      { id: "servers", title: "MCP servers" },
      { id: "tools", title: "Tools" },
    ],
  },
  {
    page: "plugins",
    label: "Plugins & skills",
    description: "Plugin marketplaces, and the plugins, agents and skills sessions can use.",
    sections: [
      { id: "marketplaces", title: "Plugin marketplaces" },
      { id: "installed-plugins", title: "Installed agent plugins" },
      { id: "agents", title: "Installed agents" },
      { id: "skills", title: "Installed skills" },
    ],
  },
  {
    page: "prompts",
    label: "Prompts",
    description: "The briefs and system prompts ARIA writes from, with their versions.",
    sections: [],
  },
  {
    page: "memory",
    label: "Memory",
    description: "Notes that go into task briefs and ARIA's own prompt.",
    sections: [
      { id: "notes", title: "Notes" },
      { id: "add-note", title: "Add a note" },
    ],
  },
  {
    page: "data",
    label: "Data",
    description: "Your settings to another computer, ARIA's database, and how long finished tasks keep everything they did.",
    sections: [
      { id: "move-settings", title: "Move your settings" },
      { id: "database", title: "Database" },
      { id: "transcripts", title: "Task transcripts" },
    ],
  },
];

/** The sections a page has in this app: ARIA Preview's own ones only there (D96), Linux' only on Linux, and none about a desktop on a server. */
export const sectionsIn = (info: SettingsPageInfo, edition: AppEdition, platform: Platform = "win32", server = false): readonly SettingsSectionInfo[] =>
  info.sections.filter((s) => (!s.edition || s.edition === edition) && (!s.platform || s.platform === platform) && !(s.desktop && server));

/** The page Customize opens on the first time. */
export const FIRST_CUSTOMIZE_PAGE: CustomizePage = "general";

export const settingDomId = (section: string) => `setting-${section}`;

export const pageInfo = (page: CustomizePage): SettingsPageInfo => CUSTOMIZE_PAGES.find((p) => p.page === page) ?? CUSTOMIZE_PAGES[0]!;

/** Where a search result goes: a page of Customize (and a section on it), or another view that holds settings. */
export type SettingTarget =
  | { view: "customize"; page: CustomizePage; section?: string }
  | { view: Exclude<UiState["view"], "customize" | "chat" | "search">; label: string };

export interface SettingEntry {
  title: string;
  /** What it's called on Linux, where that's something else. */
  linuxTitle?: string;
  /** Other words people look for it by. */
  keywords?: readonly string[];
  target: SettingTarget;
  /** Only in this app (D94), like the section it points at. */
  edition?: AppEdition;
  /** Only on this system, like the section. */
  platform?: Platform;
  /** About a desktop, though its section isn't: not on a server. */
  desktop?: true;
  /** Only on a server. */
  server?: true;
}

const at = (page: CustomizePage, section?: string): SettingTarget => ({ view: "customize", page, ...(section ? { section } : {}) });

/** What the search finds: each setting (or group of them) once, with the words people use for it. */
export const SETTINGS: readonly SettingEntry[] = [
  // General
  { title: "Start ARIA when I sign in to Windows", linuxTitle: "Start ARIA when I sign in", keywords: ["start at login", "startup", "start up", "boot", "autostart", "launch", "sign in", "logon"], target: at("general", "desktop") },
  { title: "Start minimized in the system tray", keywords: ["tray", "hidden", "minimised", "startup", "quietly"], target: at("general", "desktop") },
  { title: "Global quick prompt hotkey", keywords: ["ctrl alt space", "shortcut", "hotkey", "keyboard", "quick prompt", "spotlight"], target: at("general", "desktop") },
  { title: "Close the window without a tray", keywords: ["close", "quit", "keep running", "background", "tray"], target: at("general", "desktop"), platform: "linux" },
  { title: "Where your keys are kept", keywords: ["keyring", "key file", "keychain", "gnome keyring", "kwallet", "wallet", "secrets", "tokens", "password", "locked", "unlock"], target: at("general", "keys"), platform: "linux" },
  { title: "Use ARIA from other devices", keywords: ["phone", "mobile", "android", "iphone", "tablet", "laptop", "network", "lan", "wifi", "remote", "browser", "qr code", "pair", "add a device"], target: at("general", "devices") },
  { title: "Keep this PC awake", desktop: true, keywords: ["sleep", "awake", "power", "device", "phone"], target: at("general", "devices") },
  { title: "VS Code on this device, over SSH", server: true, keywords: ["editor", "vscode", "open in vs code", "remote", "worktree", "ssh"], target: at("general", "devices") },
  { title: "PIN for sensitive changes", keywords: ["pin", "device", "phone", "lock", "security"], target: at("general", "devices") },
  { title: "Add an ARIA on another computer", keywords: ["server", "remote", "elsewhere", "another pc", "connect", "add an aria", "strip"], target: at("general", "elsewhere") },
  { title: "Run ARIA on this computer", keywords: ["engine", "turn off", "only elsewhere", "client", "thin", "app settings"], target: at("general", "elsewhere") },
  { title: "Spoken announcements", desktop: true, keywords: ["voice", "speak", "read aloud", "say", "tts", "text to speech", "system voice"], target: at("general", "voice") },
  { title: "Push-to-talk", keywords: ["voice", "microphone", "mic", "dictation", "speech to text", "stt", "whisper", "transcribe"], target: at("general", "voice") },
  { title: "Cloud voice endpoint and API key", keywords: ["voice", "openai", "tts", "stt", "key", "cloud"], target: at("general", "voice") },
  { title: "Check for ARIA updates automatically", keywords: ["update", "upgrade", "new version", "release", "check now", "install"], target: at("general", "updates") },
  { title: "ARIA Preview: try new features in a separate app", desktop: true, keywords: ["preview", "beta", "pre-release", "prerelease", "channel", "track", "early access", "insider", "new features", "fall back", "stable"], target: at("general", "updates") },
  // Models & budget
  { title: "ARIA's model and reasoning effort", keywords: ["chat", "conductor", "model", "effort", "reasoning", "llm", "gpt", "claude"], target: at("models", "chat-model") },
  { title: "Worker profiles", keywords: ["background tasks", "profile", "model", "mode", "autopilot", "plan", "task budget", "who picks"], target: at("models", "worker-profiles") },
  { title: "Fix it uses", keywords: ["ci fix", "red ci", "failing check", "profile"], target: at("models", "worker-profiles") },
  { title: "Daily AI-credit budget", keywords: ["budget", "credits", "cost", "spend", "cap", "limit", "money", "price"], target: at("models", "daily-budget") },
  { title: "Budget warning threshold", keywords: ["budget", "alert", "percent", "warning", "80%"], target: at("models", "daily-budget") },
  { title: "Timekeeper model and daily schedule", keywords: ["timesheet", "time", "hours", "schedule", "draft time"], target: at("models", "timekeeper-model") },
  { title: "Utility model", keywords: ["cheap model", "summaries", "morning brief", "digest", "overview"], target: at("models", "utility-model") },
  {
    title: "ARIA's own runtime (preview)",
    keywords: ["native", "runtime", "anthropic", "claude", "api key", "anthropic api key", "openai", "gpt", "openai api key", "ollama", "local models", "local", "qwen", "mistral", "llama", "keychain", "ant auth login", "credit rate", "ai credits per dollar", "copilot", "draft a config", "utility summaries", "timesheet drafts", "harness"],
    target: at("models", "native-runtime"),
    edition: "preview",
  },
  // Permissions
  { title: "Project folders", keywords: ["projects", "repositories", "repos", "root folder", "clone", "scan", "documents github"], target: at("permissions", "project-folders") },
  { title: "Sandbox for background tasks", keywords: ["isolation", "network", "allowed hosts", "allowed paths", "security", "worktree"], target: at("permissions", "sandbox") },
  { title: "Sandbox per project", keywords: ["sandbox off", "local connections", "loopback", "localhost", "trusted project", "project hosts"], target: at("permissions", "project-sandbox") },
  { title: "Rolling out", keywords: ["fetch_ref", "request_access", "code links", "turn off", "new behaviour", "rollout"], target: at("permissions", "sandbox-rollout") },
  { title: "Command rules", keywords: ["commands", "allow", "deny", "never", "ask", "approve", "policy", "shell", "runs on its own"], target: at("permissions", "commands") },
  // Notifications
  { title: "Focus mode", keywords: ["do not disturb", "quiet", "interruptions", "pop ups"], target: at("notifications", "focus-mode") },
  { title: "“While you were away” summary", keywords: ["away", "summary", "card", "minutes away", "came back"], target: at("notifications", "away-summary") },
  { title: "Phone push notifications", keywords: ["phone", "mobile", "push", "ntfy", "pushover", "tap", "link", "open card"], target: at("notifications", "phone-push") },
  { title: "Telegram two-way relay", keywords: ["telegram", "bot", "phone", "relay", "chat id"], target: at("notifications", "telegram") },
  { title: "Toasts", keywords: ["notifications", "pop up", "popup", "windows notifications", "banner"], target: at("notifications", "toasts") },
  // Proactive
  { title: "Let ARIA prepare things by itself", keywords: ["proactive", "automatic", "suggestions", "limit", "credits", "working hours", "quiet hours"], target: at("proactive", "proactive-overview") },
  { title: "Task plans", keywords: ["plan", "tracker", "tickets", "automatic", "statuses", "prepare"], target: at("proactive", "task-plans") },
  { title: "Outlook email alerts", keywords: ["email", "mail", "outlook", "inbox", "work iq", "triage"], target: at("proactive", "outlook") },
  { title: "Open emails in a window of their own", keywords: ["outlook", "email", "mail", "edge", "browser", "tab", "open in outlook"], target: at("proactive", "outlook"), platform: "win32", desktop: true },
  { title: "My email addresses", keywords: ["address", "alias", "email", "me"], target: at("proactive", "mail-addresses") },
  { title: "Email rules", keywords: ["filter", "hide", "vip", "ignore", "sender", "distribution list", "cc", "hard rules"], target: at("proactive", "mail-rules") },
  { title: "Email AI rules", keywords: ["filter", "ai", "own words", "utility model", "triage"], target: at("proactive", "mail-ai-rules") },
  { title: "Draft email replies", keywords: ["reply", "answer", "write", "tone", "sign off", "signature", "draft"], target: at("proactive", "mail-drafts") },
  { title: "Sort my GitHub inbox", keywords: ["github", "notifications", "mark as read", "unimportant"], target: at("proactive", "github-inbox") },
  { title: "Notification rules (GitHub)", keywords: ["filter", "mark as read", "bots", "dependabot", "merged", "hard rules"], target: at("proactive", "github-rules") },
  { title: "Notification AI rules (GitHub)", keywords: ["filter", "ai", "own words", "notifications"], target: at("proactive", "github-ai-rules") },
  { title: "Notifications marked as read", keywords: ["log", "history", "cleared", "why"], target: at("proactive", "github-read") },
  { title: "Hidden emails", keywords: ["filtered", "missing email", "ignored", "why"], target: at("proactive", "mail-hidden") },
  // Integrations
  { title: "GitHub access", keywords: ["github", "gh", "github cli", "sign in", "login", "token", "account", "auth"], target: at("integrations", "github") },
  { title: "Watch my GitHub notifications", keywords: ["github", "inbox", "review requests", "notifications"], target: at("integrations", "github") },
  { title: "Task tracker", keywords: ["tracker", "jira", "azure devops", "work items", "tickets", "config", "import config"], target: at("integrations", "tracker") },
  { title: "MCP servers", keywords: ["mcp", "servers", "import from copilot cli", "keep in sync", "sign in", "work iq", "connect"], target: at("integrations", "servers") },
  { title: "Tool rules", keywords: ["tools", "mcp tools", "auto", "ask", "never", "read", "write", "destructive"], target: at("integrations", "tools") },
  // Plugins & skills
  { title: "Plugin marketplaces", keywords: ["marketplace", "catalog", "browse", "install plugin"], target: at("plugins", "marketplaces") },
  { title: "Installed agent plugins", keywords: ["plugins", "install", "update", "uninstall", "plugin folder"], target: at("plugins", "installed-plugins") },
  { title: "Installed agents", keywords: ["agents", "custom agents", "subagents"], target: at("plugins", "agents") },
  { title: "Installed skills", keywords: ["skills", "skill.md"], target: at("plugins", "skills") },
  // Prompts, memory and data
  { title: "Prompts", keywords: ["brief template", "system prompt", "instructions", "template", "versions"], target: at("prompts") },
  { title: "Memory notes", keywords: ["memory", "remember", "forget", "notes", "context"], target: at("memory", "notes") },
  { title: "Add a memory note", keywords: ["memory", "remember", "note"], target: at("memory", "add-note") },
  {
    title: "Export or import your settings",
    keywords: ["backup", "back up", "move", "transfer", "copy", "restore", "undo", "new computer", "another computer", "other pc", "keys", "passphrase", "file", "save"],
    target: at("data", "move-settings"),
  },
  { title: "Database size", keywords: ["database", "storage", "disk", "sqlite", "space", "size"], target: at("data", "database") },
  { title: "Keep task transcripts", keywords: ["transcripts", "retention", "clean up", "delete old", "history", "days"], target: at("data", "transcripts") },
  // Settings that live in other views
  { title: "Time mapping rules", keywords: ["timesheet", "time", "mapping", "rules", "project", "customer"], target: { view: "time", label: "Time view" } },
  { title: "Routines and reminders", keywords: ["routines", "reminders", "schedule", "recurring", "morning brief", "automations"], target: { view: "automations", label: "Automations" } },
];

export interface SettingMatch {
  entry: SettingEntry;
  /** Where it is: `General › Desktop & shortcuts`, or the view's name. */
  where: string;
}

/** Lower case, no accents, and only letters, digits and `%` between single spaces: "Push-to-talk" reads as "push to talk". */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%]+/gu, " ")
    .trim();
}

const isDesktops = (target: SettingTarget): boolean =>
  target.view === "customize" && pageInfo(target.page).sections.some((s) => s.id === target.section && s.desktop);

export function whereText(target: SettingTarget): string {
  if (target.view !== "customize") return target.label;
  const page = pageInfo(target.page);
  const section = target.section ? page.sections.find((s) => s.id === target.section) : undefined;
  return section ? `${page.label} › ${section.title}` : page.label;
}

/**
 * The settings where every word of the query starts a word of the title, its keywords, its page or its section ("tray"
 * finds "tray", "phone" doesn't find "microphone"), best first: the title's first word, then another word of the
 * title, then only the other words. Only the settings this app has (`edition`) on this system (`platform`).
 */
export function searchSettings(query: string, limit = 10, edition: AppEdition = "stable", platform: Platform = "win32", server = false): SettingMatch[] {
  const words = normalizeSearch(query).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const scored: Array<{ match: SettingMatch; score: number; order: number }> = [];
  SETTINGS.forEach((setting, order) => {
    if (setting.edition && setting.edition !== edition) return;
    if (setting.platform && setting.platform !== platform) return;
    if (server ? setting.desktop || isDesktops(setting.target) : setting.server) return;
    const entry = platform === "linux" && setting.linuxTitle ? { ...setting, title: setting.linuxTitle } : setting;
    const where = whereText(entry.target);
    const title = normalizeSearch(entry.title);
    const hay = ` ${[title, ...(entry.keywords ?? []).map(normalizeSearch), normalizeSearch(where)].join(" ")}`;
    if (!words.every((w) => hay.includes(` ${w}`))) return;
    let score = 0;
    for (const w of words) {
      if (title.startsWith(w)) score += 3;
      else if (` ${title}`.includes(` ${w}`)) score += 2;
      else score += 1;
    }
    scored.push({ match: { entry, where }, score, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map((s) => s.match);
}
