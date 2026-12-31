/** The app's own settings: whether ARIA runs here, the ARIAs elsewhere, and without one here what the app does by itself. */
import { isSshName, type AppDesktop, type AppShellState, type ElsewhereAria } from "@aria/protocol";
import { useState, type ReactNode } from "react";
import { Button } from "../components/CardParts";
import { Keys } from "../components/CustomizeGeneral";
import { Card, FIELD, Screen, Wrong } from "./parts";
import { ask, tell, useAsk } from "./state";

export function AppSettings({ app }: { app: AppShellState }) {
  return (
    <Screen title="The app's settings" testId="app-settings" close={app.here.on || app.elsewhere.length > 0}>
      <RunHere app={app} />
      <Card title="ARIAs on other computers" testId="app-settings-elsewhere">
        {app.elsewhere.length === 0 && <p className="text-xs text-muted">None yet.</p>}
        {app.elsewhere.map((one) => (
          <One key={one.id} one={one} />
        ))}
        <Button testId="app-settings-add" onClick={() => tell({ do: "panel", panel: { show: "add" } })}>
          Add an ARIA…
        </Button>
      </Card>
      {app.desktop && <Desktop desktop={app.desktop} linux={app.keys !== undefined} />}
      {app.keys && <Keys keys={app.keys} change={(to) => ask({ do: "keys", to })} remote={false} />}
      {app.desktop && <Version app={app} desktop={app.desktop} />}
    </Screen>
  );
}

function RunHere({ app: { here, elsewhere } }: { app: AppShellState }) {
  const { busy, error, run } = useAsk();
  const [sure, setSure] = useState(false);
  const off = async (whenIdle: boolean) => {
    setSure(false);
    await run({ do: "here", on: false, whenIdle });
  };
  return (
    <Card title="ARIA on this computer" testId="app-settings-here">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          data-testid="run-here"
          checked={here.on && !here.ending}
          disabled={busy}
          onChange={(e) => {
            if (e.target.checked) void run({ do: "here", on: true });
            else setSure(true);
          }}
        />
        Run ARIA on this computer
      </label>
      <p className="text-xs text-muted">
        {here.on
          ? "Its tasks run here, and it watches GitHub and your mail from here. Off, this app only opens ARIAs on other computers. Everything ARIA has here stays."
          : "It's off: no tasks run here, and nothing is watched from here. To run here it needs Copilot and git on this computer."}
      </p>
      {here.ending && (
        <p className="text-xs text-warn" role="status" data-testid="run-here-ending">
          It turns off once its {here.tasks === 1 ? "task is" : `${here.tasks} tasks are`} done.
        </p>
      )}
      {sure && (
        <div className="space-y-2 rounded border border-warn/40 bg-warn/10 p-3 text-xs" data-testid="run-here-sure">
          <p>
            {here.tasks > 0
              ? `${here.tasks === 1 ? "A task is" : `${here.tasks} tasks are`} at work here. Turning ARIA off now stops ${here.tasks === 1 ? "it" : "them"}.`
              : "Nothing is at work here. Automations and reminders of this ARIA wait until you turn it on again."}
            {elsewhere.length === 0 && " You haven't added an ARIA on another computer yet."}
          </p>
          <div className="flex flex-wrap gap-2">
            {here.tasks > 0 && (
              <Button testId="run-here-when-done" primary onClick={() => void off(true)}>
                Turn off when they&apos;re done
              </Button>
            )}
            <Button testId="run-here-off" primary={here.tasks === 0} onClick={() => void off(false)}>
              Turn off now
            </Button>
            <Button testId="run-here-keep" onClick={() => setSure(false)}>
              Leave it on
            </Button>
          </div>
        </div>
      )}
      <Wrong error={error} testId="run-here-error" />
    </Card>
  );
}

/** A field with its own Save, which is there once it's something else. */
function Field({ label, value, testId, save, fits = (text) => text !== "", hint, placeholder }: { label: string; value: string; testId: string; save: (text: string) => Promise<boolean>; fits?: (text: string) => boolean; hint?: ReactNode; placeholder?: string }) {
  const [text, setText] = useState(value);
  const next = text.trim();
  return (
    <form
      className="text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        if (fits(next) && next !== value) void save(next);
      }}
    >
      <label className="block font-medium">
        {label}
        <span className="mt-1 flex items-center gap-2">
          <input data-testid={testId} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} autoComplete="off" spellCheck={false} className={FIELD} />
          {next !== value && (
            <Button testId={`${testId}-save`} type="submit" primary disabled={!fits(next)}>
              Save
            </Button>
          )}
        </span>
      </label>
      {hint && <p className="mt-1 text-muted">{hint}</p>}
    </form>
  );
}

function One({ one }: { one: ElsewhereAria }) {
  const { error, run } = useAsk();
  const [sure, setSure] = useState(false);
  return (
    <details className="rounded border border-line bg-canvas/50 p-3" data-testid="elsewhere-one" data-name={one.name}>
      <summary className="cursor-pointer font-medium wrap-anywhere">
        {one.name} <span className="font-normal text-muted">{new URL(one.address).host}</span>
      </summary>
      <div className="space-y-3 pt-3">
        <Field label="Name" value={one.name} testId="elsewhere-name" fits={(text) => text !== "" && text.length <= 40} save={(name) => run({ do: "rename", id: one.id, name })} />
        <Field key={one.address} label="Address" value={one.address} testId="elsewhere-address" save={(address) => run({ do: "move", id: one.id, address })} hint="For when it moved. The app only takes an address where the same ARIA answers." />
        <SshField one={one} save={(name) => run({ do: "ssh", id: one.id, name })} />
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" data-testid="elsewhere-microphone" checked={one.microphone} onChange={(e) => void run({ do: "microphone", id: one.id, on: e.target.checked })} />
          Its page may use this computer&apos;s microphone, for push-to-talk
        </label>
        {sure ? (
          <div className="space-y-2 text-xs">
            <p>This app forgets its key. On {one.name} it stays in the list of devices until you remove it there.</p>
            <div className="flex gap-2">
              <Button testId="elsewhere-remove-sure" primary onClick={() => void run({ do: "remove", id: one.id })}>
                Remove {one.name}
              </Button>
              <Button testId="elsewhere-remove-keep" onClick={() => setSure(false)}>
                Keep it
              </Button>
            </div>
          </div>
        ) : (
          <Button testId="elsewhere-remove" onClick={() => setSure(true)}>
            Remove…
          </Button>
        )}
        <Wrong error={error} testId="elsewhere-error" />
      </div>
    </details>
  );
}

export function SshField({ one, save, suggest }: { one: ElsewhereAria; save: (name: string) => Promise<boolean>; suggest?: boolean }) {
  return (
    <Field
      key={one.ssh ?? ""}
      label={`What SSH calls ${one.name} on this computer`}
      value={one.ssh ?? ""}
      testId="elsewhere-ssh"
      placeholder={suggest ? `aria@${new URL(one.address).hostname}` : "aria@homeserver"}
      fits={(text) => (text === "" && one.ssh !== undefined) || isSshName(text)}
      save={save}
      hint="For opening a task's folder in VS Code here. Only the user ARIA runs as there can read it, so it has to sign in as that one."
    />
  );
}

function Desktop({ desktop, linux }: { desktop: AppDesktop; linux: boolean }) {
  const set = (patch: Partial<AppDesktop>) => tell({ do: "desktop", patch });
  const box = (name: "startAtLogin" | "startMinimized" | "quickPromptHotkey", label: string) => (
    <label className="flex items-center gap-2">
      <input type="checkbox" data-testid={`app-${name}`} checked={desktop[name]} onChange={(e) => set({ [name]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <Card title="Desktop & shortcuts" testId="app-desktop">
      {box("startAtLogin", "Start the app when I sign in")}
      {box("startMinimized", "Start it without its window then")}
      {box("quickPromptHotkey", "Ctrl+Alt+Space opens the quick prompt from any program")}
      {!linux && (
        <label className="flex flex-wrap items-center gap-2 text-xs">
          Open emails in
          <select data-testid="app-outlookOpenIn" value={desktop.outlookOpenIn} onChange={(e) => set({ outlookOpenIn: e.target.value as AppDesktop["outlookOpenIn"] })} className="rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent">
            <option value="browser">The browser</option>
            <option value="window">A window of its own (Microsoft Edge)</option>
          </select>
        </label>
      )}
      {linux && (
        <label className="flex flex-wrap items-center gap-2 text-xs">
          When I close the window and there&apos;s no tray
          <select data-testid="app-closeWithoutTray" value={desktop.closeWithoutTray ?? "ask"} onChange={(e) => set({ closeWithoutTray: e.target.value === "ask" ? null : (e.target.value as "keep" | "quit") })} className="rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent">
            <option value="ask">Ask me</option>
            <option value="keep">Keep the app running</option>
            <option value="quit">Quit the app</option>
          </select>
        </label>
      )}
    </Card>
  );
}

function Version({ app, desktop }: { app: AppShellState; desktop: AppDesktop }) {
  const { busy, error, run } = useAsk();
  const [checked, setChecked] = useState(false);
  const { update } = app;
  const status = update?.status;
  const underway = status?.phase === "downloading" || status?.phase === "installing";
  return (
    <Card title="Updates" testId="app-updates">
      <label className="flex items-center gap-2">
        <input type="checkbox" data-testid="app-autoUpdateCheck" checked={desktop.autoUpdateCheck} onChange={(e) => tell({ do: "desktop", patch: { autoUpdateCheck: e.target.checked } })} />
        Look for a newer version of the app by itself
      </label>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Button testId="app-check" disabled={busy} onClick={() => void run({ do: "checkForUpdates" }).then(setChecked)}>
          {busy ? "Checking…" : "Check now"}
        </Button>
        <span>
          You have {app.productName} v{app.version}.
        </span>
        {checked && !update && <span className="text-ok">That&apos;s the latest.</span>}
      </div>
      {update && (
        <div className="flex flex-wrap items-center gap-2 text-xs" role="status" data-testid="app-update" data-phase={status?.phase}>
          <span className="text-warn">
            {status?.phase === "downloading" ? `Downloading v${update.version}…` : status?.phase === "installing" ? `Installing v${update.version}…` : `v${update.version} is available.`}
          </span>
          <Button testId="app-update-now" primary disabled={underway} onClick={() => tell({ do: "installUpdate" })}>
            {update.canInstall ? "Update now" : "Open its page"}
          </Button>
        </div>
      )}
      <Wrong error={error ?? (status?.phase === "failed" ? status.reason : null)} testId="app-update-error" />
    </Card>
  );
}
