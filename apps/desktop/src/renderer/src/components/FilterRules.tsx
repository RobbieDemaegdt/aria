/**
 * The rules of Customize › Proactive (docs/proactive-plan.md, Part 1), for any source: hard rules in their order, AI rules,
 * trying them before saving, what they hid, and the rules offered after "Not for me".
 */
import { conditionsText, FILTER_FIELDS, FILTER_OUTCOMES, MAX_AI_RULE_TEXT, type AiFilterRule, type FilterLogEntry, type FilterRule, type FilterRuleOffer, type FilterSource, type TryFilterResult } from "@aria/protocol";
import { ArrowDown, ArrowUp, ExternalLink, Pencil, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { openPage } from "../openPage";
import { acceptOffer, aiStatusText, moved, newId, outcomeText, ruleProblem, withSavedElsewhere } from "../proactive";
import { useAria } from "../store";
import { SettingsSection } from "./Settings";

const INPUT = "rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent";
const SMALL = "rounded border border-line px-2 py-1 text-xs text-muted hover:text-fg disabled:opacity-40";
const PRIMARY = "rounded bg-accent px-2.5 py-1 text-xs text-white disabled:opacity-40";
const ICON = "rounded p-1 text-muted hover:bg-raised hover:text-fg disabled:opacity-30";
const TITLE: Record<FilterSource, string> = { mail: "Email", github: "GitHub" };
const NOUN: Record<FilterSource, string> = { mail: "emails", github: "notifications" };

const useSource = (source: FilterSource) => useAria((s) => s.proactive?.settings[source]);

/** One rule being written: its conditions, all of which have to match, and what happens then. */
function RuleForm({ source, rule, onDone, onCancel }: { source: FilterSource; rule: FilterRule; onDone: (rule: FilterRule) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(rule);
  const fields = FILTER_FIELDS[source];
  const problem = ruleProblem(source, draft);
  const setCondition = (index: number, patch: Partial<FilterRule["conditions"][number]>) =>
    setDraft({ ...draft, conditions: draft.conditions.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  const firstValue = (field: string) => fields.find((f) => f.field === field)?.choices?.[0]?.value ?? "";
  return (
    <div className="space-y-2 rounded-lg border border-accent/50 bg-canvas/40 p-3 text-xs" data-testid={`${source}-rule-form`}>
      {draft.conditions.map((condition, i) => {
        const info = fields.find((f) => f.field === condition.field) ?? fields[0]!;
        return (
          <div key={i} className="flex flex-wrap items-center gap-1.5 phone:gap-2">
            <span className="w-8 text-muted">{i === 0 ? "If" : "and"}</span>
            <select
              aria-label="What to look at"
              data-testid="rule-field"
              value={condition.field}
              onChange={(e) => setCondition(i, { field: e.target.value, value: firstValue(e.target.value) })}
              className={INPUT}
            >
              {fields.map((f) => (
                <option key={f.field} value={f.field}>
                  {f.label}
                </option>
              ))}
            </select>
            {info.kind === "choice" ? (
              <select aria-label="Value" data-testid="rule-value" value={condition.value} onChange={(e) => setCondition(i, { value: e.target.value })} className={INPUT}>
                {info.choices!.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label="Value"
                data-testid="rule-value"
                type={info.kind === "number" ? "number" : "text"}
                min={0}
                maxLength={200}
                value={condition.value}
                placeholder={info.placeholder}
                onChange={(e) => setCondition(i, { value: e.target.value })}
                className={`${INPUT} min-w-0 flex-1`}
              />
            )}
            {draft.conditions.length > 1 && (
              <button type="button" aria-label="Remove this condition" className={ICON} onClick={() => setDraft({ ...draft, conditions: draft.conditions.filter((_, j) => j !== i) })}>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-1.5 phone:gap-2">
        <button
          type="button"
          data-testid="rule-add-condition"
          disabled={draft.conditions.length >= 8}
          className={SMALL}
          onClick={() => setDraft({ ...draft, conditions: [...draft.conditions, { field: fields[0]!.field, value: firstValue(fields[0]!.field) }] })}
        >
          and…
        </button>
        <span className="text-muted">then</span>
        <select aria-label="What happens" data-testid="rule-outcome" value={draft.outcome} onChange={(e) => setDraft({ ...draft, outcome: e.target.value as FilterRule["outcome"] })} className={INPUT}>
          {FILTER_OUTCOMES[source].map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {source === "mail" && draft.outcome !== "hide" && (
          <select
            aria-label="Draft a reply"
            data-testid="rule-draft"
            value={draft.draft ?? ""}
            onChange={(e) => {
              const { draft: _draft, ...rest } = draft;
              setDraft(e.target.value ? { ...rest, draft: e.target.value as "always" | "never" } : rest);
            }}
            className={INPUT}
          >
            <option value="">draft a reply when the AI says it needs one</option>
            <option value="always">always draft a reply</option>
            <option value="never">never draft a reply</option>
          </select>
        )}
        <span className="flex-1" />
        <button type="button" className={SMALL} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" data-testid="rule-done" disabled={problem !== undefined} title={problem} className={PRIMARY} onClick={() => onDone(draft)}>
          Done
        </button>
      </div>
    </div>
  );
}

function TryResults({ source, result }: { source: FilterSource; result: TryFilterResult }) {
  const changed = result.rows.filter((r) => r.changed);
  return (
    <div className="space-y-1 rounded border border-line bg-canvas/40 p-2 text-xs" data-testid={`${source}-try-result`} role="status">
      <div className="font-medium">
        {result.rows.length === 0 ? `There are no ${NOUN[source]} here to try them on.` : changed.length === 0 ? `Nothing would change for the ${result.rows.length} ${NOUN[source]} here.` : `${changed.length} of ${result.rows.length} would change:`}
      </div>
      {changed.length > 0 && (
        <ul className="max-h-60 space-y-1 overflow-y-auto">
          {changed.map((row) => (
            <li key={row.itemId} className="flex items-baseline gap-2" data-testid={`${source}-try-row`}>
              <span className="shrink-0 text-muted">
                {row.before} → <span className="font-medium text-fg">{row.after}</span>
              </span>
              <span className="min-w-0 flex-1 truncate" title={row.title}>
                {row.title} <span className="text-muted">· {row.from}</span>
              </span>
              <span className="max-w-[45%] truncate text-muted" title={row.reason}>
                {row.reason}
              </span>
            </li>
          ))}
        </ul>
      )}
      {result.undecided > 0 && <div className="text-muted">{result.undecided} can only be decided by the AI.</div>}
    </div>
  );
}

/** Hard rules and AI rules, edited together and saved together, so Try rules shows what both would do. */
export function FilterRulesSections({ source, onSaved }: { source: FilterSource; onSaved: (text: string | null) => void }) {
  const settings = useSource(source);
  const setProactive = useAria((s) => s.setProactive);
  const setUtility = useAria((s) => s.saveUtilitySettings);
  const tryFilterRules = useAria((s) => s.tryFilterRules);
  const ai = useAria((s) => s.proactive?.[source].ai);
  const [rules, setRules] = useState<FilterRule[]>(settings?.rules ?? []);
  const [aiRules, setAiRules] = useState<AiFilterRule[]>(settings?.aiRules ?? []);
  const [editing, setEditing] = useState<string | null>(null);
  const [newText, setNewText] = useState("");
  const [busy, setBusy] = useState<"save" | "try" | null>(null);
  const [result, setResult] = useState<TryFilterResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Where Save and Try show: the part you changed last. */
  const [touched, setTouched] = useState<"rules" | "ai">("rules");
  const savedKey = JSON.stringify([settings?.rules ?? [], settings?.aiRules ?? []]);
  // What was saved elsewhere (a rule from "Not for me") replaces what's here, unless you're in the middle of a change.
  const [base, setBase] = useState(savedKey);
  const dirty = JSON.stringify([rules, aiRules]) !== base;
  useEffect(() => {
    if (savedKey === base || dirty) return;
    const [nextRules, nextAi] = JSON.parse(savedKey) as [FilterRule[], AiFilterRule[]];
    setRules(nextRules);
    setAiRules(nextAi);
    setBase(savedKey);
  }, [savedKey, base, dirty]);

  const change = (next: FilterRule[]) => {
    setRules(next);
    setTouched("rules");
    setResult(null);
    setError(null);
    onSaved(null);
  };
  const changeAi = (next: AiFilterRule[]) => {
    setAiRules(next);
    setTouched("ai");
    setResult(null);
    setError(null);
    onSaved(null);
  };
  const save = async () => {
    setBusy("save");
    const [baseRules, baseAi] = JSON.parse(base) as [FilterRule[], AiFilterRule[]];
    const all = { rules: withSavedElsewhere(rules, baseRules, settings?.rules ?? [], true), aiRules: withSavedElsewhere(aiRules, baseAi, settings?.aiRules ?? [], false) };
    const saved = await setProactive({ [source]: all });
    setBusy(null);
    if (!saved) return;
    setRules(all.rules);
    setAiRules(all.aiRules);
    setBase(JSON.stringify([all.rules, all.aiRules]));
    setResult(null);
    onSaved(`Rules saved. The ${NOUN[source]} here now follow them.`);
  };
  const tryThem = async (withAi: boolean) => {
    setBusy("try");
    setError(null);
    const answer = await tryFilterRules({ source, rules, aiRules, withAi });
    setBusy(null);
    if (answer.error) setError(answer.error);
    else setResult(answer.result ?? null);
  };
  const addRule = () => {
    const first = FILTER_FIELDS[source][0]!;
    const rule: FilterRule = { id: newId(), enabled: true, conditions: [{ field: first.field, value: first.choices?.[0]?.value ?? "" }], outcome: source === "mail" ? "hide" : "read" };
    change([...rules, rule]);
    setEditing(rule.id);
  };
  /** Turning a rule on or off by itself is saved at once: it's a decision about the rule as it is saved. */
  const setLive = async (id: string, live: boolean) => {
    const saved = await setProactive({ [source]: { rules: rules.map((r) => (r.id === id ? { ...r, live } : r)) } });
    if (saved) onSaved(live ? "The rule is on: ARIA marks what it matches as read." : "The rule is in preview again.");
  };
  const aiText = ai ? aiStatusText(ai, source) : undefined;
  const bar = (dirty || result || error) && (
    <div className="space-y-2" data-testid={`${source}-rules-bar`}>
      <div className="flex flex-wrap items-center gap-2">
        {dirty && <span className="text-xs text-warn">Not saved yet.</span>}
        <button type="button" data-testid={`${source}-rules-save`} disabled={!dirty || busy !== null || editing !== null} className={PRIMARY} onClick={() => void save()}>
          {busy === "save" ? "Saving…" : "Save rules"}
        </button>
        <button type="button" data-testid={`${source}-rules-try`} disabled={busy !== null || editing !== null} className={SMALL} onClick={() => void tryThem(false)}>
          {busy === "try" ? "Trying…" : `Try on the ${NOUN[source]} here`}
        </button>
        {result && result.undecided > 0 && ai === "on" && (
          <button type="button" data-testid={`${source}-rules-try-ai`} disabled={busy !== null} className={SMALL} onClick={() => void tryThem(true)}>
            Ask the AI too (uses credits)
          </button>
        )}
        {dirty && (
          <button
            type="button"
            data-testid={`${source}-rules-discard`}
            className={SMALL}
            onClick={() => {
              const [savedRules, savedAi] = JSON.parse(savedKey) as [FilterRule[], AiFilterRule[]];
              setRules(savedRules);
              setAiRules(savedAi);
              setBase(savedKey);
              setEditing(null);
              setResult(null);
            }}
          >
            Discard changes
          </button>
        )}
      </div>
      {error && (
        <div className="text-xs text-bad" role="alert">
          {error}
        </div>
      )}
      {result && <TryResults source={source} result={result} />}
    </div>
  );
  return (
    <>
      <SettingsSection id={`${source}-rules`} testId={`${source}-rules-section`} className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="flex-1 font-medium">{TITLE[source]}: hard rules</span>
          <button type="button" data-testid={`${source}-rule-add`} disabled={editing !== null} className={`${SMALL} flex items-center gap-1`} onClick={addRule}>
            <Plus className="h-3 w-3" /> Add rule
          </button>
        </div>
        <p className="text-xs text-muted">
          From top to bottom, the first rule that matches wins. They cost nothing.
          {source === "github" &&
            " “Mark as read” starts in preview: what it matches goes on a card for your click. Turn it on to let ARIA do it by itself. GitHub can't undo it, so an open review request, a mention, an assignment or a security alert always waits for your click."}
        </p>
        {rules.length === 0 && <div className="text-xs text-muted">No rules yet.</div>}
        <ol className="space-y-1">
          {rules.map((rule, i) =>
            editing === rule.id ? (
              <li key={rule.id}>
                <RuleForm
                  source={source}
                  rule={rule}
                  onDone={(next) => {
                    change(rules.map((r) => (r.id === rule.id ? next : r)));
                    setEditing(null);
                  }}
                  onCancel={() => {
                    // A rule that was only just added, and never filled in, goes again.
                    if (ruleProblem(source, rule)) change(rules.filter((r) => r.id !== rule.id));
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <li key={rule.id} data-testid={`${source}-rule`} data-outcome={rule.outcome} className={`flex flex-wrap items-center gap-x-2 gap-y-1 phone:gap-y-2 rounded border border-line bg-canvas/40 px-2 py-1.5 text-xs ${rule.enabled ? "" : "opacity-60"}`}>
                <span className="w-4 shrink-0 text-right text-muted">{i + 1}</span>
                <label className="inline-flex items-center justify-center phone:min-w-11">
                  <input type="checkbox" aria-label={`Use rule ${i + 1}`} checked={rule.enabled} onChange={(e) => change(rules.map((r) => (r.id === rule.id ? { ...r, enabled: e.target.checked } : r)))} />
                </label>
                <span className="min-w-0 flex-1 basis-64 break-words">
                  {conditionsText(source, rule)}
                  <span className="text-muted"> → </span>
                  <span className="font-medium">{outcomeText(source, rule)}</span>
                  {rule.draft && rule.outcome !== "hide" && <span className="text-muted">, {rule.draft} draft a reply</span>}
                </span>
                {rule.outcome === "read" && (
                  <>
                    <span data-testid="rule-live" data-live={rule.live === true} className={`shrink-0 rounded px-1.5 py-px text-[10px] ${rule.live ? "bg-accent/15 text-accent" : "bg-raised text-muted"}`}>
                      {rule.live ? "On" : "Preview"}
                    </span>
                    <button
                      type="button"
                      data-testid="rule-live-toggle"
                      disabled={dirty || !rule.enabled}
                      title={dirty ? "Save your changes first" : rule.live ? "Only propose on the card again" : "Mark what it matches as read, without asking. GitHub can't undo that."}
                      className={SMALL}
                      onClick={() => void setLive(rule.id, !rule.live)}
                    >
                      {rule.live ? "Turn off" : "Turn on"}
                    </button>
                  </>
                )}
                <button type="button" aria-label={`Move rule ${i + 1} up`} disabled={i === 0} className={ICON} onClick={() => change(moved(rules, i, -1))}>
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button type="button" aria-label={`Move rule ${i + 1} down`} disabled={i === rules.length - 1} className={ICON} onClick={() => change(moved(rules, i, 1))}>
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button type="button" aria-label={`Edit rule ${i + 1}`} disabled={editing !== null} className={ICON} onClick={() => setEditing(rule.id)}>
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button type="button" aria-label={`Delete rule ${i + 1}`} className={ICON} onClick={() => change(rules.filter((r) => r.id !== rule.id))}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ),
          )}
        </ol>
        {touched === "rules" && bar}
      </SettingsSection>
      <SettingsSection id={`${source}-ai-rules`} testId={`${source}-ai-rules-section`} className="space-y-2">
        <div className="font-medium">{TITLE[source]}: AI rules</div>
        <p className="text-xs text-muted">Sentences in your own words, for what no hard rule decides. The model that reads them has no tools: it can only sort.</p>
        {aiText && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-warn/50 px-2 py-1.5 text-xs text-warn" data-testid={`${source}-ai-status`} data-status={ai}>
            <span className="min-w-0 flex-1 phone:basis-full">{aiText}</span>
            {ai === "utility_off" && (
              <button type="button" data-testid={`${source}-ai-turn-on`} className={SMALL} onClick={() => void setUtility({ enabled: true })}>
                Turn on the Utility model
              </button>
            )}
          </div>
        )}
        <ul className="space-y-1">
          {aiRules.map((rule, i) => (
            <li key={rule.id} data-testid={`${source}-ai-rule`} className={`flex items-center gap-2 rounded border border-line bg-canvas/40 px-2 py-1.5 text-xs ${rule.enabled ? "" : "opacity-60"}`}>
              <span className="w-4 shrink-0 text-right text-muted">{i + 1}</span>
              <label className="inline-flex items-center justify-center phone:min-w-11">
                <input type="checkbox" aria-label={`Use AI rule ${i + 1}`} checked={rule.enabled} onChange={(e) => changeAi(aiRules.map((r) => (r.id === rule.id ? { ...r, enabled: e.target.checked } : r)))} />
              </label>
              <input
                aria-label={`AI rule ${i + 1}`}
                value={rule.text}
                maxLength={MAX_AI_RULE_TEXT}
                onChange={(e) => changeAi(aiRules.map((r) => (r.id === rule.id ? { ...r, text: e.target.value } : r)))}
                className="min-w-0 flex-1 bg-transparent text-fg outline-none"
              />
              <button type="button" aria-label={`Delete AI rule ${i + 1}`} className={ICON} onClick={() => changeAi(aiRules.filter((r) => r.id !== rule.id))}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (newText.trim().length < 3) return;
            changeAi([...aiRules, { id: newId(), enabled: true, text: newText.trim() }]);
            setNewText("");
          }}
        >
          <input
            data-testid={`${source}-ai-rule-text`}
            aria-label="New AI rule"
            value={newText}
            maxLength={MAX_AI_RULE_TEXT}
            placeholder={source === "mail" ? "If someone else in To is asked by name, it isn't for me." : "Releases of tools I only follow aren't important."}
            onChange={(e) => setNewText(e.target.value)}
            className={`${INPUT} min-w-0 flex-1 text-xs`}
          />
          <button type="submit" data-testid={`${source}-ai-rule-add`} disabled={newText.trim().length < 3} className={SMALL}>
            Add
          </button>
        </form>
        {touched === "ai" && bar}
      </SettingsSection>
    </>
  );
}

/** What was hidden in the last 7 days, and why, so a wrong rule is noticed. */
export function HiddenSection({ source, onSaved }: { source: FilterSource; onSaved: (text: string | null) => void }) {
  const filterLog = useAria((s) => s.filterLog);
  const messages = useAria((s) => s.myWork.outlook?.messages);
  const settingsKey = useAria((s) => JSON.stringify(s.proactive?.settings));
  const [entries, setEntries] = useState<FilterLogEntry[] | null>(null);
  const [picked, setPicked] = useState<PickedOffers | null>(null);
  const feedback = useFeedback(source, setPicked);
  const load = useCallback(async () => setEntries(await filterLog(source, "hidden")), [filterLog, source]);
  // Read again when the rules or the shown emails change: that is when something gets hidden.
  useEffect(() => {
    void load();
  }, [load, messages, settingsKey]);
  return (
    <SettingsSection id={`${source}-hidden`} testId={`${source}-hidden-section`} className="space-y-2">
      <div className="font-medium">{TITLE[source]}: hidden in the last 7 days{entries && entries.length > 0 ? ` (${entries.length})` : ""}</div>
      <p className="text-xs text-muted">Only hidden in ARIA: the {NOUN[source]} themselves are as they were.</p>
      {picked && <RuleOffers source={source} picked={picked} onDone={(text) => (setPicked(null), onSaved(text), void load())} />}
      {entries?.length === 0 && <div className="text-xs text-muted">Nothing was hidden.</div>}
      <ul className="max-h-80 space-y-0.5 overflow-y-auto">
        {entries?.map((entry) => (
          <li key={entry.itemId} data-testid={`${source}-hidden-item`} className="flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-raised">
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                {entry.title}
                {entry.from && <span className="text-muted"> · {entry.from}</span>}
              </span>
              <span className="block truncate text-muted" title={entry.reason}>
                {entry.reason}
              </span>
            </span>
            <button type="button" data-testid={`${source}-hidden-for-me`} className={SMALL} onClick={() => void feedback(entry.itemId, entry.title, true).then(load)}>
              This was for me
            </button>
            {entry.url && (
              <button type="button" aria-label="Open" title="Open" className={ICON} onClick={() => openPage(entry.url!)}>
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

/** What ARIA marked as read in the last 30 days, by which rule: GitHub can't undo it, so it's all here. */
export function MarkedReadSection({ onSaved }: { onSaved: (text: string | null) => void }) {
  const filterLog = useAria((s) => s.filterLog);
  // Read again when the inbox changes: that is when something was marked.
  // (One per account signed in; a string, so the store only tells it when what's unread changed.)
  const inbox = useAria((s) => s.watches.flatMap((w) => (w.kind === "inbox" ? (w.inbox ?? []).map((i) => i.id) : [])).join(","));
  const [entries, setEntries] = useState<FilterLogEntry[] | null>(null);
  const [picked, setPicked] = useState<PickedOffers | null>(null);
  const feedback = useFeedback("github", setPicked);
  useEffect(() => {
    void filterLog("github", "read").then(setEntries);
  }, [filterLog, inbox]);
  return (
    <SettingsSection id="github-read" testId="github-read-section" className="space-y-2">
      <div className="font-medium">GitHub: marked as read in the last 30 days{entries && entries.length > 0 ? ` (${entries.length})` : ""}</div>
      {picked && <RuleOffers source="github" picked={picked} onDone={(text) => (setPicked(null), onSaved(text))} />}
      {entries?.length === 0 && <div className="text-xs text-muted">Nothing yet.</div>}
      <ul className="max-h-80 space-y-0.5 overflow-y-auto">
        {entries?.map((entry) => (
          <li key={entry.itemId} data-testid="github-read-item" className="flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-raised">
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                {entry.title}
                {entry.from && <span className="text-muted"> · {entry.from}</span>}
              </span>
              <span className="block truncate text-muted" title={entry.reason}>
                {new Date(entry.at).toLocaleString()} · {entry.reason}
              </span>
            </span>
            <button type="button" data-testid="github-read-important" className={SMALL} onClick={() => void feedback(entry.itemId, entry.title, true)}>
              This was important
            </button>
            {entry.url && (
              <button type="button" aria-label="Open on GitHub" title="Open on GitHub" className={ICON} onClick={() => openPage(entry.url!)}>
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

export interface PickedOffers {
  title: string;
  forMe: boolean;
  offers: FilterRuleOffer[];
  error?: string;
}

/** "Not for me" / "This was for me": decides the item, then `onOffers` gets the rules to pick from. */
export function useFeedback(source: FilterSource, onOffers: (picked: PickedOffers) => void) {
  const filterFeedback = useAria((s) => s.filterFeedback);
  return async (itemId: string, title: string, forMe: boolean) => {
    const answer = await filterFeedback(source, itemId, forMe);
    onOffers({ title, forMe, offers: answer.offers ?? [], ...(answer.error ? { error: answer.error } : {}) });
  };
}

/** After "Not for me" or "This was for me": make it a rule, or leave it at this one. */
export function RuleOffers({ source, picked, onDone }: { source: FilterSource; picked: PickedOffers; onDone: (saved: string | null) => void }) {
  const settings = useSource(source);
  const setProactive = useAria((s) => s.setProactive);
  const aiOffer = picked.offers.find((o) => o.aiText);
  const [text, setText] = useState(aiOffer?.aiText ?? "");
  const [busy, setBusy] = useState(false);
  const accept = async (offer: FilterRuleOffer) => {
    if (!settings) return;
    setBusy(true);
    const saved = await setProactive(acceptOffer(source, offer, settings, text));
    setBusy(false);
    if (saved) onDone(offer.rule?.outcome === "read" ? "Rule saved, in preview: turn it on in Customize › Proactive." : "Rule saved.");
  };
  return (
    <div className="space-y-1.5 rounded border border-accent/50 bg-canvas/40 p-2 text-xs" data-testid="rule-offers">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1">
          {picked.error ?? (
            <>
              “{picked.title}” {source === "github" ? (picked.forMe ? "can't be marked unread again" : "is marked as read") : picked.forMe ? "is shown" : "is hidden"}. {source === "github" && picked.forMe ? "The next ones like it can stay:" : "Next time too?"}
            </>
          )}
        </span>
        <button type="button" data-testid="rule-offers-none" className={SMALL} onClick={() => onDone(null)}>
          {picked.error || (source === "github" && picked.forMe) ? "Close" : "Just this one"}
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5 phone:gap-2">
        {picked.offers
          .filter((o) => o.rule)
          .map((offer) => (
            <button key={offer.label} type="button" data-testid="rule-offer" disabled={busy} className={`${SMALL} max-w-full truncate`} title={offer.label} onClick={() => void accept(offer)}>
              {offer.label}
            </button>
          ))}
      </div>
      {aiOffer && (
        <div className="flex gap-1.5 phone:gap-2">
          <input aria-label="AI rule" data-testid="rule-offer-ai-text" value={text} maxLength={MAX_AI_RULE_TEXT} onChange={(e) => setText(e.target.value)} className={`${INPUT} min-w-0 flex-1`} />
          <button type="button" data-testid="rule-offer-ai" disabled={busy || text.trim().length < 3} className={SMALL} onClick={() => void accept(aiOffer)}>
            {aiOffer.label}
          </button>
        </div>
      )}
    </div>
  );
}
