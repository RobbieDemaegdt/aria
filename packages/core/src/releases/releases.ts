import {
  compareVersions,
  isPrereleaseVersion,
  parseVersion,
  type AvailableUpdateInfo,
  type OnboardingState,
  type ReleaseNoteEntry,
} from "@aria/protocol";

export const DEFAULT_APP_VERSION = "0.1.0";
export const ARIA_GITHUB_REPO = "RobbieDemaegdt/aria";
export const ARIA_LATEST_RELEASE_URL = `https://api.github.com/repos/${ARIA_GITHUB_REPO}/releases/latest`;
/**
 * ARIA Preview's read (D94): GitHub's newest releases, pre-releases included (`releases/latest` is never one). Newest
 * first by date; ARIA Preview picks the highest pre-release among them.
 */
export const ARIA_RELEASES_URL = `https://api.github.com/repos/${ARIA_GITHUB_REPO}/releases?per_page=30`;

/**
 * Structured release history (newest first).
 * When ARIA starts with a version newer than `onboarding.lastSeenVersion`, all releases in `(lastSeenVersion, currentVersion]`
 * are surfaced on a `whats_new` timeline card with interactive deep-links.
 */
export const RELEASES: readonly ReleaseNoteEntry[] = [
  {
    version: "0.8.0",
    date: "2026-12-31",
    headline: "Take your settings to another computer",
    features: [
      {
        title: "Move your settings",
        description:
          "Export your settings to a file, and import them in ARIA on another computer: models, permissions, rules, MCP servers, prompts, notes and routines. You see what an import would change before it does, and choose whether it adds to the settings that are there or overwrites them. Your API keys go along only when you say so, locked with a passphrase. You can undo the last import for 30 days.",
        action: { kind: "view", view: "customize", customizePage: "data", customizeSection: "move-settings", label: "Open Move your settings" },
      },
      {
        title: "Say which project you mean",
        description:
          "While you type a message to ARIA, the projects in it are marked. A dotted underline is a project ARIA recognises in your words. Type # and pick one, such as #billing, and a task for that message starts in that project and in no other.",
      },
      {
        title: "See where a task started, and move it",
        description:
          "A line under your message says which project ARIA started a task in, and the task's card shows the project in front of its title. Click it to find the project in the list. If ARIA picked the wrong one, choose the right one there: the same brief starts in it, and the first task stops.",
      },
      {
        title: "Variables and headers of an MCP server",
        description:
          "Edit on a server has a field for each variable or header it needs, so you can add one or change it. A key among them is kept encrypted, and ARIA never shows a value it has.",
        action: { kind: "view", view: "customize", customizePage: "integrations", customizeSection: "servers", label: "Open MCP servers" },
      },
      {
        title: "Emails in a window of their own (Windows)",
        description:
          "Open in Outlook can open an email in a Microsoft Edge window of its own, without tabs or an address bar, instead of in your browser. Choose it under Open emails in. Edge has to be signed in to your Microsoft 365 account, and if it can't start, your browser opens as before.",
        action: { kind: "view", view: "customize", customizePage: "proactive", customizeSection: "outlook", label: "Open Outlook emails" },
      },
    ],
    fixes: [
      "Replacing your Telegram bot's token by another bot's works at once. Before, the relay stayed with the old one, and settings such as Focus mode couldn't be changed until ARIA was started again.",
      "When two projects have the same name, ARIA no longer takes the first one without a word: it needs to know which one you mean.",
    ],
  },
  {
    version: "0.7.0",
    date: "2026-12-31",
    headline: "ARIA on Linux, ARIA on a server, and ARIA on other computers",
    features: [
      {
        title: "ARIA on Linux",
        description:
          "ARIA's desktop app runs on Linux: Ubuntu 24.04, Debian 12 and Fedora, on x64 and arm64. Install it from a .deb, an .rpm or an AppImage. Your keys go in your desktop's keyring when it has one, and background tasks run in their sandbox where the system allows it.",
      },
      {
        title: "ARIA on a Linux server",
        description:
          "ARIA can run as a service on a server without a screen, so tasks keep going when your laptop is closed. Use it from the app, from a browser or from your phone. Its `aria` command signs in, adds devices and shows what needs attention. It updates itself too: when a new version doesn't start, the server goes back to the one before, with your data as it was.",
        action: { kind: "view", view: "customize", customizePage: "general", customizeSection: "devices", label: "Open Devices" },
      },
      {
        title: "ARIA on other computers",
        description:
          "The app can open an ARIA that runs on your server or on another PC, next to your own. A strip at the side lists all of them, and a question from any of them shows up with its name.",
        action: { kind: "view", view: "customize", customizePage: "general", customizeSection: "elsewhere", label: "Open ARIA on other computers" },
      },
      {
        title: "Pick a branch from a list",
        description:
          "On the New session page, the Base branch box lists a project's branches. You can also paste a GitHub link to a branch or a pull request, or `pr:` and its number.",
      },
    ],
    fixes: [
      "On a phone, going back one screen works right after a tap, and the update bar's words sit on their own line.",
      "The window's first question waits until ARIA's engine is ready.",
      "On Debian, a server's sandbox works, and names inside and outside it resolve correctly.",
      "On Linux, the command rules read bash as bash.",
    ],
    newSettings: [
      {
        title: "Close the window without a tray (Linux)",
        description: "On a Linux desktop without a tray, choose whether closing the window keeps ARIA running, quits it, or asks you.",
        customizePage: "general",
        customizeSection: "desktop",
      },
    ],
  },
  {
    version: "0.6.0",
    date: "2026-12-28",
    headline: "ARIA from your phone, work prepared for your click, and two GitHub accounts at once",
    features: [
      {
        title: "ARIA from Your Phone",
        description:
          "Use ARIA in the browser of a phone, a tablet or another PC on your own network: the same chat, cards and sessions, in a layout made for a phone. Off until you turn it on. You add each device with a QR code and a click on the PC, and choose whether it has full control or can only look.",
        action: { kind: "view", view: "customize", customizePage: "general", customizeSection: "devices", label: "Open Devices" },
      },
      {
        title: "Rules for Emails and Notifications",
        description:
          "Rules you can read decide which emails and GitHub notifications matter, top to bottom, with AI rules in your own words where you want them. You see what was hidden and why. A notification is marked as read only by a rule you turned on, or by your click.",
        action: { kind: "view", view: "customize", customizePage: "proactive", customizeSection: "mail-rules", label: "Open Email rules" },
      },
      {
        title: "Plans for Your Tasks, Replies to Your Emails",
        description:
          "Press Plan on a task of your tracker, and ARIA reads it and the project's code and writes a plan you can edit and start from. Draft reply does the same for an email. Nothing is sent or changed without your click. ARIA can plan new tasks by itself too: that's off until you turn it on, since it spends AI credits.",
        action: { kind: "view", view: "customize", customizePage: "proactive", customizeSection: "task-plans", label: "Open Task plans" },
      },
      {
        title: "A Personal and a Work GitHub Account at Once",
        description:
          "Every account signed in to GitHub CLI has its inbox watched, in one list that says which account an item is for. Pushes, fetches and clones sign in as the project's own account.",
        action: { kind: "view", view: "customize", customizePage: "integrations", customizeSection: "github", label: "Open GitHub" },
      },
      {
        title: "New Session Is a Page",
        description:
          "+ New session (Ctrl+N) opens an empty session instead of a popup. What you typed stays when you open something else, and you can pick a model and effort for that session only.",
      },
    ],
    fixes: [
      "An action card shows, previews and confirms the text you edited, exactly as it's sent, and keeps your edits when you click Edit again.",
      "Draft a config no longer runs out of time with nothing when a tracker's server gives large answers.",
      "A task can't be given a folder that holds passwords, keys or ARIA's own data.",
      "Before this update ARIA copies its database (aria.db.pre-v17.bak, in its data folder). An older ARIA can't open the updated one, so going back means restoring that copy: the README says how.",
    ],
    newSettings: [
      { title: "Use ARIA from other devices", description: "Off by default. Also: a PIN for sensitive changes, and keeping the PC awake.", customizePage: "general", customizeSection: "devices" },
      { title: "Plan by itself", description: "Off by default. On, ARIA plans tasks that are new to you, up to 5 a day.", customizePage: "proactive", customizeSection: "task-plans" },
      { title: "Limits for what ARIA prepares", description: "AI credits a day, and the hours it works in.", customizePage: "proactive", customizeSection: "proactive-overview" },
    ],
  },
  {
    version: "0.5.3",
    date: "2026-12-10",
    headline: "Outlook in My work reads again",
    features: [],
    fixes: ["My work's Outlook check runs its read-only tools again when it reads your email through an MCP server."],
  },
  {
    version: "0.5.2",
    date: "2026-12-07",
    headline: "Unified Work IQ fallback for Outlook in My work",
    features: [],
    fixes: [
      "My work's Outlook check now falls back to the unified workiq MCP server (workiq-fetch) when Work IQ Mail is missing, disabled, needs signing in, or fails auth at runtime, while still respecting your tool rules in Customize › Integrations.",
    ],
  },
  {
    version: "0.5.1",
    date: "2026-12-06",
    headline: "Multi-account GitHub, image & file attachments, and generic always-allow command stems",
    features: [
      {
        title: "Multi-Account GitHub Support",
        description:
          "ARIA polls and routes projects across all GitHub accounts signed in to GitHub CLI concurrently, binds per-project accounts, and offers fallback account switches when a push or check lacks access.",
        action: { kind: "view", view: "customize", customizePage: "integrations", customizeSection: "github", label: "Open GitHub" },
      },
      {
        title: "Image & File Attachments",
        description:
          "Paste images or attach files directly across Chat, Quick Prompt, New Task, and task replies or feedback inputs, with thumbnail previews and safe read access for tasks.",
      },
      {
        title: "Generic Always-Allow Command Stems & Workspace Sandbox",
        description:
          "Approve & always allow on permission cards defaults to reusable git and gh command stems with an Exact command toggle and an unsandboxed option; Workspace sandbox is now the default for task worktrees.",
        action: { kind: "view", view: "customize", customizePage: "permissions", customizeSection: "commands", label: "Open Commands" },
      },
    ],
    fixes: [
      "Approved grants in a task's session view collapse into a height-capped list so long grant lists don't crowd out Transcript, Plan, or Diff.",
      "Shutting down ARIA now awaits the SQLite checkpoint worker before closing the database cleanly.",
    ],
  },
  {
    version: "0.5.0",
    date: "2026-12-03",
    headline: "Tasks that reach your branches, a sandbox per project, and ARIA Preview",
    features: [
      {
        title: "Branches and Pull Requests for Tasks",
        description:
          "A task can start from a branch or a pull request that isn't here: a github.com link, <remote>/<branch> or pr:<n>. ARIA fetches it from the project's own remotes with your git sign-in, outside the sandbox. A task that needs a path or a host its sandbox doesn't reach asks you on its card, for this task or always.",
        action: { kind: "view", view: "customize", customizePage: "permissions", customizeSection: "sandbox", label: "Open Sandbox" },
      },
      {
        title: "A Sandbox per Project",
        description:
          "Set a project to Strict, Strict + local connections or Off, or leave it on Default. A looser setting asks you first and says what it opens, and hosts and paths can be allowed for one project's tasks only.",
        action: { kind: "view", view: "customize", customizePage: "permissions", customizeSection: "project-sandbox", label: "Open Sandbox per project" },
      },
      {
        title: "Rolling Out",
        description:
          "Each new task behaviour has a switch under Customize › Permissions › Rolling out. Off brings back how ARIA worked before, and keeps your rules and sandbox settings.",
        action: { kind: "view", view: "customize", customizePage: "permissions", customizeSection: "sandbox-rollout", label: "Open Rolling out" },
      },
      {
        title: "ARIA Preview",
        description:
          "To try new features before they're in a release, install ARIA Preview from a pre-release on GitHub. It's a separate app next to this one, with its own settings, tasks and worktrees, and it updates only to newer previews. This ARIA stays as it is.",
        action: { kind: "view", view: "customize", customizePage: "general", customizeSection: "updates", label: "Open Updates" },
      },
    ],
    fixes: [
      "A task is told what it can reach: the GitHub tools its session has, and that gh and git fetch can't reach GitHub from its sandbox. So it doesn't ask you to paste a pull request comment or make a checkout.",
      "A task whose brief links a repository's code no longer starts in Chats with an empty folder: ARIA names the project to start it in, or the clone to make first.",
      "Your gh config.yml is no longer readable to tasks, and glob and grep work in a task's sandbox.",
      "Only models a task can run on are picked: Quick tasks no longer fail on a model the account can't use, and a profile on one says so.",
    ],
  },
  {
    version: "0.4.0",
    date: "2026-11-30",
    headline: "Set up your task tracker, and check what ARIA reads",
    features: [
      {
        title: "Try it",
        description:
          "See what ARIA reads with a tracker config, before you use it and after: each read, the items it left out with the config key to check, and the fields found on none. It runs once on its own after Use. The Task tracker panel and the doctor say how the last read of your tasks went, and the panel says what to do next when no tracker is in use.",
        action: { kind: "view", view: "customize", customizePage: "integrations", customizeSection: "tracker", label: "Open Task tracker" },
      },
      {
        title: "Draft a Config",
        description:
          "No config for your tracker yet? Draft a config… on a server's card, or /tracker new <server>, has ARIA draft one from the server's own answers, try it, and offer it on a card to Import.",
        action: { kind: "view", view: "customize", customizePage: "integrations", customizeSection: "tracker", label: "Open Task tracker" },
      },
      {
        title: "Import a Config From a Link",
        description:
          "From link… checks a config file your team publishes at an https link, shows its hash and imports it on your click. Check link again on its row takes a newer version.",
        action: { kind: "view", view: "customize", customizePage: "integrations", customizeSection: "tracker", label: "Open Task tracker" },
      },
    ],
    fixes: [
      "A big answer from a tracker server that ARIA reaches through a Copilot session is read whole, instead of My work saying the answer wasn't recognized.",
      "A tracker answer with an empty list of tasks now reads as no tasks, not as an answer ARIA couldn't read.",
    ],
  },
  {
    version: "0.3.1",
    date: "2026-11-30",
    headline: "Outlook in My work, and folders named through a link",
    features: [],
    fixes: [
      "My work's Outlook check no longer fails with a reply that is too big: ARIA asks Work IQ Mail only for the fields it reads, and for fewer emails at a time when the reply is still too big.",
      "A folder your message names through a link or a short (8.3) Windows name is now given to the task, and isn't reported as not allowed.",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-11-27",
    headline: "Welcome to ARIA",
    features: [
      {
        title: "One Chat, Many Hands",
        description:
          "Tell ARIA what you want in one conversation. It starts background tasks, each in its own git worktree and, where your PC can run it, in a sandbox. Cards, toasts and a focus mode keep progress noise out of the chat: only what is done, needs you or went wrong reaches it, and you answer questions and approvals in place.",
        action: { kind: "tour", label: "Take the 1-minute tour" },
      },
      {
        title: "GitHub Awareness",
        description:
          "Watches on pull requests and CI, a My work view, and flows for opening a pull request and fixing a red CI. They use the GitHub CLI, signed in with gh auth login.",
        action: { kind: "view", view: "customize", customizePage: "integrations", customizeSection: "github", label: "GitHub settings" },
      },
      {
        title: "MCP Servers, Plugins and Skills",
        description:
          "Everything your Copilot CLI setup has. Each session gets only the servers and tools in its scope, and anything that changes things asks first.",
        action: { kind: "view", view: "customize", customizePage: "integrations", label: "Open Integrations" },
      },
      {
        title: "Work Tracking and a Daily Timesheet Draft",
        description:
          "A task tracker you configure, if you use one: none is needed. ARIA drafts your day from your git commits, GitHub pull requests, its own tasks and, with the Work IQ plugin, your Outlook and Teams, for you to check and submit with a click.",
        action: { kind: "view", view: "time", label: "Open Time view" },
      },
      {
        title: "Everyday Helpers",
        description:
          "Memory and search, routines, reminders and a morning brief, plus optional push to your phone (ntfy, Pushover or Telegram) and voice input (whisper.cpp).",
        action: { kind: "view", view: "automations", label: "Open Automations" },
      },
      {
        title: "Check Your Setup",
        description:
          "On first start a Getting Started checklist says what is missing: the Copilot runtime, the GitHub CLI, your projects, the sandbox. /doctor runs the checks again at any time.",
        action: { kind: "prefill", text: "/doctor", label: "Run /doctor" },
      },
    ],
    fixes: [],
    newSettings: [
      {
        title: "Models, Worker Profiles & Daily Budget Cap",
        description: "Pick the model and reasoning effort for ARIA, worker profiles and the Timekeeper, and set a daily credit cap.",
        customizePage: "models",
      },
      {
        title: "Permissions",
        description: "Choose what tasks may do on their own, with rules for the commands that ask, run or never run.",
        customizePage: "permissions",
      },
      {
        title: "Notifications",
        description: "Choose how ARIA reaches you: Focus mode, toasts and push to your phone.",
        customizePage: "notifications",
      },
    ],
  },
];

/** A version's three numbers (`v` in front allowed, a pre-release part too), or null when it isn't semver. */
export function parseSemver(version: string): [number, number, number] | null {
  return parseVersion(version)?.core ?? null;
}

/** Semver's order, pre-releases included: `0.5.0-beta.1 < 0.5.0-beta.2 < 0.5.0` (D93). */
export function compareSemver(a: string, b: string): number {
  return compareVersions(a, b);
}

/**
 * Returns all release note entries with `version > lastSeenVersion` and `version <= currentVersion`, newest first.
 */
export function releasesSince(
  lastSeenVersion: string | undefined,
  currentVersion: string,
  releases: readonly ReleaseNoteEntry[] = RELEASES,
): ReleaseNoteEntry[] {
  if (!lastSeenVersion || compareSemver(currentVersion, lastSeenVersion) <= 0) return [];
  const matching = releases.filter(
    (r) => compareSemver(r.version, lastSeenVersion) > 0 && compareSemver(r.version, currentVersion) <= 0,
  );
  if (matching.length > 0) {
    return [...matching].sort((a, b) => compareSemver(b.version, a.version));
  }
  const exactCurrent = releases.find((r) => compareSemver(r.version, currentVersion) === 0);
  return exactCurrent ? [exactCurrent] : [];
}

export interface OnboardingStartupResolution {
  state: OnboardingState;
  changed: boolean;
  isFirstRun: boolean;
  previousVersion?: string;
  whatsNewReleases: ReleaseNoteEntry[];
}

/**
 * Evaluates stored onboarding state against `currentVersion` at engine startup:
 * - On fresh install (`!stored?.lastSeenVersion`), marks `lastSeenVersion = currentVersion` without emitting a changelog card.
 * - On version upgrade (`compareSemver(currentVersion, stored.lastSeenVersion) > 0`), returns `whatsNewReleases` for a `whats_new` card.
 */
export function resolveOnboardingStartup(
  stored: OnboardingState | undefined,
  currentVersion: string,
  now: number,
  releases: readonly ReleaseNoteEntry[] = RELEASES,
): OnboardingStartupResolution {
  if (!stored || !stored.lastSeenVersion) {
    return {
      state: {
        ...stored,
        lastSeenVersion: currentVersion,
        dismissedWhatsNewVersion: stored?.dismissedWhatsNewVersion ?? currentVersion,
        setupCompleted: stored?.setupCompleted ?? false,
        tourCompleted: stored?.tourCompleted ?? false,
        updatedAt: now,
      },
      changed: true,
      isFirstRun: true,
      whatsNewReleases: [],
    };
  }

  if (compareSemver(currentVersion, stored.lastSeenVersion) > 0) {
    const whatsNewReleases = releasesSince(stored.lastSeenVersion, currentVersion, releases);
    return {
      state: {
        ...stored,
        lastSeenVersion: currentVersion,
        dismissedWhatsNewVersion: stored.dismissedWhatsNewVersion ?? stored.lastSeenVersion,
        updatedAt: now,
      },
      changed: true,
      isFirstRun: false,
      previousVersion: stored.lastSeenVersion,
      whatsNewReleases,
    };
  }

  return {
    state: stored,
    changed: false,
    isFirstRun: false,
    whatsNewReleases: [],
  };
}

/** What ARIA was installed from, which is what it updates with: a release has one file for each (docs/linux-plan.md, "Installing and updating"). */
export type ReleasePackage = "windows" | `${"deb" | "rpm" | "appimage" | "server"}-${"x64" | "arm64"}`;

/**
 * The file the release workflow publishes for a version, by the kind of package: `ARIA-Setup-<version>.exe` for a release
 * (electron-builder.yml's `artifactName`), `ARIA-Preview-Setup-<version>.exe` for a pre-release, which installs ARIA
 * Preview (electron-builder.preview.yml's, D94). Each kind of Linux package has its own words for the kind of machine. The service's
 * (`apps/server/scripts/build.mjs`) has one name for both, since its version says which it is.
 */
export function installerNameFor(version: string, pkg: ReleasePackage = "windows"): string {
  const preview = isPrereleaseVersion(version);
  if (pkg === "windows") return `${preview ? "ARIA-Preview-Setup" : "ARIA-Setup"}-${version}.exe`;
  const [kind, arch] = pkg.split("-") as ["deb" | "rpm" | "appimage" | "server", "x64" | "arm64"];
  if (kind === "server") return `ARIA-Server-${version}-linux-${arch}.tar.gz`;
  const name = preview ? "aria-preview-desktop" : "aria-desktop";
  if (kind === "deb") return `${name}_${version}_${arch === "x64" ? "amd64" : "arm64"}.deb`;
  if (kind === "rpm") return `${name}-${version}.${arch === "x64" ? "x86_64" : "aarch64"}.rpm`;
  return `${preview ? "ARIA-Preview" : "ARIA"}-${version}-${arch === "x64" ? "x86_64" : "arm64"}.AppImage`;
}

/** GitHub's download link for a release asset: the only installer link ARIA takes (D80). */
export const installerUrlFor = (tagName: string, name: string, repo = ARIA_GITHUB_REPO): string =>
  `https://github.com/${repo}/releases/download/${encodeURIComponent(tagName)}/${encodeURIComponent(name)}`;

const SHA256_DIGEST = /^sha256:([0-9a-f]{64})$/i;

/**
 * Parses a GitHub `/repos/:owner/:repo/releases/latest` response and returns `AvailableUpdateInfo`
 * when the release version is strictly newer than `currentVersion`. The installer is the asset named exactly
 * `ARIA-Setup-<version>.exe` at GitHub's own download link for it; its size and SHA-256 come with it when GitHub
 * states them (D80). `pkg` says which kind of package instead of Windows' installer; null: none of them, so the update comes without
 * one. A pre-release is never taken here: it is ARIA Preview's, a separate app (D94).
 */
export function parseLatestGitHubRelease(
  raw: unknown,
  currentVersion: string,
  pkg: ReleasePackage | null = "windows",
): AvailableUpdateInfo | null {
  return parseRelease(raw, currentVersion, pkg, false);
}

/**
 * ARIA Preview's update (D94): from a GitHub `/repos/:owner/:repo/releases` list, the pre-release with the highest
 * version that is newer than `currentVersion`, read as `parseLatestGitHubRelease` reads a release. Releases are left
 * out (their installer is ARIA's, the other app), and so are drafts and tags that aren't semver.
 */
export function parseNewestPreviewRelease(
  raw: unknown,
  currentVersion: string,
  pkg: ReleasePackage | null = "windows",
): AvailableUpdateInfo | null {
  if (!Array.isArray(raw)) return null;
  let newest: AvailableUpdateInfo | null = null;
  for (const entry of raw) {
    const found = parseRelease(entry, currentVersion, pkg, true);
    if (found && (!newest || compareVersions(found.version, newest.version) > 0)) newest = found;
  }
  return newest;
}

/** One release: a pre-release when `prerelease` (ARIA Preview's), else a release (ARIA's). */
function parseRelease(
  raw: unknown,
  currentVersion: string,
  pkg: ReleasePackage | null,
  prerelease: boolean,
): AvailableUpdateInfo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.draft === true || (obj.prerelease === true) !== prerelease) return null;
  const tagName = typeof obj.tag_name === "string" ? obj.tag_name.trim() : "";
  if (!tagName) return null;
  const version = tagName.replace(/^v/i, "");
  // The version names the installer's file and the app it installs, so it must be semver to the letter, and a
  // pre-release exactly when GitHub says so.
  if (!parseVersion(version) || version.includes("+") || isPrereleaseVersion(version) !== prerelease) return null;
  if (compareVersions(version, currentVersion) <= 0) return null;

  const htmlUrl = typeof obj.html_url === "string" && obj.html_url.startsWith("https://github.com/")
    ? obj.html_url
    : `https://github.com/${ARIA_GITHUB_REPO}/releases/tag/${encodeURIComponent(tagName)}`;

  let installerUrl: string | undefined;
  let installerName: string | undefined;
  let installerSize: number | undefined;
  let installerSha256: string | undefined;
  if (pkg && Array.isArray(obj.assets)) {
    const expectedName = installerNameFor(version, pkg);
    const expectedUrl = installerUrlFor(tagName, expectedName);
    for (const asset of obj.assets) {
      if (!asset || typeof asset !== "object") continue;
      const a = asset as Record<string, unknown>;
      const name = typeof a.name === "string" ? a.name.trim() : "";
      const url = typeof a.browser_download_url === "string" ? a.browser_download_url.trim() : "";
      if (name !== expectedName || url !== expectedUrl) continue;
      installerName = name;
      installerUrl = url;
      if (typeof a.size === "number" && Number.isSafeInteger(a.size) && a.size > 0) installerSize = a.size;
      const digest = typeof a.digest === "string" ? SHA256_DIGEST.exec(a.digest.trim()) : null;
      if (digest) installerSha256 = digest[1]!.toLowerCase();
      break;
    }
  }

  const headline = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().slice(0, 200) : undefined;
  const notes = typeof obj.body === "string" && obj.body.trim() ? obj.body.trim().slice(0, 2_000) : undefined;
  const publishedAt = typeof obj.published_at === "string" && obj.published_at.trim() ? obj.published_at.trim() : undefined;

  return {
    version,
    tagName,
    releaseUrl: htmlUrl,
    ...(headline ? { headline } : {}),
    ...(notes ? { notes } : {}),
    ...(installerUrl ? { installerUrl } : {}),
    ...(installerName ? { installerName } : {}),
    ...(installerSize !== undefined ? { installerSize } : {}),
    ...(installerSha256 ? { installerSha256 } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(prerelease ? { prerelease: true } : {}),
  };
}
