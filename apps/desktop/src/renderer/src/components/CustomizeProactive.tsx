/**
 * Customize › Proactive (docs/proactive-plan.md): what is for you, in rules you can read and change, and what ARIA prepares by itself.
 */
import { MAX_WRITING_NOTES, type OutlookMailTriageMode, type OutlookOpenIn, type SetProactiveInput } from "@aria/protocol";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { isRemote } from "../pc";
import { listOf } from "../proactive";
import { useAria, useHasTracker, useTracker } from "../store";
import { trackerLabel } from "../tracker";
import { FilterRulesSections, HiddenSection, MarkedReadSection } from "./FilterRules";
import { SettingsSection, SettingsStatus } from "./Settings";

type OnSaved = (text: string | null) => void;

const FIELD = "max-w-full rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent";

/** Saves a part of the settings and says so. */
function useSave(onSaved: OnSaved) {
  const setProactive = useAria((s) => s.setProactive);
  return async (patch: SetProactiveInput, done: string) => {
    onSaved(null);
    if (await setProactive(patch)) onSaved(done);
  };
}

/** The master switch, what ARIA did today, and what it may spend and when. */
function OverviewSection({ onSaved }: { onSaved: OnSaved }) {
  const proactive = useAria((s) => s.proactive);
  const save = useSave(onSaved);
  const limits = proactive?.settings.limits;
  const [spend, setSpend] = useState(String(limits?.creditsPerDay ?? 10));
  useEffect(() => setSpend(String(limits?.creditsPerDay ?? 10)), [limits?.creditsPerDay]);
  const [hours, setHours] = useState(limits?.hours ?? { from: "07:00", to: "19:00", workdaysOnly: true });
  useEffect(() => {
    if (limits?.hours) setHours(limits.hours);
  }, [limits?.hours]);
  const amount = Number(spend);
  const validAmount = spend.trim() !== "" && Number.isFinite(amount) && amount >= 0;
  const setHour = (next: typeof hours) => {
    setHours(next);
    if (next.from < next.to) void save({ limits: { hours: next } }, "Working hours saved.");
  };
  const today = proactive?.today;
  return (
    <SettingsSection id="proactive-overview" testId="proactive-overview-section" className="space-y-2">
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" data-testid="proactive-enabled" checked={proactive?.settings.enabled !== false} onChange={(e) => void save({ enabled: e.target.checked }, e.target.checked ? "ARIA prepares things by itself." : "ARIA prepares nothing by itself. Your buttons still work.")} />
        Let ARIA prepare things by itself
      </label>
      <p className="text-xs text-muted">It reads, sorts and drafts. Sending, changing a task or changing code always waits for your click.</p>
      {today && (
        <div className="text-xs" data-testid="proactive-today">
          Today, by itself: {today.plans} plan{today.plans === 1 ? "" : "s"} · {today.drafts} draft{today.drafts === 1 ? "" : "s"} · {today.markedRead} notification{today.markedRead === 1 ? "" : "s"} marked as read · {today.credits.toFixed(2)} of {limits?.creditsPerDay ?? 0} credits
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3 text-xs text-muted">
        <label className="block">
          Credits a day, at most
          <input type="number" min={0} data-testid="proactive-credits" value={spend} onChange={(e) => setSpend(e.target.value)} className={`${FIELD} mt-1 block w-24`} />
        </label>
        <button type="button" data-testid="proactive-credits-save" disabled={!validAmount || amount === limits?.creditsPerDay} onClick={() => void save({ limits: { creditsPerDay: amount } }, `ARIA spends at most ${amount} credits a day by itself.`)} className="rounded bg-accent px-2.5 py-1 text-white disabled:opacity-40">
          Save
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <label className="flex items-center gap-1.5 phone:gap-2">
          <input type="checkbox" data-testid="proactive-hours" checked={limits?.hours !== undefined} onChange={(e) => void save({ limits: { hours: e.target.checked ? hours : null } }, e.target.checked ? "Only in your working hours." : "At any time.")} />
          Only between
        </label>
        <input type="time" aria-label="From" disabled={!limits?.hours} value={hours.from} onChange={(e) => e.target.value && setHour({ ...hours, from: e.target.value })} className={`${FIELD} disabled:opacity-50`} />
        and
        <input type="time" aria-label="To" disabled={!limits?.hours} value={hours.to} onChange={(e) => e.target.value && setHour({ ...hours, to: e.target.value })} className={`${FIELD} disabled:opacity-50`} />
        <label className="flex items-center gap-1.5 phone:gap-2">
          <input type="checkbox" disabled={!limits?.hours} checked={hours.workdaysOnly} onChange={(e) => setHour({ ...hours, workdaysOnly: e.target.checked })} />
          on workdays only
        </label>
        {hours.from >= hours.to && <span className="text-bad">The end has to be later than the start.</span>}
      </div>
    </SettingsSection>
  );
}

/** When a tracker task gets a plan by itself, and which project it's about. */
function PlansSection({ onSaved }: { onSaved: OnSaved }) {
  const plans = useAria((s) => s.proactive?.settings.plans);
  const projects = useAria((s) => s.projects);
  const profiles = useAria((s) => s.profiles);
  const label = trackerLabel(useTracker());
  const hasTracker = useHasTracker();
  const save = useSave(onSaved);
  const [draft, setDraft] = useState({ limit: "5", statuses: "", types: "" });
  const saved = { limit: String(plans?.dailyLimit ?? 5), statuses: (plans?.statuses ?? []).join(", "), types: (plans?.types ?? []).join(", ") };
  const savedKey = JSON.stringify(saved);
  useEffect(() => setDraft(JSON.parse(savedKey) as typeof saved), [savedKey]);
  const limit = Number(draft.limit);
  const valid = Number.isInteger(limit) && limit >= 0 && limit <= 100;
  return (
    <SettingsSection id="task-plans" testId="task-plans-section" className="space-y-2">
      <div className="font-medium">Task plans</div>
      <p className="text-xs text-muted">
        ARIA reads a task and the project's code, and writes a plan you can start from. It can't change or run anything while it does.
        {!hasTracker && " It needs a task tracker (Customize › Integrations)."}
      </p>
      <label className="block text-xs text-muted">
        Plan by itself
        <select data-testid="plans-mode" value={plans?.mode ?? "manual"} onChange={(e) => void save({ plans: { mode: e.target.value as "auto" | "manual" } }, e.target.value === "auto" ? "New and changed tasks get a plan." : "Only on your click.")} className={`${FIELD} mt-1 block`}>
          <option value="auto">Tasks new to me, and ones with a new comment</option>
          <option value="manual">Never: only when I press Plan</option>
        </select>
      </label>
      <div className="grid grid-cols-1 gap-2 text-xs text-muted sm:grid-cols-2">
        <label className="block">
          Plans a day, by itself
          <input type="number" min={0} max={100} data-testid="plans-limit" value={draft.limit} onChange={(e) => setDraft({ ...draft, limit: e.target.value })} className={`${FIELD} mt-1 block w-full`} />
        </label>
        <label className="block">
          Planned with the model of
          <select data-testid="plans-profile" value={plans?.profileId ?? ""} onChange={(e) => void save({ plans: { profileId: e.target.value || null } }, "Saved.")} className={`${FIELD} mt-1 block w-full`}>
            <option value="">the default worker profile</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.model})
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          Only with these statuses (comma-separated)
          <input data-testid="plans-statuses" value={draft.statuses} placeholder="any" onChange={(e) => setDraft({ ...draft, statuses: e.target.value })} className={`${FIELD} mt-1 block w-full`} />
        </label>
        <label className="block">
          Only of these types (comma-separated)
          <input data-testid="plans-types" value={draft.types} placeholder="any" onChange={(e) => setDraft({ ...draft, types: e.target.value })} className={`${FIELD} mt-1 block w-full`} />
        </label>
      </div>
      <button type="button" data-testid="plans-save" disabled={!valid || JSON.stringify(draft) === savedKey} onClick={() => void save({ plans: { dailyLimit: limit, statuses: listOf(draft.statuses), types: listOf(draft.types) } }, "Saved.")} className="rounded bg-accent px-2.5 py-1 text-xs text-white disabled:opacity-40">
        Save
      </button>
      {plans && plans.projects.length > 0 && (
        <div className="space-y-1 text-xs">
          <div className="text-muted">Which of your projects a project in {label} is about:</div>
          <ul className="space-y-1">
            {plans.projects.map((m) => (
              <li key={m.trackerProject} className="flex items-center gap-2" data-testid="plans-mapping">
                <span className="min-w-0 truncate">{m.trackerProject}</span>→<span className="font-medium">{m.repoId === 0 ? "no code" : (projects.find((p) => p.id === m.repoId)?.name ?? "a project that's gone")}</span>
                <button type="button" aria-label={`Forget ${m.trackerProject}`} className="text-muted hover:text-fg" onClick={() => void save({ plans: { projects: plans.projects.filter((x) => x !== m) } }, "Forgotten: ARIA asks again.")}>
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingsSection>
  );
}

/** Whether ARIA watches Outlook, how often, and whether the AI helps. */
function OutlookSection({ onSaved }: { onSaved: OnSaved }) {
  const attention = useAria((s) => s.attention);
  const setAttention = useAria((s) => s.setAttention);
  const enabled = attention.outlookWatchEnabled !== false;
  const triageMode = attention.outlookTriageMode ?? "rules_and_utility";
  const [pollMinutes, setPollMinutes] = useState(String(attention.outlookPollMinutes ?? 5));
  useEffect(() => setPollMinutes(String(attention.outlookPollMinutes ?? 5)), [attention.outlookPollMinutes]);
  const minutes = Number(pollMinutes);
  const valid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 60;
  const save = async (patch: Parameters<typeof setAttention>[0], done: string) => {
    onSaved(null);
    if (await setAttention(patch)) onSaved(done);
  };
  return (
    <SettingsSection id="outlook" testId="outlook-section" className="space-y-2">
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          data-testid="outlook-watch-enabled"
          checked={enabled}
          onChange={(e) => void save({ outlookWatchEnabled: e.target.checked }, e.target.checked ? "Outlook email watcher is on." : "Outlook email watcher is off.")}
        />
        Watch my unread Outlook emails and tell me which are for me
      </label>
      <p className="text-xs text-muted">Reads through Work IQ Mail or workiq (Customize › Integrations). ARIA never marks an email as read, moves it or deletes it.</p>
      <div className="flex flex-wrap items-end gap-3 text-xs text-muted">
        <label className="block">
          Who decides
          <select
            data-testid="outlook-triage-mode"
            value={triageMode}
            onChange={(e) => void save({ outlookTriageMode: e.target.value as OutlookMailTriageMode }, e.target.value === "rules_only" ? "Only hard rules decide (no AI credits)." : "Hard rules decide first, then the AI.")}
            className="mt-1 block rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
          >
            <option value="rules_and_utility">Hard rules first, then the AI</option>
            <option value="rules_only">Hard rules only (no AI credits)</option>
          </select>
        </label>
        <label className="block">
          Check every (minutes)
          <input
            type="number"
            min={1}
            max={60}
            data-testid="outlook-poll-minutes"
            value={pollMinutes}
            onChange={(e) => setPollMinutes(e.target.value)}
            className="mt-1 block w-24 rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
          />
        </label>
        <button
          type="button"
          data-testid="outlook-save"
          disabled={!valid || minutes === (attention.outlookPollMinutes ?? 5)}
          onClick={() => void save({ outlookPollMinutes: minutes }, `ARIA checks every ${minutes} minute${minutes === 1 ? "" : "s"}.`)}
          className="rounded bg-accent px-2.5 py-1 text-white disabled:opacity-40"
        >
          Save
        </button>
      </div>
      <OpenEmailsIn save={save} />
    </SettingsSection>
  );
}

/** Windows only, and not on another device: a page there opens its own way. */
function OpenEmailsIn({ save }: { save: (patch: { outlookOpenIn: OutlookOpenIn }, done: string) => Promise<void> }) {
  const platform = useAria((s) => s.pc?.platform);
  const openIn = useAria((s) => s.attention.outlookOpenIn) ?? "browser";
  if (platform !== "win32" || isRemote()) return null;
  return (
    <div className="space-y-1 text-xs text-muted">
      <label className="block">
        Open emails in
        <select
          data-testid="outlook-open-in"
          value={openIn}
          onChange={(e) => void save({ outlookOpenIn: e.target.value as OutlookOpenIn }, e.target.value === "window" ? "Emails open in a window of their own." : "Emails open in the browser.")}
          className="mt-1 block rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
        >
          <option value="browser">The browser</option>
          <option value="window">A window of its own (Microsoft Edge)</option>
        </select>
      </label>
      {openIn === "window" && <p>Edge has to be signed in to your Microsoft 365 account. Without Edge, the browser opens.</p>}
    </div>
  );
}

/** Which addresses are yours: without one, ARIA can't tell an email to you from one to a list. */
function AddressesSection({ onSaved }: { onSaved: OnSaved }) {
  const proactive = useAria((s) => s.proactive);
  const setProactive = useAria((s) => s.setProactive);
  const [text, setText] = useState("");
  const own = proactive?.settings.mail.addresses ?? [];
  const detected = (proactive?.mail.detectedAddresses ?? []).filter((a) => !own.includes(a));
  const suggested = proactive?.mail.suggestedAddress;
  const save = async (addresses: string[], done: string) => {
    onSaved(null);
    if (await setProactive({ mail: { addresses } })) {
      onSaved(done);
      setText("");
    }
  };
  return (
    <SettingsSection id="mail-addresses" testId="mail-addresses-section" className="space-y-2">
      <div className="font-medium">My addresses</div>
      <p className="text-xs text-muted">ARIA uses them to tell an email to you from one to a list you're on. Add your aliases too.</p>
      {own.length === 0 && detected.length === 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-warn" data-testid="mail-no-address">
          <span>ARIA doesn't know your address yet, so mail to a list looks like mail to you.</span>
          {suggested && (
            <button type="button" data-testid="mail-address-suggested" className="rounded border border-line px-2 py-1 text-muted hover:text-fg" onClick={() => void save([suggested], `${suggested} is yours.`)}>
              Is it {suggested}?
            </button>
          )}
        </div>
      )}
      <ul className="flex flex-wrap gap-1.5 phone:gap-2 text-xs">
        {detected.map((a) => (
          <li key={a} className="rounded bg-raised px-2 py-1" data-testid="mail-address" title="From Microsoft 365">
            {a} <span className="text-muted">· found</span>
          </li>
        ))}
        {own.map((a) => (
          <li key={a} className="flex items-center gap-1 rounded bg-raised px-2 py-1" data-testid="mail-address">
            {a}
            <button type="button" aria-label={`Remove ${a}`} className="text-muted hover:text-fg" onClick={() => void save(own.filter((x) => x !== a), `${a} removed.`)}>
              <X className="h-3 w-3" />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void save([...own, text.trim()], `${text.trim()} is yours.`);
        }}
      >
        <input
          data-testid="mail-address-text"
          aria-label="Add an address of yours"
          value={text}
          placeholder="me@example.com"
          onChange={(e) => setText(e.target.value)}
          className="min-w-0 flex-1 rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent"
        />
        <button type="submit" data-testid="mail-address-add" disabled={!text.trim()} className="rounded border border-line px-2 py-1 text-muted hover:text-fg disabled:opacity-40">
          Add
        </button>
      </form>
    </SettingsSection>
  );
}

/** Whether ARIA drafts replies by itself, and how you write. */
function DraftsSection({ onSaved }: { onSaved: OnSaved }) {
  const mail = useAria((s) => s.proactive?.settings.mail);
  const cannot = useAria((s) => s.proactive?.mail.cannot);
  const save = useSave(onSaved);
  const saved = mail?.writingNotes ?? "";
  const [notes, setNotes] = useState(saved);
  useEffect(() => setNotes(saved), [saved]);
  return (
    <SettingsSection id="mail-drafts" testId="mail-drafts-section" className="space-y-2">
      <label className="flex items-center gap-2 font-medium">
        <input type="checkbox" data-testid="mail-auto-draft" checked={mail?.autoDraft === true} onChange={(e) => void save({ mail: { autoDraft: e.target.checked } }, e.target.checked ? "ARIA drafts replies by itself." : "Only when you press Draft reply.")} />
        Draft a reply by itself when an email needs one
      </label>
      <p className="text-xs text-muted">
        The whole thread then goes to ARIA's model, not only the preview. “Needs one” is what the AI rules' model says, or a hard rule of yours. The draft waits on the email's card: ARIA never sends anything without your click.
      </p>
      <label className="block text-xs text-muted">
        How I write
        <textarea
          data-testid="mail-writing-notes"
          value={notes}
          rows={4}
          maxLength={MAX_WRITING_NOTES}
          placeholder={"Short and friendly. Sign with “Greetings, Sam”.\nNever promise a date."}
          onChange={(e) => setNotes(e.target.value)}
          className={`${FIELD} mt-1 block w-full`}
        />
      </label>
      <button type="button" data-testid="mail-writing-save" disabled={notes.trim() === saved} onClick={() => void save({ mail: { writingNotes: notes } }, "Saved: the next drafts follow it.")} className="rounded bg-accent px-2.5 py-1 text-xs text-white disabled:opacity-40">
        Save
      </button>
      {(cannot?.reply ?? cannot?.draft) && <div className="text-xs text-muted">{cannot.reply ?? cannot.draft}</div>}
    </SettingsSection>
  );
}

/** Whether ARIA sorts the GitHub notifications it watches. */
function InboxSection({ onSaved }: { onSaved: OnSaved }) {
  const proactive = useAria((s) => s.proactive);
  const watching = useAria((s) => s.github.inbox);
  const setProactive = useAria((s) => s.setProactive);
  const problem = proactive?.github.problem;
  return (
    <SettingsSection id="github-inbox" testId="github-inbox-section" className="space-y-2">
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          data-testid="github-sort"
          checked={proactive?.settings.github.sort !== false}
          onChange={(e) => {
            const sort = e.target.checked;
            onSaved(null);
            void setProactive({ github: { sort } }).then((saved) => saved && onSaved(sort ? "ARIA sorts your GitHub inbox." : "Your GitHub inbox is only listed."));
          }}
        />
        Sort my GitHub inbox
      </label>
      <p className="text-xs text-muted">
        What looks unimportant goes on one card in the chat, to mark as read with a click.
        {!watching && " ARIA doesn't watch your GitHub notifications now (Customize › Integrations › GitHub)."}
      </p>
      {problem && (
        <div className="text-xs text-warn" data-testid="github-inbox-problem">
          {problem}
        </div>
      )}
    </SettingsSection>
  );
}

export function CustomizeProactive() {
  const actionError = useAria((s) => s.actionError);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl space-y-5 p-6 phone:p-3 text-sm">
        <SettingsStatus saved={saved} error={actionError} savedTestId="proactive-saved">
          <OverviewSection onSaved={setSaved} />
          <PlansSection onSaved={setSaved} />
          <OutlookSection onSaved={setSaved} />
          <AddressesSection onSaved={setSaved} />
          <FilterRulesSections source="mail" onSaved={setSaved} />
          <HiddenSection source="mail" onSaved={setSaved} />
          <DraftsSection onSaved={setSaved} />
          <InboxSection onSaved={setSaved} />
          <FilterRulesSections source="github" onSaved={setSaved} />
          <MarkedReadSection onSaved={setSaved} />
        </SettingsStatus>
      </div>
    </div>
  );
}
