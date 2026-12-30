import type { MyWorkTrackerState, TrackerChangePreview, TrackerImportResult, TrackerLinkCheck, TrackerSetup, TrackerTryResult, TrackerTryStep } from "@aria/protocol";
import { FlaskConical, FolderOpen, Link2, TriangleAlert, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAria } from "../store";
import { isServer, onThePc } from "../pc";
import { WhereItIs } from "./Copyable";
import { useBackLayer } from "../phone";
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
  PART_NAMES,
  partState,
  purgeText,
  reportText,
  serverParts,
  startConfig,
  stepSummary,
  TRY_PART_NAMES,
  tryHeadline,
} from "../trackerSetup";

const button = "inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-xs text-muted hover:border-accent hover:text-fg disabled:opacity-40";
const field = "rounded-md border border-line bg-canvas px-2 py-1 text-xs outline-none focus:border-accent";

/** What an import left: the config's name and file, what ARIA calls on its own, and a word about trusting the file. */
export function ImportResult({ result }: { result: TrackerImportResult }) {
  if (result.status === "canceled") return null;
  if (result.status === "invalid") {
    return (
      <div className="space-y-0.5 text-xs text-bad" data-testid="tracker-import-result" data-status="invalid">
        <div>That file wasn't imported: it isn't a task tracker config ARIA can use.</div>
        {result.errors.map((line) => (
          <div key={line} className="whitespace-pre-wrap font-mono text-[11px]">
            {line}
          </div>
        ))}
      </div>
    );
  }
  if (result.status === "failed") {
    return (
      <div className="text-xs text-bad" data-testid="tracker-import-result" data-status="failed">
        {result.error}
      </div>
    );
  }
  return (
    <div className="space-y-1 text-xs" data-testid="tracker-import-result" data-status="imported">
      <div className="text-ok">
        Imported {result.label} as <span className="font-mono">{result.file}</span> ({result.hash}){result.replaced ? ", in place of the file that was there" : ""}.
        {result.note ? ` ${result.note}` : ""}
      </div>
      <Reaches reads={result.reads} reserved={result.reserved} />
      <div className="text-muted">A config is trusted like a plugin: its steps go into the Timekeeper's instructions, so import only files you trust.</div>
    </div>
  );
}

/** What From link… read and checked (D84): the config, its hash and where it came from, what it reaches, the file, and Import. */
function LinkCheckResult({ check, importing, onImport }: { check: TrackerLinkCheck; importing: boolean; onImport: (replace: boolean) => void }) {
  if (check.status === "failed") {
    return (
      <div className="text-bad" data-testid="tracker-link-result" data-status="failed">
        {check.error}
      </div>
    );
  }
  if (check.status === "invalid") {
    return (
      <div className="space-y-0.5 text-bad" data-testid="tracker-link-result" data-status="invalid">
        <div className="wrap-anywhere">
          The file at <span className="font-mono">{check.url}</span> isn&apos;t a task tracker config ARIA can use:
        </div>
        {check.errors.map((line) => (
          <div key={line} className="whitespace-pre-wrap font-mono text-[11px]">
            {line}
          </div>
        ))}
      </div>
    );
  }
  const exists = check.exists;
  const same = exists?.existingHash === check.hash;
  return (
    <div className="space-y-1" data-testid="tracker-link-result" data-status="ready">
      <div>
        <span className="font-medium">{check.label}</span>, as <span className="font-mono">{check.file}</span> (
        <span className="font-mono" data-testid="tracker-link-hash">
          {check.hash}
        </span>
        )
      </div>
      <div className="wrap-anywhere text-muted" data-testid="tracker-link-source">
        Read from <span className="font-mono">{check.url}</span>. When whoever shares the file gives its hash, it should be {check.hash}.
      </div>
      <Reaches reads={check.reads} reserved={check.reserved} />
      <div className="text-muted">A config is trusted like a plugin: its steps go into the Timekeeper's instructions, so import only files you trust. Read it first:</div>
      <details>
        <summary className="cursor-pointer text-muted">The file</summary>
        <textarea readOnly data-testid="tracker-link-text" className={`${field} mt-1 h-48 w-full font-mono text-[11px]`} value={check.text} onFocus={(e) => e.currentTarget.select()} />
      </details>
      {exists && (
        <div className={same ? "text-ok" : "text-warn"} data-testid="tracker-link-exists" data-same={same ? "true" : "false"}>
          {same
            ? `${check.file} in the trackers folder is this same config: there is nothing newer to import.`
            : `${check.file} is in the trackers folder already${exists.existingHash ? ` (${exists.existingHash})` : ""}${exists.active ? ", and it is the tracker in use" : ""}. Replace puts this one in its place.`}
        </div>
      )}
      {!same && (
        <button data-testid={exists ? "tracker-link-replace" : "tracker-link-import"} className={button} disabled={importing} onClick={() => onImport(exists !== undefined)}>
          {importing ? "Importing…" : exists ? "Replace" : "Import"}
        </button>
      )}
    </div>
  );
}

/** From link… (D84): the link, Check, and what the check found. */
export function LinkImport({
  url,
  checking,
  importing,
  check,
  onUrl,
  onCheck,
  onImport,
  onCancel,
}: {
  url: string;
  checking: boolean;
  importing: boolean;
  check: TrackerLinkCheck | undefined;
  onUrl: (url: string) => void;
  onCheck: () => void;
  onImport: (replace: boolean) => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-1.5 rounded border border-line p-2 text-xs" data-testid="tracker-link">
      <form
        className="flex flex-wrap items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          onCheck();
        }}
      >
        <input
          data-testid="tracker-link-url"
          aria-label="The config file's link"
          className={`${field} min-w-0 flex-1 font-mono`}
          placeholder="https://…/tracker.json"
          spellCheck={false}
          value={url}
          onChange={(e) => onUrl(e.target.value)}
        />
        <button type="submit" data-testid="tracker-link-check" className={button} disabled={checking || !url.trim()}>
          {checking ? "Checking…" : "Check"}
        </button>
        <button type="button" data-testid="tracker-link-cancel" className={button} onClick={onCancel}>
          Cancel
        </button>
      </form>
      <div className="text-muted">
        ARIA reads the file with no sign-in and no cookies (https only), and checks it as Import config… does. Nothing goes into the trackers folder
        before Import.
      </div>
      {check && <LinkCheckResult check={check} importing={importing} onImport={onImport} />}
    </div>
  );
}

/** Check link again (D85): where a config was imported from, whether its file changed here since, and the button. */
function ConfigLinkLine({ link, hash, onRecheck }: { link: { url: string; hash: string }; hash: string | undefined; onRecheck: ((url: string) => void) | undefined }) {
  const changed = hash !== undefined && hash !== link.hash;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted" data-testid="tracker-config-link" data-changed={changed ? "true" : "false"}>
      <span className="wrap-anywhere">
        From <span className="font-mono">{link.url}</span>
        {changed ? ` (changed here since it was imported as ${link.hash})` : ""}
      </span>
      {onRecheck && (
        <button
          data-testid="tracker-config-recheck"
          className={button}
          title="Reads the link again and checks its file, to see whether a newer version is published there; nothing changes before you click Replace"
          onClick={() => onRecheck(link.url)}
        >
          <Link2 className="h-3 w-3" /> Check link again
        </button>
      )}
    </div>
  );
}

/** What a config's tools do: the reads ARIA makes without asking, and the writes only the Time view makes. */
function Reaches({ reads, reserved }: { reads: readonly string[]; reserved: readonly string[] }) {
  return (
    <>
      {reads.length > 0 && (
        <div className="text-muted" data-testid="tracker-reads">
          ARIA reads with these tools without asking: <span className="font-mono">{reads.join(", ")}</span>.
        </div>
      )}
      {reserved.length > 0 && (
        <div className="text-muted" data-testid="tracker-reserved">
          These writes are reserved for the Time view: <span className="font-mono">{reserved.join(", ")}</span>.
        </div>
      )}
    </>
  );
}

const STATE_CLASS: Record<TrackerTryStep["state"] | "error", string> = { ok: "text-ok", warning: "text-warn", failed: "text-bad", skipped: "text-muted", error: "text-bad" };
const STATE_WORD: Record<TrackerTryStep["state"], string> = { ok: "OK", warning: "Look", failed: "Failed", skipped: "Skipped" };

/** One step of Try it: what it called, what it read, a few of the items, what it left out and why, with the config key to look at. */
function TryStep({ step }: { step: TrackerTryStep }) {
  const missing = missingFields(step);
  const summary = stepSummary(step);
  return (
    <li className="space-y-0.5" data-testid="tracker-try-step" data-part={step.part} data-state={step.state}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="w-36 shrink-0">{TRY_PART_NAMES[step.part]}</span>
        <span className={`w-14 shrink-0 ${STATE_CLASS[step.state]}`}>{STATE_WORD[step.state]}</span>
        {step.tool && <span className="font-mono text-muted">{step.tool}</span>}
      </div>
      <div className="space-y-0.5 pl-3">
        {summary && <div className={step.state === "failed" ? "text-bad" : "text-muted"}>{summary}</div>}
        {(step.samples ?? []).map((sample, i) => (
          <div key={i} className="truncate font-mono text-[11px]" title={sample}>
            {sample}
          </div>
        ))}
        {droppedLines(step).map((line) => (
          <div key={line} className="text-warn" data-testid="tracker-try-dropped">
            Left out: {line}
          </div>
        ))}
        {missing.length > 0 && (
          <div className="text-warn" data-testid="tracker-try-missing">
            Found on none of them: <span className="font-mono">{missing.join(", ")}</span>. A wrong path reads nothing and says nothing.
          </div>
        )}
        {step.keys && (
          <div className="text-muted">
            The answer has: <span className="font-mono">{step.keys.join(", ")}</span>
          </div>
        )}
        {step.raw && (
          <details>
            <summary className="cursor-pointer text-muted">The answer&apos;s start</summary>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-canvas p-1 font-mono text-[11px]">{step.raw}</pre>
          </details>
        )}
        {step.part === "submit" && step.args && (
          <details>
            <summary className="cursor-pointer text-muted">What Submit would send</summary>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-canvas p-1 font-mono text-[11px]">{step.args}</pre>
          </details>
        )}
      </div>
    </li>
  );
}

/** What Try it found (D82): a line per step, and the whole report as text to pass on to whoever writes the config. */
export function TryReport({ result }: { result: TrackerTryResult }) {
  if ("error" in result) {
    return (
      <div className="text-xs text-bad" data-testid="tracker-try-report" data-state="error">
        {result.error}
      </div>
    );
  }
  return (
    <div className="space-y-1.5 rounded border border-line p-2 text-xs" data-testid="tracker-try-report" data-state={result.state}>
      <div className={STATE_CLASS[result.state]}>{tryHeadline(result)}</div>
      <ul className="space-y-1">
        {result.steps.map((step) => (
          <TryStep key={step.part} step={step} />
        ))}
      </ul>
      <div className="text-muted">Try it only reads, with the tools ARIA already reads with on its own; Submit is filled in and not sent.</div>
      <details>
        <summary className="cursor-pointer text-muted">The report as text</summary>
        <textarea
          readOnly
          data-testid="tracker-try-text"
          className={`${field} mt-1 h-40 w-full font-mono text-[11px]`}
          value={reportText(result)}
          onFocus={(e) => e.currentTarget.select()}
        />
      </details>
    </div>
  );
}

/** Try it after Use (D86): while it runs, then its report, said to be the one ARIA made on its own. */
function AfterUseReport({ afterUse }: { afterUse: NonNullable<TrackerSetup["afterUse"]> }) {
  if (afterUse.running || !afterUse.result) {
    return (
      <div className="text-xs text-muted" data-testid="tracker-after-use" data-state="running">
        Trying it once after Use…
      </div>
    );
  }
  return (
    <div className="space-y-1" data-testid="tracker-after-use" data-state="done">
      <div className="text-xs text-muted">ARIA tried it once after Use:</div>
      <TryReport result={afterUse.result} />
    </div>
  );
}

/** The Try it button: the same in the panel and in the dialog. */
function TryButton({ trying, disabled, onTry }: { trying: boolean; disabled?: boolean; onTry: () => void }) {
  return (
    <button
      data-testid="tracker-try"
      className={button}
      disabled={trying || disabled}
      title="Reads your tasks, time and projects once with this config, and shows what ARIA makes of each answer"
      onClick={onTry}
    >
      <FlaskConical className={`h-3 w-3 ${trying ? "animate-pulse" : ""}`} /> {trying ? "Trying…" : "Try it"}
    </button>
  );
}

/**
 * The Task tracker panel at the top of Customize › Integrations: the tracker in use and how its last read went (with
 * Try it), or the next step when there is none; the configs in the trackers folder, Import and Open folder.
 */
export function TrackerPanel({
  setup,
  importing,
  result,
  watcher,
  trying = false,
  tryResult,
  onImport,
  onOpenFolder,
  onTry,
  onUse,
  onLink,
  link,
  onRecheck,
}: {
  setup: TrackerSetup | undefined;
  importing: boolean;
  result: TrackerImportResult | undefined;
  /** My work's view of the tracker: its last read. */
  watcher?: MyWorkTrackerState | undefined;
  trying?: boolean;
  tryResult?: TrackerTryResult | undefined;
  onImport: () => void;
  /** Answers where it is, on a server. */
  onOpenFolder: () => Promise<string | undefined> | undefined;
  onTry?: () => void;
  /** Opens Use as task tracker for a server with a config picked. */
  onUse?: (config: string, server: string) => void;
  /** From link… (D84): opens or closes `link`, the link's field and what its check found. */
  onLink?: () => void;
  link?: ReactNode;
  /** Check link again on a config imported from a link (D85): checks that link as From link… does. */
  onRecheck?: (url: string) => void;
}) {
  const active = setup?.active;
  const next = setup ? nextStep(setup) : undefined;
  const dupes = setup && !active ? duplicateNotes(setup) : [];
  const lastRead = active && watcher?.read ? lastReadText(watcher.read, watcher.server) : undefined;
  return (
    <section className="space-y-2 rounded-lg border border-line bg-panel p-4" data-testid="tracker-panel">
      <div className="flex flex-wrap items-center gap-2">
        <div className="font-medium">Task tracker</div>
        <button data-testid="tracker-import" className={button} disabled={importing} title="Checks a config file and copies it into ARIA's trackers folder" onClick={onImport}>
          <Upload className="h-3 w-3" /> {importing ? "Importing…" : "Import config…"}
        </button>
        {onLink && (
          <button data-testid="tracker-link-open" className={button} title="Reads a config file from an https link and checks it, before you import it" onClick={onLink}>
            <Link2 className="h-3 w-3" /> From link…
          </button>
        )}
        {isServer() ? (
          <WhereItIs testId="tracker-open-folder" find={onOpenFolder}>
            Where the folder is
          </WhereItIs>
        ) : (
          <button data-testid="tracker-open-folder" className={button} title="Opens ARIA's trackers folder" onClick={() => void onOpenFolder()}>
            <FolderOpen className="h-3 w-3" /> Open folder{onThePc()}
          </button>
        )}
      </div>
      {link}
      {setup && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-sm" data-testid="tracker-active" data-tracker={active?.id ?? ""}>
            {activeText(active)}
          </div>
          {active && onTry && <TryButton trying={trying || setup.afterUse?.running === true} disabled={active.servers.length === 0} onTry={onTry} />}
        </div>
      )}
      {lastRead && (
        <div className={`text-xs ${lastRead.state === "ok" ? "text-muted" : "text-warn"}`} data-testid="tracker-last-read" data-state={lastRead.state}>
          {lastRead.text}
        </div>
      )}
      {next && (
        <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="tracker-next" data-kind={next.kind}>
          <span className={next.kind === "use" ? "" : "text-muted"}>{next.text}</span>
          {next.kind === "use" && onUse && (
            <button data-testid="tracker-next-use" className={button} onClick={() => onUse(next.config, next.server)}>
              Use it
            </button>
          )}
        </div>
      )}
      {dupes.map((note) => (
        <div key={note} className="text-xs text-muted" data-testid="tracker-duplicate">
          {note}
        </div>
      ))}
      {active && (tryResult ? <TryReport result={tryResult} /> : setup?.afterUse ? <AfterUseReport afterUse={setup.afterUse} /> : null)}
      {setup?.error && (
        <div className="space-y-0.5 text-xs text-bad" data-testid="tracker-error">
          {errorLines(setup.error).map((line) => (
            <div key={line} className="whitespace-pre-wrap">
              {line}
            </div>
          ))}
        </div>
      )}
      {result && <ImportResult result={result} />}
      {setup && setup.configs.length > 0 && (
        <ul className="space-y-1 border-t border-line/60 pt-2 text-xs" data-testid="tracker-configs">
          {setup.configs.map((config) => (
            <li key={config.file} data-testid="tracker-config" data-file={config.file} data-id={config.id}>
              {config.error === undefined ? (
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{config.label}</span>
                  <span className="font-mono text-muted">
                    {config.file} ({config.hash})
                  </span>
                  {active && !active.builtIn && active.id === config.id && <span className="text-ok">In use</span>}
                </div>
              ) : (
                <div className="space-y-0.5 text-bad">
                  <div className="font-mono">{config.file} can't be used:</div>
                  {errorLines(config.error).map((line) => (
                    <div key={line} className="whitespace-pre-wrap pl-3 text-[11px]">
                      {line}
                    </div>
                  ))}
                </div>
              )}
              {config.link && <ConfigLinkLine link={config.link} hash={config.hash} onRecheck={onRecheck} />}
            </li>
          ))}
        </ul>
      )}
      {setup && setup.configs.length === 0 && (
        <div className="text-xs text-muted" data-testid="tracker-no-configs">
          No configs in ARIA's trackers folder yet. Import one, or put a file there by hand, then Refresh.
        </div>
      )}
    </section>
  );
}

/** The panel with its buttons wired to the engine. */
export function TrackerSection({ onUse }: { onUse?: (config: string, server: string) => void }) {
  const setup = useAria((s) => s.integrations.tracker);
  const watcher = useAria((s) => s.myWork.tracker);
  const importTrackerConfig = useAria((s) => s.importTrackerConfig);
  const openTrackerFolder = useAria((s) => s.openTrackerFolder);
  const tryTracker = useAria((s) => s.tryTracker);
  const checkTrackerLink = useAria((s) => s.checkTrackerLink);
  const importTrackerLink = useAria((s) => s.importTrackerLink);
  const [importing, setImporting] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [checking, setChecking] = useState(false);
  const [linkCheck, setLinkCheck] = useState<TrackerLinkCheck | undefined>();
  const [linkImporting, setLinkImporting] = useState(false);
  const linkRef = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<TrackerImportResult | undefined>();
  const [trying, setTrying] = useState(false);
  const [tryResult, setTryResult] = useState<TrackerTryResult | undefined>();
  // A report is about the tracker it tried: another tracker, or none, clears it.
  const activeKey = setup?.active ? `${setup.active.id}:${setup.active.hash ?? ""}` : "";
  useEffect(() => setTryResult(undefined), [activeKey]);
  // Try it after Use (D86) is newer than a report of the panel's Try it, even for the same config.
  const afterUseRunning = setup?.afterUse?.running === true;
  useEffect(() => {
    if (afterUseRunning) setTryResult(undefined);
  }, [afterUseRunning]);
  const handleImport = async () => {
    setImporting(true);
    const res = await importTrackerConfig();
    setImporting(false);
    // Canceling the file dialog leaves what was shown before.
    if (res.status !== "canceled") setResult(res);
  };
  const handleTry = async () => {
    setTrying(true);
    setTryResult(await tryTracker({}));
    setTrying(false);
  };
  const closeLink = () => {
    setLinkOpen(false);
    setLinkUrl("");
    setLinkCheck(undefined);
  };
  const runCheck = async (url: string) => {
    if (checking || !url.trim()) return;
    setChecking(true);
    setLinkCheck(undefined);
    setLinkCheck(await checkTrackerLink(url));
    setChecking(false);
  };
  // Check link again: the link's field opens with that link, scrolled into view (the row may be far below it), and the
  // check runs at once.
  const recheck = (url: string) => {
    setLinkOpen(true);
    setLinkUrl(url);
    requestAnimationFrame(() => linkRef.current?.scrollIntoView({ block: "nearest" }));
    void runCheck(url);
  };
  const handleLinkImport = async (replace: boolean) => {
    if (linkImporting || linkCheck?.status !== "ready") return;
    setLinkImporting(true);
    const res = await importTrackerLink({ token: linkCheck.token, ...(replace ? { replace: true } : {}) });
    setLinkImporting(false);
    setResult(res);
    if (res.status === "imported") closeLink();
  };
  return (
    <TrackerPanel
      setup={setup}
      importing={importing}
      result={result}
      watcher={watcher}
      trying={trying}
      tryResult={tryResult}
      onImport={() => void handleImport()}
      onOpenFolder={openTrackerFolder}
      onTry={() => void handleTry()}
      {...(onUse ? { onUse } : {})}
      onLink={() => (linkOpen ? closeLink() : setLinkOpen(true))}
      onRecheck={recheck}
      link={
        linkOpen ? (
          <div ref={linkRef}>
            <LinkImport
              url={linkUrl}
              checking={checking}
              importing={linkImporting}
              check={linkCheck}
              onUrl={(url) => {
                setLinkUrl(url);
                // A check is about the link it read: another link needs its own.
                setLinkCheck(undefined);
              }}
              onCheck={() => void runCheck(linkUrl)}
              onImport={(replace) => void handleLinkImport(replace)}
              onCancel={closeLink}
            />
          </div>
        ) : undefined
      }
    />
  );
}

/** The choice in the "Use as task tracker" dialog: the config, what its tools reach on this server, and what ARIA would call. */
export function TrackerChoice({
  server,
  setup,
  configId,
  preview,
  checking,
  error,
  using,
  purge = "keep",
  trying = false,
  tryResult,
  onConfig,
  onPurge,
  onUse,
  onTry,
  onCancel,
}: {
  server: string;
  setup: TrackerSetup;
  configId: string | undefined;
  preview: TrackerChangePreview | undefined;
  checking: boolean;
  error: string | null;
  using: boolean;
  /** What to do with another tracker's data, when the preview asks: keep it (dormant) or clear it. */
  purge?: "keep" | "clear";
  trying?: boolean;
  tryResult?: TrackerTryResult | undefined;
  onConfig: (id: string) => void;
  onPurge?: (answer: "keep" | "clear") => void;
  onUse: () => void;
  onTry?: () => void;
  onCancel: () => void;
}) {
  const configs = configsFor(setup.configs, server);
  const parts = preview ? serverParts(preview.tools, server) : [];
  const missing = missingRequired(parts);
  const blocked = configId === undefined || checking || using || preview === undefined || preview.refusal !== undefined;
  return (
    <div className="w-[34rem] max-w-[92vw] space-y-3 rounded-lg border border-line bg-panel p-4 text-sm" data-testid="tracker-choice">
      <h2 id="tracker-dialog-heading" className="font-medium">
        Use {server} as task tracker
      </h2>
      {configs.length === 0 ? (
        <div className="text-xs text-muted" data-testid="tracker-dialog-no-configs">
          There is no config to pick yet. Import one with Import config…, or put a file in ARIA's trackers folder and Refresh.
        </div>
      ) : (
        <label className="block space-y-1 text-xs">
          <span className="text-muted">Config</span>
          <select data-testid="tracker-dialog-config" className={`${field} w-full`} value={configId ?? ""} onChange={(e) => onConfig(e.target.value)}>
            {configs.map((config) => (
              <option key={config.id} value={config.id}>
                {config.label} — {config.file} ({config.hash}){config.suggestedServers.includes(server) ? " — suggested" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {checking && (
        <div className="text-xs text-muted" data-testid="tracker-dialog-checking">
          Checking its tools on {server}…
        </div>
      )}
      {preview?.refusal && (
        <div className="flex items-start gap-1 text-xs text-bad" data-testid="tracker-dialog-refusal">
          <TriangleAlert className="mt-px h-3 w-3 shrink-0" />
          {preview.refusal}
        </div>
      )}
      {preview && !preview.refusal && (
        <>
          <ul className="space-y-0.5 text-xs" data-testid="tracker-dialog-parts">
            {parts.map((part) => {
              const state = partState(part);
              return (
                <li key={part.part} className="flex flex-wrap items-baseline gap-x-2" data-testid="tracker-dialog-part" data-part={part.part} data-state={state}>
                  <span className="w-32 shrink-0">{PART_NAMES[part.part]}</span>
                  {state === "missing" ? (
                    <span className={part.required ? "text-warn" : "text-muted"}>
                      <span className="font-mono">{part.tools.join(" or ")}</span> isn't on this server{part.required ? " (needed)" : " (optional)"}
                    </span>
                  ) : (
                    <>
                      <span className="font-mono text-ok">{part.found}</span>
                      {state === "direct-only" && (
                        <span className="text-warn">reachable only with direct access: a saved token, a key in the address, or a local server</span>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {missing.length > 0 && (
            <div className="flex items-start gap-1 text-xs text-warn" data-testid="tracker-dialog-missing">
              <TriangleAlert className="mt-px h-3 w-3 shrink-0" />
              {server} doesn't have the tools for {missing.join(", ")}, so they won't work. You can still use it.
            </div>
          )}
          <div className="space-y-1 text-xs">
            <Reaches reads={preview.reads} reserved={preview.reserved} />
          </div>
          {preview.purge && (
            <fieldset className="space-y-1 rounded border border-line p-2 text-xs" data-testid="tracker-dialog-purge">
              <legend className="px-1 text-muted">Another tracker's data</legend>
              <div data-testid="tracker-dialog-purge-text">{purgeText(preview.purge)}</div>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="tracker-purge" data-testid="tracker-dialog-purge-keep" checked={purge === "keep"} onChange={() => onPurge?.("keep")} />
                Keep them
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="tracker-purge" data-testid="tracker-dialog-purge-clear" checked={purge === "clear"} onChange={() => onPurge?.("clear")} />
                Clear them (ARIA copies its database first, and doesn't clear anything if it can't)
              </label>
            </fieldset>
          )}
        </>
      )}
      {error && (
        <div className="text-xs text-bad" data-testid="tracker-dialog-error">
          {error}
        </div>
      )}
      {tryResult && <TryReport result={tryResult} />}
      <div className="flex items-center gap-2">
        <button data-testid="tracker-dialog-use" className={button} disabled={blocked} onClick={onUse}>
          {using ? "Using…" : "Use"}
        </button>
        {onTry && <TryButton trying={trying} disabled={blocked} onTry={onTry} />}
        <button data-testid="tracker-dialog-cancel" className={button} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** The "Use as task tracker" dialog of a server card (or of the panel's next step, with its config): pick a config, see its tools on the server, Try it, Use. */
export function UseAsTrackerDialog({ server, config, onClose }: { server: string; config?: string | undefined; onClose: () => void }) {
  useBackLayer(true, onClose);
  const setup = useAria((s) => s.integrations.tracker);
  const previewTrackerChange = useAria((s) => s.previewTrackerChange);
  const setActiveTracker = useAria((s) => s.setActiveTracker);
  const tryTracker = useAria((s) => s.tryTracker);
  const [configId, setConfigId] = useState<string | undefined>(() => (setup ? (config ?? startConfig(setup, server)) : undefined));
  const [trying, setTrying] = useState(false);
  const [tryResult, setTryResult] = useState<TrackerTryResult | undefined>();
  const [preview, setPreview] = useState<TrackerChangePreview | undefined>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [using, setUsing] = useState(false);
  // The answer to the question about another tracker's data: keep it unless told to clear it.
  const [purge, setPurge] = useState<"keep" | "clear">("keep");
  const element = useRef<HTMLDialogElement>(null);
  const asked = useRef(0);

  // Modal, as the other dialogs: the rest of the window is inert and Escape cancels it.
  useEffect(() => {
    if (element.current && !element.current.open) element.current.showModal();
  }, []);

  // What the chosen config reaches on this server (and, for the same config, the servers already chosen), again when the choice changes.
  useEffect(() => {
    if (!setup || configId === undefined) return;
    const mine = ++asked.current;
    setChecking(true);
    setPreview(undefined);
    setPurge("keep");
    setTryResult(undefined);
    void previewTrackerChange(choiceFor(setup, configId, server)).then((res) => {
      if (asked.current !== mine) return;
      setChecking(false);
      if ("error" in res) setError(res.error);
      else setPreview(res);
    });
    // The setup changes with every event; the question is about the config and the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configId, server]);

  if (!setup) return null;
  const handleUse = async () => {
    if (configId === undefined) return;
    setUsing(true);
    setError(null);
    // Only a switch that asked about another tracker's data carries an answer. Try it runs once after Use (D86), unless
    // its report for this config on this server is already here.
    const tried = tryResult !== undefined && !("error" in tryResult);
    const res = await setActiveTracker({
      ...choiceFor(setup, configId, server),
      ...(preview?.purge ? { purge: purge === "clear" } : {}),
      ...(tried ? {} : { tryAfter: true }),
    });
    setUsing(false);
    if (res.ok) onClose();
    else setError(res.error);
  };
  const handleTry = async () => {
    if (configId === undefined) return;
    const mine = asked.current;
    setTrying(true);
    const res = await tryTracker({ config: configId, server });
    setTrying(false);
    // A report about the config that is still picked.
    if (asked.current === mine) setTryResult(res);
  };
  return (
    <dialog
      ref={element}
      data-testid="tracker-dialog"
      aria-labelledby="tracker-dialog-heading"
      className="m-auto max-h-[92vh] max-w-[92vw] overflow-auto border-0 bg-transparent p-0 text-fg backdrop:bg-black/50"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <TrackerChoice
        server={server}
        setup={setup}
        configId={configId}
        preview={preview}
        checking={checking}
        error={error}
        using={using}
        purge={purge}
        trying={trying}
        tryResult={tryResult}
        onPurge={setPurge}
        onTry={() => void handleTry()}
        onConfig={(id) => {
          setError(null);
          setConfigId(id);
        }}
        onUse={() => void handleUse()}
        onCancel={onClose}
      />
    </dialog>
  );
}
