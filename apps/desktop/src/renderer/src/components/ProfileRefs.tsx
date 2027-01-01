/**
 * The worker profile a message to ARIA asks for, shown while you type it (docs/chat-profile-choice-plan.md, D132): the list
 * that `!` opens, and what the line under the field says about the profile a session for the message starts with. The text is
 * read as the engine reads it (protocol's profile-match.ts). Used by the chat's composer and the quick prompt bar, next to
 * ProjectRefs, which draws the labels and the line.
 */
import { profileCandidates, profileReference, profileReferenceAt, readProfiles, type Profile, type ProfileReference } from "@aria/protocol";
import { Gauge } from "lucide-react";
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useAria } from "../store";
import { goesToTask, withReference, type ProfileSegment } from "./ProjectRefs";

type Field = HTMLTextAreaElement | HTMLInputElement;

export interface ProfileRefs {
  /** The `!profile` references in the message. */
  references: ProfileReference<Profile>[];
  /** The profiles in the list, with the reference a pick writes. */
  options: Array<{ profile: Profile; reference: string }>;
  /** Only `!` is typed: nothing in the list is picked yet, so Enter still sends ("Merci !"). */
  bare: boolean;
  /** What's typed is already the whole reference of the first option, so Enter sends. */
  complete: boolean;
  pick: (index: number) => void;
  /** For the field's onSelect and onChange. */
  cursorMoved: (field: Field) => void;
  /** What the line says of the profile. Undefined when the message isn't for ARIA, or there's nothing to say. */
  segment: ProfileSegment | undefined;
}

/** More than this and the line is a menu; `!` lists them all. */
const OFFERED = 3;

/** `off` and `closedFor` as for the projects (ProjectRefs.tsx). */
export function useProfileRefs(options: { text: string; setText: (text: string) => void; field: RefObject<Field | null>; off: boolean; closedFor: string | null }): ProfileRefs {
  const { text, setText, field } = options;
  const profiles = useAria((s) => s.profiles);
  const models = useAria((s) => s.models);
  const policy = useAria((s) => s.profilePolicy);
  const tasks = useAria((s) => s.tasks);
  const off = options.off || goesToTask(text, tasks);
  const [cursor, setCursor] = useState(text.length);
  // The text a click on "!deep" left: nothing more to pick there.
  const [used, setUsed] = useState<string | null>(null);
  // Where the cursor goes once the text with the reference is in the field.
  const next = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (next.current === null) return;
    field.current?.setSelectionRange(next.current, next.current);
    setCursor(next.current);
    next.current = null;
  }, [text, field]);

  const reading = useMemo(() => (off ? undefined : readProfiles(text, profiles, models)), [off, text, profiles, models]);
  const open = useMemo(() => {
    if (off || text === options.closedFor || text === used) return undefined;
    const at = profileReferenceAt(text, Math.min(cursor, text.length));
    if (!at) return undefined;
    const found = profileCandidates(profiles, at.query);
    return found.length > 0 ? { ...at, found, typed: text.slice(at.start, cursor) } : undefined;
  }, [off, text, options.closedFor, used, cursor, profiles]);
  const shown = (open?.found ?? []).map((profile) => ({ profile, reference: profileReference(profile, profiles)! }));

  const write = (written: { text: string; cursor: number }) => {
    next.current = written.cursor;
    setText(written.text);
    field.current?.focus();
  };
  // In front of your words: wherever they end, it counts there.
  const add = (reference: string) => {
    const written = `${reference} ${text}`;
    setUsed(written);
    write({ text: written, cursor: reference.length + 1 + (field.current?.selectionStart ?? text.length) });
  };

  const references = reading?.references ?? [];
  return {
    references,
    options: shown,
    bare: open?.query === "",
    complete: open !== undefined && open.query !== "" && open.typed.toLowerCase() === shown[0]?.reference,
    pick: (index) => {
      const option = shown[index];
      if (open && option) write(withReference(text, open.start, open.end, option.reference));
    },
    cursorMoved: (el) => setCursor(el.selectionStart ?? el.value.length),
    segment: reading && segmentOf(reading, profiles, policy, add),
  };
}

/** Which profile a session for this message starts with, and the ones to offer instead. */
function segmentOf(
  reading: ReturnType<typeof readProfiles<Profile>>,
  profiles: readonly Profile[],
  policy: string,
  add: (reference: string) => void,
): ProfileSegment | undefined {
  const fallback = profiles.find((p) => p.isDefault);
  if (!fallback) return undefined;
  const chosen = [...new Map(reading.references.map((r) => [r.profile.id, r.profile])).values()];
  // Only under "me" do your words decide: otherwise ARIA picks, unless you chose with `!`.
  const asked = chosen.length > 0 ? chosen : policy === "me" ? reading.said : [];
  const picked = asked.length === 0 && policy !== "me";
  const guess = asked.length === 0 && policy === "me" ? reading.guess : undefined;
  const offered = asked.length > 0 ? [] : guess ? [guess] : profiles.filter((p) => !p.isDefault).slice(0, OFFERED);
  const names: ReactNode = (asked.length > 0 ? asked : [fallback]).map((p, i) => (
    <Fragment key={p.id}>
      {i > 0 && " or "}
      <span className="font-medium text-fg" data-testid="profile-named">
        {p.name}
      </span>
    </Fragment>
  ));
  const who = policy === "ask" ? "proposes" : "picks";
  const buttons = offered.flatMap((profile) => {
    const reference = profileReference(profile, profiles);
    return reference ? [{ profile, reference }] : [];
  });
  return {
    referred: chosen.length > 0,
    sentence: picked ? `with a profile ARIA ${who}` : <>with {names}</>,
    label: picked ? `Profile: ARIA ${who} it` : <>Profile: {names}</>,
    offers: buttons.length > 0 && (
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        {/* A phone's line has wrapped here: a dot would lead the next one. */}
        <span aria-hidden="true" className="phone:hidden">
          ·
        </span>
        {guess && <span>Sounds like {guess.name}:</span>}
        {buttons.map(({ profile, reference }) => (
          <button
            key={profile.id}
            type="button"
            data-testid="profile-use"
            title={`Use ${profile.name} for a session for this message`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => add(reference)}
            className="rounded border border-line px-1.5 py-px font-mono text-[11px] leading-4 text-muted hover:border-accent hover:text-fg"
          >
            {reference}
          </button>
        ))}
      </span>
    ),
  };
}

/** The profiles in the list, as options of the listbox they're in. `offset`: how many options come before them. */
export function ProfileOptions({ refs, picked, offset = 0, className }: { refs: ProfileRefs; picked: number; offset?: number; className: (picked: boolean) => string }) {
  const models = useAria((s) => s.models);
  return refs.options.map(({ profile, reference }, i) => {
    const model = models.find((m) => m.id === profile.model)?.name ?? profile.model;
    return (
      <button
        key={`profile-${profile.id}`}
        type="button"
        role="option"
        aria-selected={offset + i === picked}
        data-testid="profile-option"
        onMouseDown={(e) => {
          e.preventDefault();
          refs.pick(i);
        }}
        className={className(offset + i === picked)}
      >
        <Gauge className="h-3.5 w-3.5 shrink-0 text-accent" />
        <span className="shrink-0 font-mono">{reference}</span>
        <span className="truncate">{[profile.description, `${model}${profile.reasoningEffort ? ` · ${profile.reasoningEffort}` : ""}`].filter(Boolean).join(" ")}</span>
      </button>
    );
  });
}
