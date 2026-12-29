/**
 * The task tracker as the window sees it: its name and how to link to a task. Core picks the tracker;
 * `AppState.tracker` carries this.
 */
export interface TrackerInfo {
  /** Stable ID, kept in stored strings (external IDs, card IDs, digest tags). */
  id: string;
  /** What the UI calls it (e.g. "Acme"). */
  label: string;
  /** A task's page, with `{id}` where the task ID goes. */
  taskUrlTemplate: string;
  /** The placeholder of a task-reference input. */
  taskRefPlaceholder: string;
  /** What setup hints call its MCP server (e.g. "Acme Cloud"); they say `label` when there's none. */
  serverHint?: string;
  /**
   * Its time-log tools, by tool name, where the window says what a button calls; set by core from the tracker's time
   * logs. `deleteArgs` is the delete call's arguments as shown (`ids: "{id}", confirm: true`), `{id}` for the entry.
   */
  timeLogTools?: { create: string; delete: string; deleteArgs: string };
  /** Which optional parts it has. */
  capabilities: { timeLogs: boolean; projects: boolean };
}

/**
 * A task's page on the tracker. The ID goes in through a function, so nothing in it is read as a replacement pattern
 * (`encodeURIComponent` escapes `$` already; this doesn't rely on that).
 */
export const trackerTaskUrl = (info: Pick<TrackerInfo, "taskUrlTemplate">, taskId: string): string => {
  const id = encodeURIComponent(taskId.trim());
  return info.taskUrlTemplate.replaceAll("{id}", () => id);
};

/** Which part of a task tracker a tool serves (Customize › Integrations). */
export type TrackerToolPart = "myWork" | "taskDetails" | "registered" | "submit" | "update" | "delete" | "projects" | "test";

/** What a tracker config's tools reach on one of its servers, for one part. */
export interface TrackerToolStatus {
  server: string;
  part: TrackerToolPart;
  /** The tools the config names for this part, in the order they are tried. */
  tools: string[];
  /** The first of them the server has (listed by it, or allowed through its formatted twin); absent: missing. */
  found?: string;
  /** My work and Submit, Update and Delete need a tool; a missing required part is a warning, never a block. */
  required: boolean;
  /** Found only through its formatted twin, which the runtime's own tool list hides: ARIA reaches it only when it calls the server itself (a saved token, a key in the address, a local process). */
  directOnly?: true;
}

/** One file of the trackers folder. */
export interface TrackerConfigListing {
  id: string;
  /** Absent when the file doesn't load. */
  label?: string;
  file: string;
  /** The first 8 hex digits of SHA-256 of the canonical JSON; absent when the file doesn't load. */
  hash?: string;
  /** Why the file can't be used (its first lines), when it can't. */
  error?: string;
  /** The servers in your setup whose names this config matches. */
  suggestedServers: string[];
  /** The parts of a server's name it looks for (`servers.match`); absent when the file doesn't load. */
  serverMatch?: string[];
  /** Servers it matches that have the same address as another server of your setup, which ARIA keeps instead. */
  duplicateServers?: Array<{ server: string; keeps: string }>;
  /** The https link it was imported from with From link…, and its hash then, for Check link again (D85). */
  link?: { url: string; hash: string };
}

/**
 * Try it (docs/tracker-setup-plan.md): one read of a tracker part, and what ARIA made of the answer. `myWork`,
 * `taskDetails`, `registered`, `projects` and `test` call the config's read tools; `submit` only fills the create template
 * with a sample row and sends nothing.
 */
export type TrackerTryPart = "myWork" | "taskDetails" | "registered" | "projects" | "submit" | "test";

/** How a part went: read well, read with something to look at, didn't work, or wasn't tried (`note` says why). */
export type TrackerTryState = "ok" | "warning" | "failed" | "skipped";

/** One field a config names, and on how many of the items read it was found. */
export interface TrackerTryField {
  /** The config key that reads it (`tasks.fields.customerId`). */
  key: string;
  found: number;
  /** Found on none is a warning; false for fields often empty (a due date, a comment). */
  expected: boolean;
}

/** Items of an answer left out, for one reason. */
export interface TrackerTryDropped {
  count: number;
  /** In words: "have no ID that fits ids.task". */
  reason: string;
  /** The config key to look at. */
  key: string;
  /** What the first such item had there, as untrusted text, when it had something. */
  example?: string;
}

export interface TrackerTryStep {
  part: TrackerTryPart;
  state: TrackerTryState;
  /** The tool called (or, for `submit`, the tool that would be). */
  tool?: string;
  /** The arguments, as JSON text (for `submit`, what would be sent). */
  args?: string;
  /** The day a time-log read asked for. */
  date?: string;
  /** The items in the answer's lists, and how many were read. */
  items?: number;
  read?: number;
  /** Up to 3 of what was read, in a line each. */
  samples?: string[];
  fields?: TrackerTryField[];
  dropped?: TrackerTryDropped[];
  /** Why it was skipped or failed, or what else to know ("the same ID"). */
  note?: string;
  /** An answer ARIA couldn't read: its top-level keys, and its first 2,000 characters, as untrusted text. */
  keys?: string[];
  raw?: string;
}

export interface TrackerTryReport {
  /** The tracker's label and the server it was tried on. */
  label: string;
  server: string;
  at: number;
  state: Exclude<TrackerTryState, "skipped">;
  steps: TrackerTryStep[];
}

/** What a Try it is asked for: a config of the trackers folder (left out: the tracker in use) and a server (left out: its best). */
export type TrackerTryResult = TrackerTryReport | { error: string };

/** The watcher's last read of your tasks (Customize › Integrations, the doctor): how many, and what wasn't found. */
export interface TrackerReadSummary {
  at: number;
  /** Items in the answer, and the tasks read from them. */
  items: number;
  tasks: number;
  /** Items left out (no ID that fits, no title). */
  dropped: number;
  /** The config keys of fields found on none of the tasks, of those a task is expected to have. */
  missing: string[];
}

/** The task tracker in Customize › Integrations: the one in use, the configs in the trackers folder, and the tools each server has. */
export interface TrackerSetup {
  /** The tracker in use; absent when there is none. */
  active?: {
    id: string;
    label: string;
    /** The config's file name and hash; absent for a tracker the code handed the engine (`builtIn`: tests). */
    file?: string;
    hash?: string;
    builtIn?: true;
    /** The servers it reads from, in order of preference. */
    servers: string[];
    /** The servers were chosen in Customize (else the config's own `servers.match` finds them). */
    explicitServers: boolean;
  };
  /** Why the config the setting names isn't the one in use (it didn't load at start, or its file has gone wrong since). */
  error?: string;
  configs: TrackerConfigListing[];
  /** Per tracker server: which of the active config's tools it has. */
  tools: TrackerToolStatus[];
  /** Try it, run once on its own after Use (D86), for the tracker in use: while it runs, then its report. */
  afterUse?: { running: boolean; result?: TrackerTryResult };
}

/** What another tracker's data in the store comes to: what switching to a tracker with another id would leave dormant, or clear. */
export interface TrackerPurgeCounts {
  cachedTasks: number;
  /** Mapping rules that name a task of another tracker (a rule of minutes only isn't tracker data). */
  rules: number;
  /** Draft rows with a task of another tracker. */
  draftRowsWithTasks: number;
  /** Registered entries of another tracker: they stay as history whether it is kept or cleared. */
  registeredRows: number;
  /** Activities linked to a task of another tracker. */
  linkedActivities: number;
}

/** What choosing a task tracker would do (`previewTrackerChange`): why it is refused, or what it reaches. */
export interface TrackerChangePreview {
  /** Why the change would be refused now; absent when it can go ahead. */
  refusal?: string;
  /** The config's label; absent for no tracker. */
  label?: string;
  /** The config's tools on each server it would use. */
  tools: TrackerToolStatus[];
  /** The read tools ARIA would call without asking. */
  reads: string[];
  /** The write tools reserved for the Time view. */
  reserved: string[];
  /**
   * Set when the store holds another tracker's data and the choice is a tracker with another id: the question the
   * window asks, keep it or clear it. `from` is that tracker's id (empty when the data doesn't say whose it is) and `fromLabel`
   * what to call it. Choosing no tracker never asks.
   */
  purge?: { from: string; fromLabel: string; counts: TrackerPurgeCounts };
}

/** What importing a config file did. */
export type TrackerImportResult =
  | {
      status: "imported";
      id: string;
      label: string;
      file: string;
      hash: string;
      /** It took the place of a file with the same name. */
      replaced: boolean;
      /** The read tools ARIA calls without asking, and the write tools reserved for the Time view. */
      reads: string[];
      reserved: string[];
      /** More the window should say (e.g. the active config was reloaded, or couldn't be yet). */
      note?: string;
    }
  | { status: "invalid"; errors: string[] }
  | { status: "canceled" }
  | { status: "failed"; error: string };

/** A config the drafter wrote (D83), as plain code finished it: what Import would write, and what loading it said. */
export interface TrackerDraft {
  /** The config's text, as Import writes it to the trackers folder. */
  text: string;
  id: string;
  label: string;
  /** `<id>.json`. */
  file: string;
  hash: string;
  /** The read tools ARIA would call without asking, and the write tools reserved for the Time view. */
  reads: string[];
  reserved: string[];
  /** `info.urlTemplate`: the task links it makes, which the model wrote and nothing checked against the tracker. */
  taskLink: string;
}

export type TrackerDraftStatus = "drafting" | "ready" | "failed" | "imported" | "discarded";

/** The reads the drafting session made: how many, and the last one, with its answer's size once it has one. */
export interface TrackerDraftReads {
  count: number;
  /** The tool, without its server's prefix. */
  last: string;
  bytes?: number;
  failed?: boolean;
}

/** "14 reads, the last list_my_issues (33 KB)". */
export const draftReadsText = ({ count, last, bytes, failed }: TrackerDraftReads): string => {
  const size = failed ? "failed" : bytes === undefined ? "no answer yet" : bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`;
  return `${count} ${count === 1 ? "read" : "reads"}, the last ${last} (${size})`;
};

/** `/tracker new <server>` or Draft a config… (D83): a config drafted from a server's own answers, and Import or Discard. */
export interface TrackerDraftCardPayload {
  server: string;
  status: TrackerDraftStatus;
  revision: number;
  startedAt: number;
  endedAt?: number;
  /** What the session did: the drafts it proposed, how many of them loaded, and how many of those were tried. */
  attempts: { proposed: number; loaded: number; tried: number };
  reads?: TrackerDraftReads;
  /** The best draft that loaded, and its Try it report. */
  draft?: TrackerDraft;
  report?: TrackerTryReport;
  /** The loader's last errors, when no draft loaded. */
  errors?: string[];
  /** Why there is no draft to import (the session failed, ARIA closed, no draft loaded). */
  error?: string;
  /** What Import did. */
  imported?: { file: string; replaced: boolean; note?: string };
  /** Import found a file of that name in the trackers folder: Replace imports it over that one. */
  exists?: { file: string; existingHash?: string; active: boolean };
}

/**
 * From link… (D84): a config file read from an https link and checked as Import config… checks a picked file, before
 * Import. Nothing is in the trackers folder yet.
 */
export type TrackerLinkCheck =
  | {
      status: "ready";
      /** Import's handle on the text that was checked: Import writes that text, and doesn't read the link again. */
      token: string;
      /** The link as pasted, and where the file was read from (a GitHub file page's raw file, after redirects). */
      link: string;
      url: string;
      id: string;
      label: string;
      /** `<id>.json`. */
      file: string;
      /** The same hash the panel lists for a config: whoever publishes the file can give it with the link. */
      hash: string;
      /** The read tools ARIA would call without asking, and the write tools reserved for the Time view. */
      reads: string[];
      reserved: string[];
      /** The file, to read before Import (its steps go into the Timekeeper's instructions). */
      text: string;
      /** The trackers folder has a file of that name: its hash (when it loads), and whether it's the tracker in use. */
      exists?: { existingHash?: string; active: boolean };
    }
  | { status: "invalid"; link: string; url: string; errors: string[] }
  | { status: "failed"; error: string };
