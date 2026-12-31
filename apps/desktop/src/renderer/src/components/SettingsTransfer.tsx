/** Customize › Data › Move your settings (docs/settings-transfer-plan.md): the two dialogs, and Undo. What they say is in ../settings-transfer.ts. */
import {
  groupOfKey,
  MIN_PASSPHRASE,
  type ExportedSettings,
  type SettingsCheck,
  type SettingsGroup,
  type SettingsImportResult,
  type SettingsKeyRef,
  type SettingsRemark,
  type SettingsRisk,
  type SettingsSummary,
  type SettingsText,
  type TransferMode,
  type UndoableImport,
} from "@aria/protocol";
import { Download, Undo2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isRemote, say } from "../pc";
import { usePhone } from "../phone";
import {
  byKind,
  changeLine,
  GROUP_NAMES,
  groupChanges,
  inGroups,
  inOrder,
  keptOffText,
  keyName,
  keyPlace,
  keysIn,
  listed,
  originText,
  remarkText,
  RISKS,
  summaryText,
  undoText,
  type ChangeLine,
} from "../settings-transfer";
import { whereText } from "../settingsIndex";
import { errorText, useAria } from "../store";
import { inApp } from "../web/in-app";
import { Button } from "./CardParts";
import { FullScreen } from "./PhoneParts";
import { SettingsSection } from "./Settings";

type Ready = Extract<SettingsCheck, { status: "ready" }>;
type Done = Extract<SettingsImportResult, { status: "done" }>;

const field = "min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-sm outline-none focus:border-accent";
const box = "rounded-md border border-line bg-canvas p-3";

/** A dialog in the window; on a phone the whole screen. */
function Dialog({ testId, title, onClose, footer, children }: { testId: string; title: string; onClose: () => void; footer: ReactNode; children: ReactNode }) {
  const phone = usePhone();
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (element.current && !element.current.open) element.current.showModal();
  }, [phone]);
  if (phone) {
    return (
      <FullScreen testId={testId} title={title} onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2 pt-2">{footer}</div>}>
        <div className="space-y-4 text-sm">{children}</div>
      </FullScreen>
    );
  }
  return (
    <dialog
      ref={element}
      data-testid={testId}
      aria-labelledby={`${testId}-title`}
      className="m-auto max-h-[92vh] w-[44rem] max-w-[92vw] flex-col overflow-hidden rounded-lg border border-line bg-panel p-0 text-sm text-fg shadow-xl backdrop:bg-black/50 open:flex"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2 id={`${testId}-title`} className="shrink-0 px-5 pb-2 pt-4 text-base font-semibold">
        {title}
      </h2>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4">{children}</div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>
    </dialog>
  );
}

/** A list that shows its first few, and the rest when you ask. */
function Some({ items, testId, className = "text-muted" }: { items: readonly string[]; testId?: string; className?: string }) {
  const [all, setAll] = useState(false);
  const shown = all || items.length <= 6 ? items : items.slice(0, 5);
  if (items.length === 0) return null;
  return (
    <ul className={`list-disc space-y-0.5 pl-4 text-xs ${className}`} data-testid={testId}>
      {shown.map((item, i) => (
        <li key={i} className="wrap-anywhere">
          {item}
        </li>
      ))}
      {shown.length < items.length && (
        <li className="list-none">
          <button type="button" className="text-accent hover:underline" onClick={() => setAll(true)}>
            and {items.length - shown.length} more
          </button>
        </li>
      )}
    </ul>
  );
}

const toggled = (groups: ReadonlySet<SettingsGroup>, group: SettingsGroup): Set<SettingsGroup> => {
  const next = new Set(groups);
  if (!next.delete(group)) next.add(group);
  return next;
};

function Passphrase({ value, onChange, testId, placeholder }: { value: string; onChange: (value: string) => void; testId: string; placeholder: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="flex flex-1 items-center gap-2">
      <input
        type={shown ? "text" : "password"}
        data-testid={testId}
        aria-label="Passphrase"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className={field}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button testId={`${testId}-show`} onClick={() => setShown(!shown)}>
        {shown ? "Hide" : "Show"}
      </Button>
    </div>
  );
}

// ── export ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What goes in the file. */
export function ExportChoices({
  summary,
  groups,
  withKeys,
  passphrase,
  onGroup,
  onWithKeys,
  onPassphrase,
}: {
  summary: SettingsSummary;
  groups: ReadonlySet<SettingsGroup>;
  withKeys: boolean;
  passphrase: string;
  onGroup: (group: SettingsGroup) => void;
  onWithKeys: (on: boolean) => void;
  onPassphrase: (value: string) => void;
}) {
  const keys = summary.keys.filter((ref) => groups.has(groupOfKey(ref)));
  return (
    <>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-xs text-muted">Your chat, tasks and transcripts stay here. This goes in the file:</legend>
        <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
          {(Object.keys(GROUP_NAMES) as SettingsGroup[]).map((group) => (
            <label key={group} className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" data-testid={`export-${group}`} checked={groups.has(group)} onChange={() => onGroup(group)} />
              <span>
                {GROUP_NAMES[group]}
                <span className="block text-xs text-muted">{summaryText(group, summary.counts)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-xs text-muted">Is it for someone else? Untick your prompts and notes first, and leave your keys out.</p>
      <fieldset className={`${box} min-w-0 space-y-2`} data-testid="export-keys">
        <legend className="px-1 font-medium">Your API keys and tokens ({keys.length})</legend>
        {keys.length === 0 ? (
          <p className="text-xs text-muted">There are none for what you ticked.</p>
        ) : (
          <>
            <label className="flex items-start gap-2">
              <input type="radio" name="export-keys" className="mt-1" data-testid="export-keys-out" checked={!withKeys} onChange={() => onWithKeys(false)} />
              Leave them out: you enter them again on the other computer
            </label>
            <label className={`flex items-start gap-2 ${summary.keyTrouble ? "opacity-60" : ""}`}>
              <input type="radio" name="export-keys" className="mt-1" data-testid="export-keys-in" checked={withKeys} disabled={summary.keyTrouble !== undefined} onChange={() => onWithKeys(true)} />
              Include them, locked with a passphrase
            </label>
            {summary.keyTrouble && (
              <p className="pl-6 text-xs text-warn" data-testid="export-key-trouble">
                ARIA can&apos;t read them now. {say(summary.keyTrouble)}
              </p>
            )}
            {withKeys && (
              <div className="space-y-1 pl-6">
                <Passphrase testId="export-passphrase" value={passphrase} onChange={onPassphrase} placeholder={`At least ${MIN_PASSPHRASE} characters`} />
                <p className="text-xs text-muted">Whoever has the file and the passphrase can use your accounts. ARIA doesn&apos;t keep the passphrase, and can&apos;t open the keys without it.</p>
              </div>
            )}
            <details className="text-xs text-muted">
              <summary className="cursor-pointer">Which ones</summary>
              <Some items={keys.map(keyName)} />
            </details>
          </>
        )}
      </fieldset>
    </>
  );
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const [summary, setSummary] = useState<SettingsSummary | null>(null);
  const [groups, setGroups] = useState<ReadonlySet<SettingsGroup>>(() => new Set(Object.keys(GROUP_NAMES) as SettingsGroup[]));
  const [withKeys, setWithKeys] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ file?: string; exported: ExportedSettings } | null>(null);
  useEffect(() => {
    window.aria.getSettingsSummary().then(setSummary, (e: unknown) => setError(errorText(e)));
  }, []);
  const locked = withKeys && summary !== null && summary.keys.some((ref) => groups.has(groupOfKey(ref)));
  const short = locked && [...passphrase].length < MIN_PASSPHRASE;
  const attempt = async (what: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    await what().catch((e: unknown) => setError(errorText(e)));
    setBusy(false);
  };
  const save = () =>
    attempt(async () => {
      const exported = await window.aria.exportSettings({ groups: inOrder(groups), ...(locked ? { passphrase } : {}) });
      const done = await window.aria.saveSettingsFile({ name: exported.name, text: exported.text });
      if (done) setSaved({ ...done, exported });
    });
  if (saved) {
    const { exported, file } = saved;
    return (
      <Dialog
        testId="export-dialog"
        title="Your settings are exported"
        onClose={onClose}
        footer={
          <>
            {isRemote() && <Button onClick={() => void attempt(async () => void (await window.aria.saveSettingsFile({ name: exported.name, text: exported.text })))}>Download it again</Button>}
            <Button testId="export-close" primary onClick={onClose}>
              Done
            </Button>
          </>
        }
      >
        <p data-testid="export-done">
          {file ? "Saved as " : "Downloaded as "}
          <span className="select-all wrap-anywhere font-mono text-xs">{file ?? exported.name}</span>
        </p>
        <p className="text-muted">On the other computer, open it with Customize › Data › Move your settings › Import.</p>
        {exported.keys.length > 0 && <p className="text-muted">It has {exported.keys.length === 1 ? "a key" : `${exported.keys.length} keys`}, which only your passphrase opens. ARIA doesn&apos;t keep it.</p>}
        {exported.unreadable.length > 0 && (
          <p className="text-warn" data-testid="export-unreadable">
            ARIA couldn&apos;t put these keys in it, so you enter them there: {listed(exported.unreadable.map(keyName))}.
          </p>
        )}
        {error && <Problem text={error} />}
      </Dialog>
    );
  }
  return (
    <Dialog
      testId="export-dialog"
      title="Export your settings"
      onClose={onClose}
      footer={
        <>
          <Button testId="export-cancel" onClick={onClose}>
            Cancel
          </Button>
          <Button testId="export-save" primary disabled={busy || summary === null || groups.size === 0 || short} onClick={() => void save()}>
            <Download className="h-3.5 w-3.5" /> {busy ? "Exporting…" : isRemote() ? "Download" : "Save as…"}
          </Button>
        </>
      }
    >
      {summary ? (
        <ExportChoices
          summary={summary}
          groups={groups}
          withKeys={withKeys}
          passphrase={passphrase}
          onGroup={(group) => setGroups(toggled(groups, group))}
          onWithKeys={setWithKeys}
          onPassphrase={setPassphrase}
        />
      ) : (
        !error && <p className="text-xs text-muted">Reading your settings…</p>
      )}
      {error && <Problem text={error} />}
    </Dialog>
  );
}

const Problem = ({ text }: { text: string }) => (
  <p className="wrap-anywhere text-bad" role="alert" data-testid="transfer-error">
    {text}
  </p>
);

// ── import ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a line changes, and what goes with Overwrite: that's always whole. */
function Changes({ lines }: { lines: readonly ChangeLine[] }) {
  return (
    <>
      {lines.map(({ text, names, removes }, i) => (
        <div key={i} className="text-xs">
          {text && (
            <details>
              <summary className="cursor-pointer text-muted">{text}</summary>
              <Some items={names} />
            </details>
          )}
          {removes.length > 0 && (
            <div className="wrap-anywhere text-warn" data-testid="import-removes">
              Removes {listed(removes)}
            </div>
          )}
        </div>
      ))}
    </>
  );
}

/** "Check these": each one whole, since it decides what runs. */
function CheckThese({ risks, ticked, onTick }: { risks: readonly SettingsRisk[]; ticked: boolean; onTick: (on: boolean) => void }) {
  return (
    <section className="space-y-2 rounded-md border border-warn/60 bg-canvas p-3" data-testid="import-risks">
      <h3 className="font-medium text-warn">Check these</h3>
      <p className="text-xs text-muted">{say("They decide what runs on your PC, who reaches it and where things go. Import only what you know.")}</p>
      {byKind(risks).map(({ kind, texts }) => (
        <div key={kind} data-testid="import-risk" data-kind={kind}>
          <div className="text-xs font-medium">{RISKS[kind]}</div>
          <ul className="space-y-1 text-xs">
            {texts.map((text, i) => (
              <li key={i} className={`max-h-48 overflow-y-auto whitespace-pre-wrap wrap-anywhere border-l-2 border-line pl-2 phone:max-h-none ${kind === "runs" || kind === "starts" ? "font-mono" : ""}`}>
                {text}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" data-testid="import-checked" checked={ticked} onChange={(e) => onTick(e.target.checked)} />
        I&apos;ve checked these
      </label>
    </section>
  );
}

const Radio = ({ name, testId, checked, onChange, title, children }: { name: string; testId: string; checked: boolean; onChange: () => void; title: string; children?: ReactNode }) => (
  <label className="flex items-start gap-2">
    <input type="radio" name={name} className="mt-1" data-testid={testId} checked={checked} onChange={onChange} />
    <span>
      {title}
      {children && <span className="block text-xs text-muted">{children}</span>}
    </span>
  </label>
);

export interface ImportChoice {
  mode: TransferMode;
  groups: ReadonlySet<SettingsGroup>;
  keepOther: boolean;
  /** The "Check these" you ticked, as it was: another one isn't ticked. */
  ticked: string | null;
}

export const risksIn = (check: Ready, { mode, groups }: ImportChoice): SettingsRisk[] => inGroups(check[mode].risks, groups);
export const mayImport = (check: Ready, choice: ImportChoice): boolean => {
  const risks = risksIn(check, choice);
  return choice.groups.size > 0 && (risks.length === 0 || choice.ticked === JSON.stringify(risks));
};

/** What the file would do, and what you choose. */
export function ImportPreview({ check, choice, onChoice, keys }: { check: Ready; choice: ImportChoice; onChoice: (choice: ImportChoice) => void; keys: ReactNode }) {
  const { mode, groups, keepOther } = choice;
  const preview = check[mode];
  const risks = risksIn(check, choice);
  return (
    <>
      <p className="text-xs text-muted" data-testid="import-origin">
        From {originText(check.origin)}. Nothing changes until you click {mode === "add" ? "Import" : "Overwrite"}.
      </p>
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-1 font-medium">What happens to the settings that are here?</legend>
        <Radio name="import-mode" testId="import-add" title="Add to them" checked={mode === "add"} onChange={() => onChoice({ ...choice, mode: "add" })}>
          Nothing is removed. Where both have the same one, the file&apos;s replaces yours.
        </Radio>
        <Radio name="import-mode" testId="import-overwrite" title="Overwrite them" checked={mode === "overwrite"} onChange={() => onChoice({ ...choice, mode: "overwrite" })}>
          What you tick becomes the same as in the file, and the rest of it is removed.
        </Radio>
      </fieldset>
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-1 font-medium">What comes along</legend>
        {check.groups.map((group) => {
          const lines = groupChanges(preview.changes, group);
          const on = groups.has(group);
          const mine = (list: readonly SettingsRemark[]) => list.filter((r) => r.group === group).map(remarkText);
          return (
            <div key={group} data-testid="import-group" data-group={group} className={on ? "" : "opacity-60"}>
              <label className="flex items-center gap-2">
                <input type="checkbox" data-testid={`import-${group}`} checked={on} onChange={() => onChoice({ ...choice, groups: toggled(groups, group) })} />
                {GROUP_NAMES[group]}
                {on && lines.length === 0 && <span className="text-xs text-muted">nothing changes</span>}
              </label>
              {on && (
                <div className="space-y-1 pl-6">
                  <Changes lines={lines} />
                  <Some className="text-warn" testId="import-todo" items={mine(check.todo)} />
                  <Some className="text-warn" testId="import-left-out" items={mine(preview.leftOut).map((text) => `Left out: ${text}`)} />
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      {keys}
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-1 font-medium">Will you keep using the other ARIA too?</legend>
        <Radio name="import-both" testId="import-both" title="Yes, both" checked={keepOther} onChange={() => onChoice({ ...choice, keepOther: true })}>
          Here, your own routines, phone push, the Telegram relay, and the plans and drafts ARIA makes by itself stay off, so nothing happens twice.
        </Radio>
        <Radio name="import-both" testId="import-only" title="No, only this one" checked={!keepOther} onChange={() => onChoice({ ...choice, keepOther: false })} />
      </fieldset>
      {risks.length > 0 && <CheckThese risks={risks} ticked={mayImport(check, choice)} onTick={(on) => onChoice({ ...choice, ticked: on ? JSON.stringify(risks) : null })} />}
    </>
  );
}

/** The keys in the file, and yours that go. */
export function ImportKeys({ check, choice, busy, onOpen }: { check: Ready; choice: ImportChoice; busy: boolean; onOpen: (passphrase: string) => void }) {
  const [passphrase, setPassphrase] = useState("");
  const { keys } = check;
  const { added, replaced, dropped } = keysIn(check[choice.mode].keys, choice.groups);
  const missing = check.missing.keys.filter((ref) => choice.groups.has(groupOfKey(ref)));
  if (keys.state === "none" && missing.length === 0 && dropped.length === 0) return null;
  const which = (refs: readonly SettingsKeyRef[]) => <Some items={refs.map(keyName)} />;
  return (
    <section className={`${box} space-y-2`} data-testid="import-keys" data-state={keys.state}>
      <h3 className="font-medium">Keys and tokens</h3>
      {keys.trouble && keys.state !== "none" ? (
        <p className="text-xs text-warn">
          The file has keys, but ARIA has no place to keep them now. {say(keys.trouble)} You can import the rest, and the keys later.
        </p>
      ) : keys.state === "locked" ? (
        <form
          className="space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (passphrase && !busy) onOpen(passphrase);
          }}
        >
          <p className="text-xs text-muted">They&apos;re in the file, locked. Without the passphrase the rest still comes along.</p>
          <div className="flex items-center gap-2">
            <Passphrase testId="import-passphrase" value={passphrase} onChange={setPassphrase} placeholder="The passphrase of the export" />
            <Button type="submit" testId="import-open-keys" accent disabled={busy || passphrase === ""}>
              {busy ? "Opening…" : "Open"}
            </Button>
          </div>
          {keys.wrong && (
            <p className="text-xs text-bad" role="alert" data-testid="import-wrong">
              That isn&apos;t the passphrase of this file.
            </p>
          )}
        </form>
      ) : keys.state === "changed" ? (
        <p className="text-xs text-warn">Somebody changed this file after it was exported, so its keys stay out: they could go to another address than you think. Export it again if that was you.</p>
      ) : keys.state === "open" ? (
        <div className="text-xs text-muted" data-testid="import-keys-open">
          {added.length + replaced.length === 0 ? "You have them all here already." : `${added.length} new${replaced.length > 0 ? `, ${replaced.length} ${replaced.length === 1 ? "replaces" : "replace"} yours` : ""}:`}
          {which([...added, ...replaced])}
        </div>
      ) : (
        missing.length > 0 && (
          <div className="text-xs text-muted">
            They aren&apos;t in the file. You enter these again afterwards:
            {which(missing)}
          </div>
        )
      )}
      {dropped.length > 0 && (
        <div className="text-xs text-warn" data-testid="import-dropped">
          These go from here, since the address or program they&apos;re for changes or goes:
          {which(dropped)}
        </div>
      )}
    </section>
  );
}

/** What was imported, and what's left for you. */
export function ImportDone({ result, onOpen }: { result: Done; onOpen: (ref: SettingsKeyRef) => void }) {
  const { changes, keys, leftOut, todo, keptOff, missing } = result;
  const lines = changes.flatMap((change) => changeLine(change) ?? []);
  const count = keys.added.length + keys.replaced.length;
  const installs = [...missing.copilotServers.map((name) => `The MCP server “${name}”, in Copilot CLI`), ...missing.marketplaces.map((name) => `The plugin marketplace ${name}`), ...missing.plugins.map((name) => `The plugin ${name}`)];
  const rest = todo.length + missing.keys.length + installs.length;
  return (
    <div className="space-y-4" data-testid="import-done">
      {lines.length + count + keys.dropped.length === 0 ? (
        <p>Nothing changed: it was all here already.</p>
      ) : (
        <div className="space-y-1">
          <Changes lines={lines} />
          {count > 0 && <div className="text-xs text-muted">{count === 1 ? "1 key" : `${count} keys`} came along</div>}
          {keys.dropped.length > 0 && <div className="text-xs text-warn">Gone from here: {listed(keys.dropped.map(keyName))}</div>}
        </div>
      )}
      {keptOff.length > 0 && (
        <p className="text-xs text-muted" data-testid="import-kept-off">
          {keptOffText(keptOff)} Turn it on here once you stop using the other ARIA.
        </p>
      )}
      {rest > 0 && (
        <section className={`${box} space-y-2`} data-testid="import-for-you">
          <h3 className="font-medium">Left for you</h3>
          <Some className="text-fg" items={todo.map(remarkText)} />
          {missing.keys.length > 0 && (
            <ul className="space-y-1 text-xs">
              {missing.keys.map((ref, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 wrap-anywhere">Enter {keyName(ref)}</span>
                  <Button testId="import-enter-key" title={whereText(keyPlace(ref))} onClick={() => onOpen(ref)}>
                    Open
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {installs.length > 0 && (
            <div className="text-xs">
              Your other ARIA also had these, which Copilot CLI keeps. Install them again:
              <Some items={installs} />
            </div>
          )}
        </section>
      )}
      {leftOut.length > 0 && (
        <section className="space-y-1" data-testid="import-done-left-out">
          <h3 className="text-xs font-medium">Left out ({leftOut.length})</h3>
          <Some className="text-warn" items={leftOut.map(remarkText)} />
          <p className="text-xs text-muted">Once the reason is gone, import the file again: only these then come along.</p>
        </section>
      )}
    </div>
  );
}

function ImportDialog({ file, first, onClose, onImported }: { file: SettingsText; first: Ready; onClose: () => void; onImported: () => void }) {
  const openSetting = useAria((s) => s.openSetting);
  const [check, setCheck] = useState(first);
  const [choice, setChoice] = useState<ImportChoice>(() => ({ mode: "add", groups: new Set(first.groups), keepOther: true, ticked: null }));
  const [busy, setBusy] = useState<"keys" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [result, setResult] = useState<Done | null>(null);
  const attempt = async (what: "keys" | "import", run: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    await run().catch((e: unknown) => setError(errorText(e)));
    setBusy(null);
  };
  const openKeys = (passphrase: string) =>
    attempt("keys", async () => {
      const next = await window.aria.checkSettings({ text: file.text, passphrase });
      if (next.status === "ready") setCheck(next);
    });
  const run = () =>
    attempt("import", async () => {
      setChanged(false);
      const next = await window.aria.importSettings({ token: check.token, mode: choice.mode, groups: inOrder(choice.groups), keepOther: choice.keepOther });
      if (next.status === "failed") setError(next.error);
      else if (next.status === "done") {
        setResult(next);
        onImported();
      } else if (next.check.status === "ready") {
        setCheck(next.check);
        setChanged(true);
      }
    });
  if (result) {
    return (
      <Dialog
        testId="import-dialog"
        title="Your settings are imported"
        onClose={onClose}
        footer={
          <Button testId="import-close" primary onClick={onClose}>
            Done
          </Button>
        }
      >
        <ImportDone
          result={result}
          onOpen={(ref) => {
            onClose();
            openSetting(keyPlace(ref));
          }}
        />
      </Dialog>
    );
  }
  return (
    <Dialog
      testId="import-dialog"
      title={`Import settings from ${file.name}`}
      onClose={onClose}
      footer={
        <>
          {risksIn(check, choice).length > 0 && !mayImport(check, choice) && choice.groups.size > 0 && <span className="mr-auto text-xs text-muted">Tick “I&apos;ve checked these” first</span>}
          <Button testId="import-cancel" onClick={onClose}>
            Cancel
          </Button>
          <Button testId="import-run" primary disabled={busy !== null || !mayImport(check, choice)} onClick={() => void run()}>
            {busy === "import" ? "Importing…" : choice.mode === "add" ? "Import" : "Overwrite"}
          </Button>
        </>
      }
    >
      {changed && (
        <p className="text-warn" role="alert" data-testid="import-changed">
          Something changed here in the meantime, so nothing was imported. This is what the file would do now.
        </p>
      )}
      <ImportPreview check={check} choice={choice} onChoice={setChoice} keys={<ImportKeys check={check} choice={choice} busy={busy === "keys"} onOpen={(passphrase) => void openKeys(passphrase)} />} />
      {error && <Problem text={error} />}
    </Dialog>
  );
}

// ── the section ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Undo the last import: asked once more, since it also takes back what you changed since. */
function Undo({ last, onUndone }: { last: UndoableImport; onUndone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await window.aria.undoSettingsImport();
      if (result.status === "failed") setError(result.error);
      else {
        setAsking(false);
        if (result.leftOut.length > 0) setError(`Undone, but this couldn't be put back: ${result.leftOut.map(remarkText).join("; ")}`);
        onUndone();
      }
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <div className="space-y-2 border-t border-line pt-3 text-xs" data-testid="undo-import">
      <p className="text-muted">{undoText(last)}</p>
      {asking ? (
        <div className="space-y-2">
          <p>This puts those settings back as they were before the import, your keys too. What you changed in them since goes as well.</p>
          <div className="flex gap-2">
            <Button testId="undo-import-yes" primary disabled={busy} onClick={() => void undo()}>
              {busy ? "Undoing…" : "Undo it"}
            </Button>
            <Button testId="undo-import-no" disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <Button testId="undo-import-ask" onClick={() => setAsking(true)}>
          <Undo2 className="h-3.5 w-3.5" /> Undo the last import
        </Button>
      )}
      {error && <Problem text={error} />}
    </div>
  );
}

/** `onChanged`: an import or an Undo changed what this page shows. */
export function MoveSettings({ undoImport, onChanged }: { undoImport: UndoableImport | undefined; onChanged: () => void }) {
  const [open, setOpen] = useState<"export" | { file: SettingsText; check: Ready } | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Its page can't download anything in the app, on purpose (main/elsewhere/view.ts).
  const noDownload = inApp() !== undefined;
  const pick = async () => {
    setReading(true);
    setError(null);
    try {
      const file = await window.aria.openSettingsFile();
      if (file) {
        const check = await window.aria.checkSettings({ text: file.text });
        if (check.status === "ready") setOpen({ file, check });
        else if (check.status === "newer") setError(`${file.name} comes from a newer ARIA${check.appVersion ? ` (${check.appVersion})` : ""}. Update this one first.`);
        else setError(`${file.name} isn't a settings file ARIA can read: ${check.errors.join("; ")}.`);
      }
    } catch (e) {
      setError(errorText(e));
    }
    setReading(false);
  };
  return (
    <SettingsSection id="move-settings" testId="move-settings" className="space-y-3">
      <div>
        <div className="font-medium">Move your settings</div>
        <p className="text-xs text-muted">Save your settings to a file, and open it in ARIA on another computer. Your chat, tasks and transcripts stay here.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button testId="export-settings" disabled={noDownload} onClick={() => setOpen("export")}>
          <Download className="h-3.5 w-3.5" /> Export…
        </Button>
        <Button testId="import-settings" disabled={reading} onClick={() => void pick()}>
          <Upload className="h-3.5 w-3.5" /> {reading ? "Reading…" : "Import…"}
        </Button>
      </div>
      {noDownload && <p className="text-xs text-muted">To export the settings of this ARIA, open it in a browser: the app can&apos;t save a file from another computer.</p>}
      {error && <Problem text={error} />}
      {undoImport && <Undo last={undoImport} onUndone={onChanged} />}
      {open === "export" && <ExportDialog onClose={() => setOpen(null)} />}
      {open !== null && open !== "export" && <ImportDialog file={open.file} first={open.check} onClose={() => setOpen(null)} onImported={onChanged} />}
    </SettingsSection>
  );
}
