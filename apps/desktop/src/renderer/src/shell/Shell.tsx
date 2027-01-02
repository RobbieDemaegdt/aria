/**
 * The app's window (docs/linux-plan.md, "The app on another ARIA"): ARIA here, and from the first ARIA elsewhere on a strip at the side with all of
 * them. The page of one elsewhere lies over this one, next to the strip (main/elsewhere). What's here says which one you're in, and shows
 * the app's own screens: adding one, one that doesn't answer, the app's settings.
 */
import { HERE, HERE_NAME, STRIP_WIDTH, type AppShellState, type ElsewhereAria } from "@aria/protocol";
import { LoaderCircle, Monitor, Plus, Settings } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { App } from "../App";
import { Button } from "../components/CardParts";
import { useAria } from "../store";
import { AddAria } from "./AddAria";
import { AppSettings, SshField } from "./AppSettings";
import { FirstStart } from "./FirstStart";
import { Screen } from "./parts";
import { ask, tell, useShell } from "./state";

export function Shell() {
  const app = useShell();
  const panel = app && screenOf(app);
  const covered = panel !== undefined || (app !== undefined && app.selected !== HERE);

  useEffect(() => {
    if (!covered) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) tell({ do: "panel" });
      // ARIA here is behind this screen: its shortcuts aren't for now. React has had the key already.
      event.stopPropagation();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [covered]);

  if (!app) return null;
  if (app.first) return <FirstStart app={app} />;
  const strip = app.elsewhere.length > 0 || !app.here.on || app.panel !== undefined;
  return (
    <div className="flex h-full">
      {strip && <Strip app={app} />}
      <div className="relative min-w-0 flex-1">
        {app.here.on && (
          // It stays as it is behind another one: where you were, and what you were typing.
          <div className="absolute inset-0" inert={covered} style={covered ? { visibility: "hidden" } : undefined} data-testid="aria-here">
            <App />
          </div>
        )}
        {panel && <div className="absolute inset-0">{panel}</div>}
      </div>
    </div>
  );
}

/** The app's own screen now, when it's not an ARIA's. */
function screenOf(app: AppShellState): ReactNode | undefined {
  const { panel } = app;
  if (panel?.show === "add") return <AddAria app={app} />;
  if (panel?.show === "app") return <AppSettings app={app} />;
  const one = app.elsewhere.find(({ id }) => id === (panel?.show === "ssh" ? panel.id : app.selected));
  if (panel?.show === "ssh" && one) return <SshName one={one} />;
  if (one) return <Waiting one={one} />;
  // Nothing here, and nothing elsewhere yet.
  return app.here.on ? undefined : <AddAria app={app} />;
}

const initials = (name: string): string => {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return ((words.length > 1 ? words[0]![0]! + words[1]![0]! : words[0]?.slice(0, 2)) ?? "?").toUpperCase();
};

const SAYS: Record<ElsewhereAria["link"], string> = {
  connecting: "connecting",
  open: "",
  away: "doesn't answer",
  stranger: "something else answers there",
  removed: "doesn't know this app anymore",
  locked: "your keyring is locked",
};

function Strip({ app }: { app: AppShellState }) {
  const here = useAria((s) => s.tasks);
  const own = here.filter((task) => ["waiting_input", "waiting_permission", "waiting_plan", "waiting_budget", "interrupted"].includes(task.state)).length;
  return (
    <nav aria-label="Your ARIAs" data-testid="strip" style={{ width: STRIP_WIDTH }} className="flex shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-line bg-panel py-3">
      {app.here.on && (
        <Place id={HERE} name={HERE_NAME} count={own} selected={!app.panel && app.selected === HERE}>
          <Monitor className="h-4.5 w-4.5" />
        </Place>
      )}
      {app.elsewhere.map((one) => (
        <Place key={one.id} id={one.id} name={one.name} count={one.needsYou} says={SAYS[one.link]} selected={!app.panel && app.selected === one.id}>
          {initials(one.name)}
        </Place>
      ))}
      <Tool label="Add an ARIA…" testId="strip-add" on={app.panel?.show === "add"} onClick={() => tell({ do: "panel", panel: { show: "add" } })}>
        <Plus className="h-4.5 w-4.5" />
      </Tool>
      <span className="flex-1" />
      <Tool label="The app's settings" testId="strip-settings" on={app.panel?.show === "app"} onClick={() => tell({ do: "panel", panel: { show: "app" } })}>
        <Settings className="h-4.5 w-4.5" />
      </Tool>
    </nav>
  );
}

function Place({ id, name, count, says = "", selected, children }: { id: string; name: string; count: number; says?: string; selected: boolean; children: ReactNode }) {
  const label = [name, says, count > 0 ? `${count} need${count === 1 ? "s" : ""} you` : ""].filter(Boolean).join(", ");
  return (
    <button
      type="button"
      data-testid="strip-aria"
      data-name={name}
      data-selected={selected}
      aria-current={selected ? "page" : undefined}
      aria-label={label}
      title={`${label}\nCtrl+Tab: the next one`}
      onClick={() => tell({ do: "select", id })}
      className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${selected ? "bg-accent text-white" : "bg-raised text-muted hover:text-fg"} ${says ? "opacity-60" : ""}`}
    >
      {selected && <span className="absolute -left-2 h-6 w-1 rounded-r bg-accent" />}
      {children}
      {count > 0 && <span className="absolute -right-1 -top-1 min-w-4.5 rounded-full bg-warn px-1 text-center text-[11px] leading-4.5 text-canvas">{count > 99 ? "99+" : count}</span>}
    </button>
  );
}

const Tool = ({ label, testId, on, onClick, children }: { label: string; testId: string; on: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-label={label} title={label} data-testid={testId} aria-pressed={on} onClick={onClick} className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${on ? "bg-raised text-fg" : "text-muted hover:bg-raised hover:text-fg"}`}>
    {children}
  </button>
);

/** One that isn't open, and why. */
function Waiting({ one }: { one: ElsewhereAria }) {
  const again = (
    <Button testId="elsewhere-again" primary={one.link === "away"} onClick={() => tell({ do: "retry", id: one.id })}>
      Try again now
    </Button>
  );
  const add = (
    <Button testId="elsewhere-add-again" primary onClick={() => tell({ do: "panel", panel: { show: "add" } })}>
      Add it again
    </Button>
  );
  const settings = (
    <Button testId="elsewhere-settings" onClick={() => tell({ do: "panel", panel: { show: "app" } })}>
      Its settings
    </Button>
  );
  const { host } = new URL(one.address);
  return (
    <div className="flex h-full items-center justify-center p-6" data-testid="elsewhere-waiting" data-link={one.link}>
      <div className="max-w-md space-y-3 text-center text-sm">
        <h1 className="text-lg font-semibold wrap-anywhere">{one.name}</h1>
        {(one.link === "connecting" || one.link === "open") && (
          <p className="flex items-center justify-center gap-2 text-muted">
            <LoaderCircle className="h-4 w-4 animate-spin" /> Opening {host}…
          </p>
        )}
        {one.link === "away" && (
          <>
            <p className="text-muted">It doesn&apos;t answer at {host}. It may be off, or this computer isn&apos;t on its network or your VPN. The app keeps trying.</p>
            <div className="flex justify-center gap-2">
              {again}
              {settings}
            </div>
          </>
        )}
        {one.link === "stranger" && (
          <>
            <p className="text-bad">Something else answers at {host} than the ARIA you added.</p>
            <p className="text-muted">
              That&apos;s so when its certificate was made again, when another computer has that address now, or when somebody is in between. The app didn&apos;t open it and didn&apos;t send it your key. When you know why, add it again with a new link from there.
            </p>
            <div className="flex justify-center gap-2">
              {add}
              {again}
              {settings}
            </div>
          </>
        )}
        {one.link === "removed" && (
          <>
            <p className="text-muted">{one.name} doesn&apos;t know this app anymore. It was removed there, or not used for 90 days. Add it again, and it keeps its name here.</p>
            <div className="flex justify-center gap-2">
              {add}
              {settings}
            </div>
          </>
        )}
        {one.link === "locked" && (
          <>
            <p className="text-muted">The app can&apos;t reach its key to {one.name}: your keyring is locked, or the key was made on another computer.</p>
            <div className="flex justify-center gap-2">
              <Button testId="elsewhere-unlock" primary onClick={() => void ask({ do: "keys", to: "unlock" }).then(() => ask({ do: "retry", id: one.id }))}>
                Try again
              </Button>
              {add}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** The first time you open a task's folder of one elsewhere. */
const SshName = ({ one }: { one: ElsewhereAria }) => (
  <Screen title="VS Code over SSH" testId="elsewhere-ssh-screen" close>
    <p className="text-muted">The task&apos;s folder is on {one.name}. VS Code on this computer opens it over SSH. You say once how to get there.</p>
    <SshField one={one} suggest save={(name) => ask({ do: "ssh", id: one.id, name }).then((failed) => failed === null)} />
  </Screen>
);
