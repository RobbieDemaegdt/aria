/**
 * The task tracker in Customize › Integrations, rendered from its state: the
 * panel (the tracker in use, the configs in the trackers folder, an import's result) and the "Use as task tracker"
 * choice (the config, its tools on the server, what ARIA would call), and the pure choices behind the buttons.
 * Fictional trackers only: Acme Tracker and Orbit Desk.
 */
import type { TrackerChangePreview, TrackerImportResult, TrackerLinkCheck, TrackerSetup, TrackerToolStatus, TrackerTryReport } from "@aria/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ImportResult, LinkImport, TrackerChoice, TrackerPanel, TryReport } from "../src/renderer/src/components/CustomizeTracker";
import {
  activeText,
  choiceFor,
  configsFor,
  droppedLines,
  duplicateNotes,
  errorLines,
  lastReadText,
  missingFields,
  missingRequired,
  nextStep,
  NO_TRACKER_TEXT,
  partState,
  purgeText,
  reportText,
  startConfig,
  stepSummary,
  tryHeadline,
  stopChoice,
} from "../src/renderer/src/trackerSetup";

const SERVER = "Acme Cloud";
const status = (part: TrackerToolStatus["part"], over: Partial<TrackerToolStatus> = {}): TrackerToolStatus => ({ server: SERVER, part, tools: [`${part}_tool`], required: false, ...over });

const setup = (over: Partial<TrackerSetup> = {}): TrackerSetup => ({
  active: { id: "acme", label: "Acme Tracker", file: "acme.json", hash: "3f2a9c1e", servers: [SERVER], explicitServers: false },
  configs: [
    { id: "acme", label: "Acme Tracker", file: "acme.json", hash: "3f2a9c1e", suggestedServers: [SERVER] },
    { id: "orbit", label: "Orbit Desk", file: "orbit.json", hash: "9b1d0c77", suggestedServers: ["Orbit Desk"] },
    { id: "broken", file: "broken.json", error: "the file isn't valid JSON: Unexpected token\nline two", suggestedServers: [] },
  ],
  tools: [],
  ...over,
});

const panel = (state: TrackerSetup | undefined, extra: { importing?: boolean; result?: TrackerImportResult } = {}) =>
  renderToStaticMarkup(<TrackerPanel setup={state} importing={extra.importing ?? false} result={extra.result} onImport={() => undefined} onOpenFolder={() => undefined} />);

describe("the Task tracker panel", () => {
  it("names the tracker in use, its servers, its file and hash, and lists the configs", () => {
    const html = panel(setup());
    expect(html).toContain('data-testid="tracker-active" data-tracker="acme">Acme Tracker, through Acme Cloud — acme.json (3f2a9c1e)<');
    expect(html).toContain('data-file="acme.json"');
    expect(html).toContain("Orbit Desk");
    expect(html).toContain("orbit.json (9b1d0c77)");
    // The one in use says so; the others don't.
    expect(html.match(/>In use</g)).toHaveLength(1);
    expect(html).toContain("</svg> Import config…</button>");
    expect(html).toContain("</svg> Open folder</button>");
    expect(html).not.toContain("data-testid=\"tracker-error\"");
  });

  it("shows a file that doesn't load with the first lines of what is wrong", () => {
    const html = panel(setup());
    expect(html).toContain("broken.json can&#x27;t be used:");
    expect(html).toContain("the file isn&#x27;t valid JSON: Unexpected token");
    expect(html).toContain("line two");
  });

  it("says when the config the setting names isn't the one in use", () => {
    const html = panel(setup({ error: "The task tracker config acme.json couldn't be loaded: tasks.myTasks: is missing." }));
    expect(html).toContain('data-testid="tracker-error"');
    expect(html).toContain("tasks.myTasks: is missing.");
  });

  it("says there is none, and what to do", () => {
    const html = panel(setup({ active: undefined }));
    expect(html).toContain(NO_TRACKER_TEXT);
    expect(html).toContain('data-tracker=""');
    expect(html).not.toContain(">In use<");
  });

  it("says when the folder has no config yet", () => {
    expect(panel(setup({ configs: [] }))).toContain('data-testid="tracker-no-configs"');
    // Before the state says, the panel doesn't claim there is none.
    expect(panel(undefined)).toContain("Task tracker");
    expect(panel(undefined)).not.toContain(NO_TRACKER_TEXT);
  });

  it("shows the import button busy", () => {
    const html = panel(setup(), { importing: true });
    expect(html).toMatch(/data-testid="tracker-import"[^>]*disabled=""/);
    expect(html).toContain("</svg> Importing…</button>");
  });
});

describe("what an import left", () => {
  const imported: TrackerImportResult = {
    status: "imported",
    id: "orbit",
    label: "Orbit Desk",
    file: "orbit.json",
    hash: "9b1d0c77",
    replaced: false,
    reads: ["list_orbit_hours", "get_orbit_desk"],
    reserved: ["file_orbit_hours", "amend_orbit_hours"],
  };
  const render = (result: TrackerImportResult) => renderToStaticMarkup(<ImportResult result={result} />);

  it("says what was imported, the reads ARIA makes without asking, the reserved writes, and that a config is trusted like a plugin", () => {
    const html = render(imported);
    expect(html).toContain("Imported Orbit Desk as");
    expect(html).toContain("orbit.json");
    expect(html).toContain("(9b1d0c77)");
    expect(html).toContain("list_orbit_hours, get_orbit_desk");
    expect(html).toContain("file_orbit_hours, amend_orbit_hours");
    expect(html).toContain("trusted like a plugin");
    expect(html).not.toContain("in place of the file");
  });

  it("says it took the place of a file, and what the engine added", () => {
    const html = render({ ...imported, replaced: true, note: "orbit.json had changed, so the new version is in use." });
    expect(html).toContain("in place of the file that was there");
    expect(html).toContain("so the new version is in use.");
  });

  it("names what is wrong with a file that isn't a config, or couldn't be read", () => {
    const bad = render({ status: "invalid", errors: ["id: has characters that aren't allowed", "label: is missing"] });
    expect(bad).toContain('data-status="invalid"');
    expect(bad).toContain("label: is missing");
    expect(render({ status: "failed", error: "ARIA couldn't read that file." })).toContain("ARIA couldn&#x27;t read that file.");
    expect(renderToStaticMarkup(<ImportResult result={{ status: "canceled" }} />)).toBe("");
  });
});

describe("the Use as task tracker choice", () => {
  const preview = (over: Partial<TrackerChangePreview> = {}): TrackerChangePreview => ({
    label: "Acme Tracker",
    tools: [
      status("myWork", { tools: ["list_my_issues"], found: "list_my_issues", required: true }),
      status("taskDetails", { tools: ["get_issues"], found: "get_issues" }),
      status("submit", { tools: ["add_worklogs"], required: true }),
      status("delete", { tools: ["delete_worklogs"], found: "delete_worklogs_raw", required: true, directOnly: true }),
      status("test", { tools: ["get_current_user"] }),
      // Another server's parts aren't this card's.
      { server: "Orbit Desk", part: "myWork", tools: ["list_orbit_hours"], found: "list_orbit_hours", required: true },
    ],
    reads: ["list_my_issues", "get_issues"],
    reserved: ["add_worklogs", "delete_worklogs"],
    ...over,
  });
  const render = (extra: Partial<Parameters<typeof TrackerChoice>[0]> = {}) =>
    renderToStaticMarkup(
      <TrackerChoice
        server={SERVER}
        setup={setup()}
        configId="acme"
        preview={preview()}
        checking={false}
        error={null}
        using={false}
        onConfig={() => undefined}
        onUse={() => undefined}
        onCancel={() => undefined}
        {...extra}
      />,
    );

  it("lists the configs that load, the ones that suit the server first, and the tools it has and lacks", () => {
    const html = render();
    expect(html).toContain("Use Acme Cloud as task tracker");
    expect(html).toContain("Acme Tracker — acme.json (3f2a9c1e) — suggested");
    expect(html).toContain("Orbit Desk — orbit.json (9b1d0c77)</option>");
    expect(html).not.toContain("broken.json");
    expect(html.indexOf("Acme Tracker — acme.json")).toBeLessThan(html.indexOf("Orbit Desk — orbit.json"));
    expect(html).toMatch(/data-part="myWork" data-state="found"/);
    expect(html).toMatch(/data-part="submit" data-state="missing"/);
    expect(html).toMatch(/data-part="delete" data-state="direct-only"/);
    expect(html).toMatch(/data-part="test" data-state="missing"/);
    expect(html).toContain("add_worklogs</span> isn&#x27;t on this server (needed)");
    expect(html).toContain("get_current_user</span> isn&#x27;t on this server (optional)");
    expect(html).toContain("reachable only with direct access");
    // Only this server's parts.
    expect(html).not.toContain("list_orbit_hours");
  });

  it("warns, without blocking, about a required part the server lacks, and says what ARIA would call and reserve", () => {
    const html = render();
    expect(html).toContain("Acme Cloud doesn&#x27;t have the tools for Submit, so they won&#x27;t work. You can still use it.");
    expect(html).toContain("ARIA reads with these tools without asking: <span class=\"font-mono\">list_my_issues, get_issues</span>");
    expect(html).toContain("These writes are reserved for the Time view: <span class=\"font-mono\">add_worklogs, delete_worklogs</span>");
    expect(html).not.toMatch(/data-testid="tracker-dialog-use"[^>]*disabled=""/);
  });

  it("shows a refusal and leaves Use off", () => {
    const html = render({ preview: { refusal: "Wait until the timesheet is done.", tools: [], reads: [], reserved: [] } });
    expect(html).toContain("Wait until the timesheet is done.");
    expect(html).not.toContain("data-testid=\"tracker-dialog-parts\"");
    expect(html).toMatch(/data-testid="tracker-dialog-use"[^>]*disabled=""/);
  });

  it("leaves Use off while it checks and while it uses it, and shows an error", () => {
    expect(render({ preview: undefined, checking: true })).toContain("Checking its tools on Acme Cloud…");
    expect(render({ preview: undefined, checking: true })).toMatch(/data-testid="tracker-dialog-use"[^>]*disabled=""/);
    expect(render({ using: true })).toMatch(/data-testid="tracker-dialog-use"[^>]*disabled=""[^>]*>Using…/);
    expect(render({ error: "ARIA is still starting." })).toContain("ARIA is still starting.");
  });

  it("says there is no config to pick when none loads", () => {
    const html = render({ setup: setup({ configs: [{ id: "broken", file: "broken.json", error: "the file isn't valid JSON", suggestedServers: [] }] }), configId: undefined, preview: undefined });
    expect(html).toContain('data-testid="tracker-dialog-no-configs"');
    expect(html).not.toContain("<select");
    expect(html).toMatch(/data-testid="tracker-dialog-use"[^>]*disabled=""/);
  });
});

describe("the choices behind the buttons", () => {
  it("says the tracker in use in words", () => {
    expect(activeText(setup().active)).toBe("Acme Tracker, through Acme Cloud — acme.json (3f2a9c1e)");
    expect(activeText({ id: "acme", label: "Acme Tracker", builtIn: true, servers: ["Acme Cloud", "Acme Mirror"], explicitServers: true })).toBe("Acme Tracker, through Acme Cloud and Acme Mirror — built in");
    expect(activeText({ id: "acme", label: "Acme Tracker", file: "acme.json", hash: "3f2a9c1e", servers: [], explicitServers: false })).toBe("Acme Tracker, with no server of yours yet (use one below) — acme.json (3f2a9c1e)");
    expect(activeText(undefined)).toBe(NO_TRACKER_TEXT);
  });

  it("cuts an error to its first lines", () => {
    expect(errorLines("a\nb\nc")).toEqual(["a", "b", "c"]);
    expect(errorLines("1\n2\n3\n4\n5\n6")).toEqual(["1", "2", "3", "4", "… and 2 more"]);
  });

  it("tells found, direct only and missing, and which required parts are missing", () => {
    expect(partState({ found: "a" })).toBe("found");
    expect(partState({ found: "a", directOnly: true })).toBe("direct-only");
    expect(partState({})).toBe("missing");
    expect(missingRequired([status("myWork", { required: true, found: "x" }), status("submit", { required: true }), status("delete", { required: true }), status("test")])).toEqual(["Submit", "Delete"]);
  });

  it("offers the configs that load, those whose names suit the server first, and starts on the one in use unless another suits the server", () => {
    expect(configsFor(setup().configs, "Orbit Desk").map((c) => c.id)).toEqual(["orbit", "acme"]);
    expect(configsFor(setup().configs, SERVER).map((c) => c.id)).toEqual(["acme", "orbit"]);
    // The config in use suits this server, or nothing else does (a second server of the same tracker): it.
    expect(startConfig(setup(), SERVER)).toBe("acme");
    expect(startConfig(setup(), "Other Server")).toBe("acme");
    // Another config suits this server and the one in use doesn't: that one.
    expect(startConfig(setup(), "Orbit Desk")).toBe("orbit");
    expect(startConfig(setup({ active: undefined }), "Orbit Desk")).toBe("orbit");
    expect(startConfig(setup({ configs: [] }), SERVER)).toBeUndefined();
  });

  it("names the servers of a choice: those of the same config in use, then this one, the first chosen preferred", () => {
    expect(choiceFor(setup(), "acme", "Acme Mirror")).toEqual({ config: "acme", servers: [SERVER, "Acme Mirror"] });
    expect(choiceFor(setup(), "orbit", "Orbit Desk")).toEqual({ config: "orbit", servers: ["Orbit Desk"] });
    expect(choiceFor(setup({ active: undefined }), "acme", SERVER)).toEqual({ config: "acme", servers: [SERVER] });
    // The built-in tracker's servers aren't a config's.
    expect(choiceFor(setup({ active: { id: "acme", label: "Acme Tracker", builtIn: true, servers: ["Elsewhere"], explicitServers: false } }), "acme", SERVER)).toEqual({ config: "acme", servers: [SERVER] });
  });

  it("makes Stop using the tracker without that server, or no tracker when it was the last", () => {
    const two = setup({ active: { id: "acme", label: "Acme Tracker", file: "acme.json", hash: "3f2a9c1e", servers: [SERVER, "Acme Mirror"], explicitServers: true } });
    expect(stopChoice(two, SERVER)).toEqual({ config: "acme", servers: ["Acme Mirror"] });
    expect(stopChoice(setup(), SERVER)).toEqual({ config: null });
    expect(stopChoice(setup({ active: undefined }), SERVER)).toEqual({ config: null });
    const builtIn = setup({ active: { id: "acme", label: "Acme Tracker", builtIn: true, servers: [SERVER, "Acme Mirror"], explicitServers: false } });
    expect(stopChoice(builtIn, SERVER)).toEqual({ servers: ["Acme Mirror"] });
  });
});

describe("the question about another tracker's data", () => {
  const purge = (counts: Partial<NonNullable<TrackerChangePreview["purge"]>["counts"]> = {}): NonNullable<TrackerChangePreview["purge"]> => ({
    from: "orbit",
    fromLabel: "Orbit Desk",
    counts: { cachedTasks: 42, rules: 6, draftRowsWithTasks: 3, registeredRows: 2, linkedActivities: 0, ...counts },
  });
  const render = (preview: TrackerChangePreview, extra: Partial<Parameters<typeof TrackerChoice>[0]> = {}) =>
    renderToStaticMarkup(
      <TrackerChoice
        server={SERVER}
        setup={setup()}
        configId="acme"
        preview={preview}
        checking={false}
        error={null}
        using={false}
        onConfig={() => undefined}
        onUse={() => undefined}
        onCancel={() => undefined}
        {...extra}
      />,
    );
  const base: TrackerChangePreview = { label: "Acme Tracker", tools: [], reads: [], reserved: [] };

  it("says what there is, whose it is, what keeping and clearing mean, and that registered entries stay as history", () => {
    expect(purgeText(purge())).toBe(
      "ARIA has 42 cached tasks, 6 rules and 3 draft rows with tasks from Orbit Desk. Keep them (used again if you switch back) or clear them? Registered entries stay as history either way.",
    );
    expect(purgeText(purge({ cachedTasks: 1, rules: 0, draftRowsWithTasks: 0, linkedActivities: 2 }))).toBe(
      "ARIA has 1 cached task and 2 activities linked to tasks from Orbit Desk. Keep them (used again if you switch back) or clear them? Registered entries stay as history either way.",
    );
    expect(purgeText(purge({ cachedTasks: 1, rules: 0, draftRowsWithTasks: 0 }))).toContain("ARIA has 1 cached task from Orbit Desk.");
    expect(purgeText(purge({ cachedTasks: 0, rules: 1, draftRowsWithTasks: 0 }))).toContain("ARIA has 1 rule from Orbit Desk.");
  });

  it("is in the dialog only when the preview asks, with keep chosen unless clear is", () => {
    const without = render(base);
    expect(without).not.toContain("tracker-dialog-purge");
    const kept = render({ ...base, purge: purge() });
    expect(kept).toContain('data-testid="tracker-dialog-purge"');
    expect(kept).toContain("ARIA has 42 cached tasks, 6 rules and 3 draft rows with tasks from Orbit Desk.");
    expect(kept).toMatch(/data-testid="tracker-dialog-purge-keep"[^>]*checked=""/);
    expect(kept).not.toMatch(/data-testid="tracker-dialog-purge-clear"[^>]*checked=""/);
    expect(kept).toContain("Clear them (ARIA copies its database first, and doesn&#x27;t clear anything if it can&#x27;t)");
    const cleared = render({ ...base, purge: purge() }, { purge: "clear" });
    expect(cleared).toMatch(/data-testid="tracker-dialog-purge-clear"[^>]*checked=""/);
    expect(cleared).not.toMatch(/data-testid="tracker-dialog-purge-keep"[^>]*checked=""/);
    // Use stays possible: the question has a default answer.
    expect(kept).not.toMatch(/data-testid="tracker-dialog-use"[^>]*disabled=""/);
  });

  it("isn't asked with a refusal in its place", () => {
    const html = render({ ...base, refusal: "Wait until the timesheet is done.", purge: purge() });
    expect(html).toContain("Wait until the timesheet is done.");
    expect(html).not.toContain("tracker-dialog-purge");
  });
});

describe("the next step, the last read and Try it (D82)", () => {
  const none = (configs: TrackerSetup["configs"]) => setup({ active: undefined, configs });
  const acmeListing = { id: "acme", label: "Acme Tracker", file: "acme.json", hash: "3f2a9c1e", suggestedServers: [SERVER], serverMatch: ["acme"] };

  it("offers Use it for a config that matches a server of yours, with no tracker in use", () => {
    const step = nextStep(none([acmeListing]));
    expect(step).toEqual({ kind: "use", config: "acme", server: SERVER, text: "Not in use yet. Acme Tracker (acme.json) matches Acme Cloud." });
    const html = renderToStaticMarkup(
      <TrackerPanel setup={none([acmeListing])} importing={false} result={undefined} onImport={() => undefined} onOpenFolder={() => undefined} onUse={() => undefined} />,
    );
    expect(html).toContain('data-testid="tracker-next" data-kind="use"');
    expect(html).toContain('data-testid="tracker-next-use"');
    // With a tracker in use there is no next step.
    expect(nextStep(setup())).toBeUndefined();
  });

  it("says what a config looks for when no server matches, and why a server with another's address is left out", () => {
    const lonely = { ...acmeListing, suggestedServers: [], serverMatch: ["acme", "acme-cloud"], duplicateServers: [{ server: "Acme API", keeps: "Acme Cloud" }] };
    expect(nextStep(none([lonely]))?.text).toBe(
      'Not in use yet. No server of your setup matches Acme Tracker: its config looks for "acme" or "acme-cloud" in a server\'s name. Use as task tracker on a server below picks one by hand.',
    );
    expect(nextStep(none([{ ...lonely, serverMatch: [] }]))?.text).toContain("its config names nothing to look for in a server's name (servers.match)");
    expect(duplicateNotes(none([lonely]))).toEqual(["Acme API has the same address as Acme Cloud, so ARIA leaves it out and uses Acme Cloud."]);
    expect(nextStep(none([]))).toBeUndefined();
  });

  it("shows the last read under the tracker in use, as a warning when items were left out or a field found on none", () => {
    const read = { at: Date.UTC(2026, 10, 30, 9, 42), items: 4, tasks: 3, dropped: 0, missing: [] as string[] };
    expect(lastReadText(read, SERVER)).toEqual({ state: "ok", text: expect.stringMatching(/^Last read at .+ from Acme Cloud: 3 tasks\.$/) });
    const warn = lastReadText({ ...read, dropped: 1, missing: ["tasks.fields.status"] }, SERVER);
    expect(warn.state).toBe("warning");
    expect(warn.text).toMatch(/: 3 tasks; 1 of 4 items left out; nothing found at tasks\.fields\.status\. Try it shows why\.$/);
    const html = renderToStaticMarkup(
      <TrackerPanel
        setup={setup()}
        importing={false}
        result={undefined}
        watcher={{ status: "ok", server: SERVER, tasks: [], read }}
        onImport={() => undefined}
        onOpenFolder={() => undefined}
        onTry={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="tracker-last-read" data-state="ok"');
    expect(html).toContain('data-testid="tracker-try"');
  });

  const report: TrackerTryReport = {
    label: "Acme Tracker",
    server: SERVER,
    at: Date.UTC(2026, 10, 30, 10, 0),
    state: "warning",
    steps: [
      {
        part: "myWork",
        state: "warning",
        tool: "list_my_issues",
        args: "{}",
        items: 3,
        read: 2,
        samples: ["ACME-1 · Fix login · In progress"],
        fields: [
          { key: "tasks.fields.status", found: 2, expected: true },
          { key: "tasks.fields.customerName", found: 0, expected: true },
          { key: "tasks.fields.dueDate", found: 0, expected: false },
        ],
        dropped: [{ count: 1, reason: "have an ID that doesn't fit ids.task", key: "ids.task", example: "nope" }],
      },
      { part: "registered", state: "ok", tool: "list_worklogs", items: 0, read: 0, date: "2026-11-30", note: "Nothing is registered on 2026-11-30 or 2026-11-27." },
      { part: "submit", state: "ok", tool: "add_worklogs", args: '{"worklogs":[]}', note: "Not sent." },
      { part: "test", state: "failed", tool: "get_current_user", note: "get_current_user is set to Ask or Never for ARIA." },
    ],
  };

  it("draws a report a step a line: what it read, a sample, what it left out with the key to check, and fields found on none", () => {
    const html = renderToStaticMarkup(<TryReport result={report} />);
    expect(html).toContain('data-testid="tracker-try-report" data-state="warning"');
    expect(html).toContain('data-testid="tracker-try-step" data-part="myWork" data-state="warning"');
    expect(html).toContain("read 2 of 3 items");
    expect(html).toContain("ACME-1 · Fix login · In progress");
    expect(html).toContain("Left out: 1 have an ID that doesn&#x27;t fit ids.task (such as &quot;nope&quot;): check ids.task.");
    expect(html).toContain("tasks.fields.customerName</span>");
    // A field that is often empty is no warning.
    expect(html).not.toContain("tasks.fields.dueDate</span>");
    expect(html).toContain("Submit (not sent)");
    expect(html).toContain('data-testid="tracker-try-text"');
    expect(renderToStaticMarkup(<TryReport result={{ error: "Try it is already running." }} />)).toContain('data-state="error"');
    // A draft is named after its server (D83): the server is named once.
    expect(tryHeadline({ ...report, label: SERVER, state: "ok" })).toBe("ARIA read everything it tried with Acme Cloud.");
  });

  it("gives the report as text to pass on, with every step, sample, left-out item and field count", () => {
    const text = reportText(report);
    expect(text.split("\n")[0]).toBe("Try it: Acme Tracker on Acme Cloud, 2026-11-30T10:00:00.000Z (warning)");
    expect(text).toContain("My work: warning (list_my_issues {})");
    expect(text).toContain("  - ACME-1 · Fix login · In progress");
    expect(text).toContain('  Left out: 1 have an ID that doesn\'t fit ids.task (such as "nope"): check ids.task.');
    expect(text).toContain("  tasks.fields.dueDate: found on 0 (often empty)");
    expect(text).toContain("Connection test: failed (get_current_user)");
    expect(stepSummary(report.steps[1]!)).toBe("Nothing is registered on 2026-11-30 or 2026-11-27.");
    expect(stepSummary(report.steps[0]!)).toBe("read 2 of 3 items");
    expect(droppedLines(report.steps[0]!)).toHaveLength(1);
    expect(missingFields(report.steps[0]!)).toEqual(["tasks.fields.customerName"]);
  });

  it("shows Try it after Use in the panel: while it runs (Try it off), then its report; the panel's own Try it is newer", () => {
    const html = (state: TrackerSetup, tryResult?: TrackerTryReport) =>
      renderToStaticMarkup(
        <TrackerPanel setup={state} importing={false} result={undefined} tryResult={tryResult} onImport={() => undefined} onOpenFolder={() => undefined} onTry={() => undefined} />,
      );
    const running = html(setup({ afterUse: { running: true } }));
    expect(running).toContain('data-testid="tracker-after-use" data-state="running"');
    expect(running).toContain("Trying it once after Use…");
    expect(running).toMatch(/data-testid="tracker-try"[^>]*disabled=""/);
    const done = html(setup({ afterUse: { running: false, result: report } }));
    expect(done).toContain('data-testid="tracker-after-use" data-state="done"');
    expect(done).toContain("ARIA tried it once after Use:");
    expect(done).toContain('data-testid="tracker-try-report" data-state="warning"');
    expect(done).not.toMatch(/data-testid="tracker-try"[^>]*disabled=""/);
    const tried = html(setup({ afterUse: { running: false, result: report } }), { ...report, state: "ok" });
    expect(tried).not.toContain('data-testid="tracker-after-use"');
    expect(tried).toContain('data-testid="tracker-try-report" data-state="ok"');
    // No tracker in use: no report.
    expect(html(setup({ active: undefined, afterUse: { running: true } }))).not.toContain('data-testid="tracker-after-use"');
  });

  it("puts Try it beside Use in the dialog, off while Use is, and shows its report there", () => {
    const choice = (preview: TrackerChangePreview, tryResult?: TrackerTryReport) =>
      renderToStaticMarkup(
        <TrackerChoice
          server={SERVER}
          setup={setup()}
          configId="acme"
          preview={preview}
          checking={false}
          error={null}
          using={false}
          tryResult={tryResult}
          onConfig={() => undefined}
          onUse={() => undefined}
          onTry={() => undefined}
          onCancel={() => undefined}
        />,
      );
    const html = choice({ label: "Acme Tracker", tools: [], reads: [], reserved: [] }, report);
    expect(html).toMatch(/data-testid="tracker-try"(?![^>]*disabled="")/);
    expect(html).toContain('data-testid="tracker-try-report"');
    expect(choice({ label: "Acme Tracker", tools: [], reads: [], reserved: [], refusal: "Wait." })).toMatch(/data-testid="tracker-try"[^>]*disabled=""/);
  });
});

describe("From link…", () => {
  const LINK = "https://configs.example.com/trackers/orbit.json";
  const ready = (over: Partial<Extract<TrackerLinkCheck, { status: "ready" }>> = {}): TrackerLinkCheck => ({
    status: "ready",
    token: "a".repeat(24),
    link: LINK,
    url: LINK,
    id: "orbit",
    label: "Orbit Desk",
    file: "orbit.json",
    hash: "9b1d0c77",
    reads: ["list_my_issues"],
    reserved: ["file_orbit_hours"],
    text: '{ "schema": 1, "id": "orbit" }',
    ...over,
  });
  const view = (check: TrackerLinkCheck | undefined, extra: { checking?: boolean; url?: string } = {}) =>
    renderToStaticMarkup(
      <LinkImport
        url={extra.url ?? LINK}
        checking={extra.checking ?? false}
        importing={false}
        check={check}
        onUrl={() => undefined}
        onCheck={() => undefined}
        onImport={() => undefined}
        onCancel={() => undefined}
      />,
    );

  it("is a button in the panel when it can open, and nothing else until it does", () => {
    const html = renderToStaticMarkup(
      <TrackerPanel setup={setup()} importing={false} result={undefined} onImport={() => undefined} onOpenFolder={() => undefined} onLink={() => undefined} />,
    );
    expect(html).toContain("</svg> From link…</button>");
    expect(html).not.toContain('data-testid="tracker-link"');
    expect(panel(setup())).not.toContain("From link…");
  });

  it("asks for the link and says what Check does; Check waits for a link", () => {
    const html = view(undefined, { url: " " });
    expect(html).toContain('data-testid="tracker-link-url"');
    expect(html).toMatch(/data-testid="tracker-link-check"[^>]*disabled/);
    expect(html).toContain("no sign-in and no cookies (https only)");
    expect(html).toContain("Nothing goes into the trackers folder");
    expect(html).not.toContain('data-testid="tracker-link-result"');
    expect(view(undefined, { checking: true })).toContain(">Checking…</button>");
  });

  it("shows a config that checked: its name, file, hash and source, what it reaches, the file, and Import", () => {
    const html = view(ready({ url: "https://raw.example.net/orbit.json" }));
    expect(html).toContain('data-status="ready"');
    expect(html).toContain("Orbit Desk");
    expect(html).toContain('data-testid="tracker-link-hash">9b1d0c77<');
    expect(html).toContain("Read from <span class=\"font-mono\">https://raw.example.net/orbit.json</span>");
    expect(html).toContain("it should be 9b1d0c77");
    expect(html).toContain("list_my_issues");
    expect(html).toContain("file_orbit_hours");
    expect(html).toContain("import only files you trust");
    expect(html).toContain('data-testid="tracker-link-text"');
    expect(html).toMatch(/data-testid="tracker-link-import"[^>]*>Import</);
    expect(html).not.toContain("tracker-link-replace");
  });

  it("offers Replace when the trackers folder has a file of that name, and says whether it's the same or in use", () => {
    const other = view(ready({ exists: { existingHash: "11112222", active: true } }));
    expect(other).toContain("orbit.json is in the trackers folder already (11112222), and it is the tracker in use. Replace puts this one in its place.");
    expect(other).toMatch(/data-testid="tracker-link-replace"[^>]*>Replace</);
    expect(other).not.toContain("tracker-link-import");
    // The same config: nothing newer, so nothing to click.
    const same = view(ready({ exists: { existingHash: "9b1d0c77", active: false } }));
    expect(same).toContain("orbit.json in the trackers folder is this same config: there is nothing newer to import.");
    expect(same).not.toContain("tracker-link-replace");
    expect(same).not.toContain("tracker-link-import");
  });

  it("names the link a config was imported from on its row, with Check link again, and says when the file changed since", () => {
    const linked = setup({
      configs: [
        { id: "orbit", label: "Orbit Desk", file: "orbit.json", hash: "9b1d0c77", suggestedServers: [], link: { url: LINK, hash: "9b1d0c77" } },
        { id: "comet", label: "Comet Board", file: "comet.json", hash: "22223333", suggestedServers: [], link: { url: "https://configs.example.com/comet.json", hash: "11112222" } },
        { id: "broken", file: "broken.json", error: "timeLogs: required", suggestedServers: [], link: { url: "https://configs.example.com/broken.json", hash: "44445555" } },
        { id: "acme", label: "Acme Tracker", file: "acme.json", hash: "3f2a9c1e", suggestedServers: [] },
      ],
    });
    const html = renderToStaticMarkup(
      <TrackerPanel setup={linked} importing={false} result={undefined} onImport={() => undefined} onOpenFolder={() => undefined} onRecheck={() => undefined} />,
    );
    expect(html.match(/data-testid="tracker-config-link"/g)).toHaveLength(3);
    expect(html.match(/<\/svg> Check link again<\/button>/g)).toHaveLength(3);
    expect(html).toContain(`From <span class="font-mono">${LINK}</span>`);
    expect(html).toContain('data-changed="false"');
    expect(html).toContain(" (changed here since it was imported as 11112222)");
    // A file that doesn't load can still be checked again at its link (a fixed version may be there).
    expect(html).toContain("https://configs.example.com/broken.json");
    // Without the button's handler, the line is there and the button isn't.
    expect(panel(linked)).toContain('data-testid="tracker-config-link"');
    expect(panel(linked)).not.toContain("Check link again");
  });

  it("names what is wrong with a file that isn't a config, and why a link couldn't be read", () => {
    const invalid = view({ status: "invalid", link: LINK, url: LINK, errors: ["timeLogs: required", "tasks.myTasks: required"] });
    expect(invalid).toContain('data-status="invalid"');
    expect(invalid).toContain("timeLogs: required");
    expect(invalid).toContain("tasks.myTasks: required");
    expect(invalid).not.toContain("tracker-link-import");
    const failed = view({ status: "failed", error: "ARIA imports a config only from an https:// link." });
    expect(failed).toContain('data-status="failed"');
    expect(failed).toContain("only from an https:// link");
  });
});
