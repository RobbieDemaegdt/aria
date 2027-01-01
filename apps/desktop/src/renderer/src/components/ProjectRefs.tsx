/**
 * The projects in a message to ARIA, shown while you type it (docs/chat-project-target-plan.md, D128): a dotted underline under a
 * project's name in plain words, a filled label for a `#project` reference, the list that `#` opens, and a line that says it
 * in words. Used by the chat's composer and the quick prompt bar. The labels and the line also show the worker profile
 * (ProfileRefs.tsx, D132).
 */
import { matchedProjects, matchProjects, profileReferences, projectCandidates, projectReference, referenceAt, withoutProfileReferences, type Project, type ProjectMatch, type Task } from "@aria/protocol";
import { FolderGit2 } from "lucide-react";
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useAria } from "../store";

type Field = HTMLTextAreaElement | HTMLInputElement;

/** A message that starts with `@task` goes straight to that task: ARIA doesn't read it, so its projects aren't shown. */
export function goesToTask(text: string, tasks: readonly Pick<Task, "slug">[]): boolean {
  const slug = /^\s*@([\w.-]+)\s/.exec(text)?.[1]?.toLowerCase();
  return slug !== undefined && tasks.some((t) => t.slug.toLowerCase() === slug);
}

/** The project list for what's being typed: after `#` anywhere, and after an `@` that starts the message (below the tasks). */
export function projectOptions(text: string, cursor: number, projects: readonly Project[]): { projects: Project[]; start: number; end: number; typed: string } | undefined {
  const at = referenceAt(text, cursor);
  if (at) {
    const found = projectCandidates(projects, at.query);
    return found.length > 0 ? { projects: found, start: at.start, end: at.end, typed: text.slice(at.start, cursor) } : undefined;
  }
  const mention = /^@([^\s@]*)$/.exec(text);
  if (!mention) return undefined;
  const found = projectCandidates(projects, mention[1]!, 4);
  return found.length > 0 ? { projects: found, start: 0, end: text.length, typed: text } : undefined;
}

/** The text with `reference` in the place of `start` to `end`, and a space after it, and where the cursor goes. */
export function withReference(text: string, start: number, end: number, reference: string, space = true): { text: string; cursor: number } {
  const after = text.slice(end);
  const gap = space && !/^\s/.test(after) ? " " : "";
  return { text: text.slice(0, start) + reference + gap + after, cursor: start + reference.length + (space ? 1 : 0) };
}

export interface ProjectRefs {
  matches: ProjectMatch<Project>[];
  /** The projects in the list, with the reference a pick writes. */
  options: Array<{ project: Project; reference: string }>;
  /** What's typed is already the whole reference of the first option, so Enter sends. */
  complete: boolean;
  pick: (index: number) => void;
  /** Writes the reference of `project` in the place of these words. */
  use: (match: ProjectMatch<Project>, project: Project) => void;
  /** For the field's onSelect and onChange. */
  cursorMoved: (field: Field) => void;
}

/** The part of the line that says which worker profile a session starts with (ProfileRefs.tsx). */
export interface ProfileSegment {
  /** There's a `!` in the message: the line shows, also without a project. */
  referred: boolean;
  /** "with Deep", ending the sentence about the project. */
  sentence: ReactNode;
  /** "Profile: Deep", where there's no such sentence. */
  label: ReactNode;
  /** The profiles to take instead, as buttons. */
  offers: ReactNode;
}

/** `off`: what's typed isn't for ARIA (a reply to a task, a `/command`). `closedFor`: the text the list was closed for with Esc. */
export function useProjectRefs(options: { text: string; setText: (text: string) => void; field: RefObject<Field | null>; off: boolean; closedFor: string | null }): ProjectRefs {
  const { text, setText, field } = options;
  const projects = useAria((s) => s.projects);
  const profiles = useAria((s) => s.profiles);
  const tasks = useAria((s) => s.tasks);
  const off = options.off || goesToTask(text, tasks);
  const [cursor, setCursor] = useState(text.length);
  // The text a click on "Use #billing" left: the cursor may be right behind it, and there's nothing more to pick.
  const [used, setUsed] = useState<string | null>(null);
  // Where the cursor goes once the text with the reference is in the field.
  const next = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (next.current === null) return;
    field.current?.setSelectionRange(next.current, next.current);
    setCursor(next.current);
    next.current = null;
  }, [text, field]);

  // A `!quick` isn't a word about a project of that name.
  const matches = useMemo(() => (off ? [] : matchProjects(withoutProfileReferences(text, profiles), projects)), [off, text, profiles, projects]);
  const open = useMemo(() => (off || text === options.closedFor || text === used ? undefined : projectOptions(text, Math.min(cursor, text.length), projects)), [off, text, options.closedFor, used, cursor, projects]);
  const shown = (open?.projects ?? []).map((project) => ({ project, reference: projectReference(project, projects)! }));
  const write = (start: number, end: number, reference: string, space: boolean) => {
    const written = withReference(text, start, end, reference, space);
    next.current = written.cursor;
    setText(written.text);
    field.current?.focus();
    return written.text;
  };
  return {
    matches,
    options: shown,
    complete: open !== undefined && open.typed.toLowerCase() === shown[0]?.reference.toLowerCase(),
    pick: (index) => {
      const option = shown[index];
      if (open && option) write(open.start, open.end, option.reference, true);
    },
    use: (match, project) => {
      const reference = projectReference(project, projects);
      // `#tower` that fits two projects: the # is already there.
      const start = text[match.start - 1] === "#" ? match.start - 1 : match.start;
      if (reference) setUsed(write(start, match.end, reference, false));
    },
    cursorMoved: (el) => setCursor(el.selectionStart ?? el.value.length),
  };
}

const REFERENCE = "rounded bg-accent/25 ring-1 ring-accent/70";
const WORDS = "underline decoration-accent decoration-dotted decoration-2 underline-offset-4";

interface Mark {
  start: number;
  end: number;
  testid: string;
  look: string;
}

/** The text in pieces, the marked parts in a `mark`. Neither look may change a letter's width: the layer lies behind the field's own text. */
function marked(text: string, marks: readonly Mark[]): ReactNode {
  let at = 0;
  return marks.map((mark) => {
    const before = text.slice(at, mark.start);
    at = mark.end;
    return (
      <Fragment key={mark.start}>
        {before}
        <mark data-testid={mark.testid} className={`text-transparent ${mark.look}`}>
          {text.slice(mark.start, mark.end)}
        </mark>
      </Fragment>
    );
  });
}

type Span = { start: number; end: number };

/** Both kinds of reference as marks, in the order of the text. */
const inOrder = (projects: readonly ProjectMatch<Project>[], profiles: readonly Span[]): Mark[] =>
  [
    ...projects.map(({ start, end, kind }) => ({ start, end, testid: kind === "reference" ? "project-ref" : "project-words", look: kind === "reference" ? REFERENCE : `bg-transparent ${WORDS}` })),
    ...profiles.map(({ start, end }) => ({ start, end, testid: "profile-ref", look: REFERENCE })),
  ].sort((a, b) => a.start - b.start);

const NONE: readonly Span[] = [];

/**
 * A text field can't colour a part of its text, so the marks are on a layer behind it, with the same text in the same place. The
 * field's font and spacing are copied from it, so they fit whatever the page's size makes of them. `children` is the field.
 */
export function MarkedField({ text, matches, profiles = NONE, field, oneLine = false, className = "", children }: { text: string; matches: readonly ProjectMatch<Project>[]; profiles?: readonly Span[]; field: RefObject<Field | null>; oneLine?: boolean; className?: string; children: ReactNode }) {
  const layer = useRef<HTMLDivElement>(null);
  const marks = inOrder(matches, profiles);
  const shown = marks.length > 0;
  useLayoutEffect(() => {
    const el = field.current;
    const back = layer.current;
    if (!shown || !el || !back) return;
    const fit = () => {
      const style = getComputedStyle(el);
      for (const name of ["font", "fontKerning", "fontFeatureSettings", "letterSpacing", "wordSpacing", "lineHeight", "tabSize", "textIndent", "paddingTop", "paddingBottom", "paddingLeft"] as const) back.style[name] = style[name];
      // The scrollbar takes its width from the text.
      back.style.paddingRight = `${parseFloat(style.paddingRight) + el.offsetWidth - el.clientWidth}px`;
      scroll();
    };
    const scroll = () => {
      back.scrollTop = el.scrollTop;
      back.scrollLeft = el.scrollLeft;
    };
    fit();
    const size = new ResizeObserver(fit);
    size.observe(el);
    // A one-line field scrolls along with the cursor, not always with an event of its own.
    const events = ["scroll", "input", "keyup", "select", "pointerup"] as const;
    for (const name of events) el.addEventListener(name, scroll);
    return () => {
      size.disconnect();
      for (const name of events) el.removeEventListener(name, scroll);
    };
  }, [shown, text, field]);
  const last = marks.at(-1);
  return (
    <div className={`relative ${className}`}>
      {last && (
        <div ref={layer} aria-hidden="true" data-testid="project-marks" className={`pointer-events-none absolute inset-0 overflow-hidden text-transparent ${oneLine ? "whitespace-pre" : "whitespace-pre-wrap wrap-break-word"}`}>
          {marked(text, marks)}
          {text.slice(last.end)}
          {/* A last empty line has a height in the field, and here only with something on it. */}
          {oneLine ? null : "\n"}
        </div>
      )}
      {children}
    </div>
  );
}

/** Your sent message, with the projects and the profile you referred to as labels. `routine`: nothing holds its `!`. */
export function WithReferences({ text, routine = false }: { text: string; routine?: boolean }) {
  const projects = useAria((s) => s.projects);
  const profiles = useAria((s) => s.profiles);
  const marks = useMemo(
    () => inOrder(matchProjects(withoutProfileReferences(text, profiles), projects).filter((m) => m.kind === "reference"), routine ? [] : profileReferences(text, profiles)),
    [text, routine, projects, profiles],
  );
  let at = 0;
  return (
    <>
      {marks.map((mark) => {
        const before = text.slice(at, mark.start);
        at = mark.end;
        return (
          <Fragment key={mark.start}>
            {before}
            <span data-testid={mark.testid === "profile-ref" ? "msg-profile" : "msg-project"} className={REFERENCE}>
              {text.slice(mark.start, mark.end)}
            </span>
          </Fragment>
        );
      })}
      {text.slice(at)}
    </>
  );
}

/** The projects in the list, as options of the listbox they're in. `offset`: how many options (tasks) come before them. */
export function ProjectOptions({ refs, picked, offset = 0, className }: { refs: ProjectRefs; picked: number; offset?: number; className: (picked: boolean) => string }) {
  return refs.options.map(({ project, reference }, i) => (
    <button
      key={`project-${project.id}`}
      type="button"
      role="option"
      aria-selected={offset + i === picked}
      data-testid="project-option"
      onMouseDown={(e) => {
        e.preventDefault();
        refs.pick(i);
      }}
      className={className(offset + i === picked)}
    >
      <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="shrink-0 font-mono">{reference}</span>
      <span className="truncate">{project.owner && project.repo ? `${project.owner}/${project.repo}` : project.path}</span>
    </button>
  ));
}

const listed = (names: ReactNode[]): ReactNode[] => names.flatMap((name, i) => (i === 0 ? [name] : [i === names.length - 1 ? " or " : ", ", name]));

/**
 * What the marks say, in words: which project a session would start in, or which one your words look like, and on which
 * worker profile. Nothing without a project or a `!`.
 */
export function ProjectLine({ refs, profile, className = "" }: { refs: ProjectRefs; profile?: ProfileSegment | undefined; className?: string }) {
  const projects = useAria((s) => s.projects);
  if (refs.matches.length === 0 && !profile?.referred) return null;
  const only = matchedProjects(refs.matches, "reference");
  // Each project your words fit and you haven't referred to, with the first words that do.
  const offers = matchedProjects(refs.matches, "words")
    .filter((p) => !only.includes(p) && projectReference(p, projects))
    .map((project) => ({ project, match: refs.matches.find((m) => m.kind === "words" && m.projects.includes(project))! }));
  const shown = offers.slice(0, 4);
  // One sentence with the profile, unless the projects are still a guess or a question.
  const sentence = only.length > 0 || refs.matches.length === 0;
  const name = (p: Project) => (
    <span key={p.id} className="font-medium text-fg">
      {p.name}
    </span>
  );
  return (
    <div role="status" data-testid="project-line" className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 ${className}`}>
      {sentence ? (
        <span>
          If this starts a session, it starts{only.length > 0 && <> in {listed(only.map(name))}</>}
          {profile && <> {profile.sentence}</>}
        </span>
      ) : offers.length === 1 ? (
        <span>Looks like project {name(offers[0]!.project)}</span>
      ) : (
        <span>Which project?</span>
      )}
      {shown.map(({ project, match }) => (
        <button
          key={project.id}
          type="button"
          data-testid="project-use"
          title={`Refer to ${project.name} (${project.path}): a session for this message then starts there`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => refs.use(match, project)}
          className="flex items-center gap-1 rounded border border-line px-1.5 py-px text-[11px] leading-4 text-muted hover:border-accent hover:text-fg"
        >
          {only.length > 0 ? "Also" : offers.length === 1 ? "Use" : ""}
          <span className="font-mono">{projectReference(project, projects)}</span>
        </button>
      ))}
      {offers.length > shown.length && <span>and {offers.length - shown.length} more: type # to pick one</span>}
      {!sentence && profile && <span>· {profile.label}</span>}
      {profile?.offers}
    </div>
  );
}
