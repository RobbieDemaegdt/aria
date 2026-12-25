/**
 * Customize › Proactive (docs/proactive-plan.md): what is for you, in rules you can read and change, and what ARIA prepares by itself.
 */
import type { OutlookMailTriageMode } from "@aria/protocol";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useAria } from "../store";
import { FilterRulesSections, HiddenSection, MarkedReadSection } from "./FilterRules";
import { SettingsSection, SettingsStatus } from "./Settings";

type OnSaved = (text: string | null) => void;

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
    </SettingsSection>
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
      <ul className="flex flex-wrap gap-1.5 text-xs">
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
      <div className="mx-auto max-w-2xl space-y-5 p-6 text-sm">
        <SettingsStatus saved={saved} error={actionError} savedTestId="proactive-saved">
          <OutlookSection onSaved={setSaved} />
          <AddressesSection onSaved={setSaved} />
          <FilterRulesSections source="mail" onSaved={setSaved} />
          <HiddenSection source="mail" onSaved={setSaved} />
          <InboxSection onSaved={setSaved} />
          <FilterRulesSections source="github" onSaved={setSaved} />
          <MarkedReadSection onSaved={setSaved} />
        </SettingsStatus>
      </div>
    </div>
  );
}
