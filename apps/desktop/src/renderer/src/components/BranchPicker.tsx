import type { BranchList, TaskLocation } from "@aria/protocol";
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { branchGroups, isLinkOrPr, type BranchRow, type FirstBranch } from "../branches";
import { isPhone } from "../phone";

/** The list's width next to the other settings; a narrow pane gets all of its own. */
const WIDTH = 416;

/**
 * The branches of a project, read when the list opens: first what git has here, then what the remotes answer. Until they
 * have, a list that was there already stays.
 */
function useBranches(repoId: number) {
  const [list, setList] = useState<BranchList | null>(null);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Which reading counts: a later one, or leaving the page, drops the answers of those before. */
  const current = useRef(0);
  useEffect(
    () => () => {
      current.current++;
    },
    [],
  );
  const read = () => {
    const reading = ++current.current;
    const counts = () => current.current === reading;
    setAsking(true);
    setFailed(false);
    window.aria.listBranches({ repoId }).then(
      (here) => counts() && setList((shown) => shown ?? here),
      () => {
        // The one below reads the same and says so.
      },
    );
    window.aria.listBranches({ repoId, remotes: true }).then(
      (all) => {
        if (!counts()) return;
        setList(all);
        setAsking(false);
      },
      () => {
        if (!counts()) return;
        setFailed(true);
        setAsking(false);
      },
    );
  };
  return { list, asking, failed, read };
}

/**
 * The branch a session starts from (docs/branch-picker-plan.md): a field with the project's branches under it. It takes what
 * isn't in the list as well: a link to a branch or a pull request, `pr:<number>`, or a name.
 */
export function BranchPicker({ repoId, where, value, first, onChange }: { repoId: number; where: TaskLocation; value: string; first: FirstBranch; onChange: (base: string) => void }) {
  const { list, asking, failed, read } = useBranches(repoId);
  const [open, setOpen] = useState(false);
  /** You typed since it opened: until then a branch that's in the field already doesn't filter the list. */
  const [typed, setTyped] = useState(false);
  /** The row the arrow keys are on, by its base: the list can grow above it. */
  const [active, setActive] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();

  const groups = open ? branchGroups(list, { first, where, query: typed ? value : "", now: Date.now() }) : [];
  const rows = groups.flatMap((g) => g.rows).filter((r) => !r.disabled);
  // What you typed picks the branch of that name, else the first that has it in its name.
  const suggested = typed && value.trim() ? (rows.find((r) => r.name === value.trim() || r.base === value.trim()) ?? rows[0]) : rows.find((r) => r.base === value);
  const on = rows.find((r) => r.base === active) ?? suggested;
  const optionId = (row: BranchRow) => `${id}-${row.base}`;

  const show = () => {
    if (open) return;
    setOpen(true);
    setTyped(false);
    setActive(null);
    read();
  };
  const pick = (row: BranchRow) => {
    onChange(row.base);
    setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show();
      const at = on ? rows.indexOf(on) : -1;
      const next = e.key === "ArrowDown" ? at + 1 : at < 0 ? rows.length - 1 : at - 1;
      setActive(rows[(next + rows.length) % rows.length]?.base ?? null);
    } else if (open && e.key === "Enter") {
      e.preventDefault();
      if (on) pick(on);
      else setOpen(false);
    } else if (open && e.key === "Escape") {
      // Only the list: Escape on the page leaves it (App.tsx).
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className="relative phone:w-full">
      <label className="inline-flex items-center gap-1 phone:w-full rounded-md border border-line bg-panel pl-2 text-xs text-muted focus-within:border-accent hover:border-accent/60">
        from
        <input
          ref={field}
          role="combobox"
          aria-label="Start from branch"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && on ? optionId(on) : undefined}
          autoComplete="off"
          spellCheck={false}
          data-testid="new-session-base"
          className="min-w-32 max-w-64 field-sizing-content phone:max-w-none phone:flex-1 bg-transparent py-1 text-fg outline-none placeholder:text-fg/70"
          value={value}
          onChange={(e) => {
            show();
            setTyped(true);
            setActive(null);
            onChange(e.target.value);
          }}
          onClick={show}
          onKeyDown={onKeyDown}
          onBlur={() => setOpen(false)}
          placeholder={first.name || "default branch"}
          title={value || "A branch, a link to a branch or a pull request on GitHub, or pr:<number>"}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Show the branches"
          data-testid="new-session-base-toggle"
          // The field keeps the focus, or gets it: the keys and leaving it work the same then.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open) return setOpen(false);
            field.current?.focus();
            show();
          }}
          className="inline-flex items-center justify-center self-stretch pl-0.5 pr-1.5 hover:text-fg"
        >
          <ChevronDown className="h-3 w-3" />
        </button>
      </label>
      {open && (
        <Popup loaded={list !== null} id={`${id}-list`}>
          {typed && isLinkOrPr(value) ? (
            <Line>{where === "cloud" ? "A cloud session starts from a branch on GitHub: give its name." : "ARIA fetches this when the session starts."}</Line>
          ) : (
            <>
              {groups.map((group) => (
                <div key={group.label ?? ""} role="group" aria-label={group.label ?? "Without picking one"} className="py-0.5">
                  {group.label && <div className="px-2.5 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted">{group.label}</div>}
                  {group.rows.map((row) => (
                    <Option key={row.base} id={optionId(row)} row={row} active={row === on} onPick={() => pick(row)} />
                  ))}
                  {group.more > 0 && <Line>{`${group.more} more: type a part of the name`}</Line>}
                </div>
              ))}
              {list && groups.length === 0 && <Line testId="new-session-base-none">No branch has this in its name. You can still start: ARIA looks for one with exactly this name.</Line>}
              {list?.omitted !== undefined && <Line>{`${list.omitted} older branches aren't in this list: type the whole name.`}</Line>}
            </>
          )}
          {asking && <Line>{list ? "Asking the remote for its branches…" : "Reading the branches…"}</Line>}
          {!asking && list?.problem && <Line testId="new-session-base-problem">{`${list.problem}: its branches are as of the last fetch.`}</Line>}
          {!asking && failed && <Line testId="new-session-base-problem">ARIA couldn&apos;t read this project&apos;s branches. You can type one.</Line>}
        </Popup>
      )}
    </div>
  );
}

/** Under the field, within the page's width; on a phone it takes its own place on the page, so the keyboard doesn't cover it. */
function Popup({ id, loaded, children }: { id: string; loaded: boolean; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    const page = element.current?.closest("fieldset")?.getBoundingClientRect();
    const field = element.current?.parentElement?.getBoundingClientRect();
    if (!page || !field || isPhone()) return;
    const width = Math.min(WIDTH, page.width);
    setPlace({ width, left: Math.min(0, page.right - field.left - width) });
  }, []);
  // In a low window it opens below what you see.
  useEffect(() => {
    // In braces: Chromium's scrollIntoView returns a promise, which React would take for the effect's cleanup.
    element.current?.scrollIntoView({ block: "nearest" });
  }, [loaded, place]);
  return (
    <div
      ref={element}
      id={id}
      role="listbox"
      aria-label="Branches"
      data-testid="new-session-base-list"
      style={place}
      // A click in it, on its scroll bar too, doesn't take the focus from the field: that would close it.
      onMouseDown={(e) => e.preventDefault()}
      className="absolute top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-line bg-panel p-1 text-xs shadow-lg phone:static phone:w-full"
    >
      {children}
    </div>
  );
}

function Option({ id, row, active, onPick }: { id: string; row: BranchRow; active: boolean; onPick: () => void }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) element.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <div
      ref={element}
      id={id}
      role="option"
      aria-selected={active}
      aria-disabled={row.disabled}
      data-testid="new-session-base-option"
      data-base={row.base}
      title={row.name}
      onClick={row.disabled ? undefined : onPick}
      className={`flex items-center gap-3 rounded px-2.5 py-1.5 phone:min-h-11 ${row.disabled ? "text-muted opacity-60" : `cursor-pointer text-fg ${active ? "bg-raised" : "hover:bg-raised"}`}`}
    >
      <span className="min-w-0 flex-1 truncate font-mono">{row.name}</span>
      {row.note && <span className="shrink-0 text-[11px] text-muted">{row.note}</span>}
      {row.when && <span className="min-w-16 shrink-0 whitespace-nowrap text-right text-[11px] text-muted">{row.when}</span>}
    </div>
  );
}

function Line({ children, testId }: { children: string | string[]; testId?: string }) {
  return (
    <div className="px-2.5 py-1 text-[11px] text-muted" data-testid={testId}>
      {children}
    </div>
  );
}
