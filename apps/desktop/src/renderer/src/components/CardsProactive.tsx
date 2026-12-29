// The cards of what ARIA prepares by itself (docs/proactive-plan.md): plans that are ready, and notifications to mark as read.
import { conditionsText, type CardItem } from "@aria/protocol";
import { ClipboardList, ExternalLink, Filter, Inbox } from "lucide-react";
import { useState } from "react";
import { openPage } from "../openPage";
import { outcomeText } from "../proactive";
import { useAria } from "../store";
import { Button, Shell } from "./CardParts";
import { SuggestionItem } from "./Suggestions";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** GitHub notifications that look unimportant: a tick each, and one click. GitHub can't mark them unread again. */
export function InboxBatchCard({ card }: { card: Extract<CardItem, { cardType: "inbox_batch" }> }) {
  const mark = useAria((s) => s.markInboxBatch);
  const openSetting = useAria((s) => s.openSetting);
  /** What you unticked: the card can get new items while you look at it, and those start ticked. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const { items, status, result } = card.payload;
  const picked = items.filter((i) => !left.has(i.threadId));
  const open = status === "open";
  const title = status === "done" ? `${count(result?.marked ?? 0, "notification")} marked as read` : status === "working" ? "Marking notifications as read…" : `${count(items.length, "GitHub notification")} ${items.length === 1 ? "looks" : "look"} unimportant`;
  return (
    <Shell testId="card-inbox-batch" cardId={card.id} icon={<Inbox className="h-4 w-4 text-accent" />} title={<span data-testid="inbox-batch-title">{title}</span>}>
      <ul className="mt-1.5 max-h-72 space-y-0.5 overflow-y-auto text-xs">
        {items.map((item) => (
          <li key={item.threadId} data-testid="inbox-batch-item" data-thread-id={item.threadId} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-raised">
            {open && (
              <label className="inline-flex items-center justify-center phone:min-w-11">
                <input
                  type="checkbox"
                  aria-label={`Mark “${item.title}” as read`}
                  checked={!left.has(item.threadId)}
                  onChange={(e) => {
                    const next = new Set(left);
                    if (e.target.checked) next.delete(item.threadId);
                    else next.add(item.threadId);
                    setLeft(next);
                  }}
                />
              </label>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate phone:line-clamp-2 phone:whitespace-normal" title={item.title}>
                {item.title}
                <span className="text-muted">
                  {" "}
                  · {item.repo}
                  {item.number !== undefined ? ` #${item.number}` : ""}
                </span>
              </span>
              <span className="block truncate phone:line-clamp-2 phone:whitespace-normal text-muted" title={item.reason}>
                {item.reason}
              </span>
            </span>
            <button type="button" aria-label="Open on GitHub" title="Open on GitHub" onClick={() => openPage(item.url)} className="shrink-0 rounded p-0.5 text-muted hover:text-fg">
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      {result && (result.changed > 0 || result.failed > 0) && (
        <div className="mt-1 text-xs text-warn" data-testid="inbox-batch-result">
          {result.changed > 0 && <div>{count(result.changed, "notification")} stayed unread: something new happened there.</div>}
          {result.failed > 0 && (
            <div>
              {count(result.failed, "notification")} couldn't be marked. {result.error}
            </div>
          )}
        </div>
      )}
      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 phone:gap-2">
          <Button
            testId="inbox-batch-mark"
            primary
            disabled={picked.length === 0}
            title="GitHub can't mark them unread again"
            onClick={() => {
              setError(null);
              void mark(card.id, picked.map((i) => i.threadId)).then(setError);
            }}
          >
            Mark {picked.length} as read
          </Button>
          <Button testId="inbox-batch-rules" onClick={() => openSetting({ view: "customize", page: "proactive", section: "github-rules" })}>
            Change the rules
          </Button>
          {left.size > 0 && <span className="text-xs text-muted">What you leave out stays unread, and isn't proposed again.</span>}
        </div>
      )}
      {error && <div className="mt-1 text-xs text-bad">{error}</div>}
    </Shell>
  );
}

/** What is ready, in one card that follows the list: with nothing left on it, it's gone. */
export function SuggestionsCard({ card }: { card: Extract<CardItem, { cardType: "suggestions" }> }) {
  const suggestions = useAria((s) => s.proactive?.suggestions);
  const items = card.payload.ids.flatMap((id) => suggestions?.find((s) => s.id === id) ?? []);
  return (
    <Shell testId="card-suggestions" cardId={card.id} icon={<ClipboardList className="h-4 w-4 text-accent" />} title={`ARIA prepared ${items.length === 1 ? "something" : `${items.length} things`} for you`}>
      <ul className="mt-1 space-y-0.5">
        {items.map((s) => (
          <SuggestionItem key={s.id} suggestion={s} />
        ))}
      </ul>
    </Shell>
  );
}

/** A rule ARIA proposes: what it would do, why, and your click. */
export function FilterRuleCard({ card }: { card: Extract<CardItem, { cardType: "filter_rule" }> }) {
  const decide = useAria((s) => s.decideFilterRule);
  const openSetting = useAria((s) => s.openSetting);
  const [error, setError] = useState<string | null>(null);
  const { source, rule, aiText, why, status } = card.payload;
  const what = source === "mail" ? "emails" : "GitHub notifications";
  const preview = source === "github" && rule?.outcome === "read";
  return (
    <Shell testId="card-filter-rule" cardId={card.id} icon={<Filter className="h-4 w-4 text-accent" />} title={status === "saved" ? "Rule saved" : status === "declined" ? "No rule" : `A rule for your ${what}?`}>
      <div className="mt-1 text-xs text-muted">{why}</div>
      <div className="mt-1 text-xs" data-testid="filter-rule-text">
        {rule ? (
          <>
            {conditionsText(source, rule)} <span className="text-muted">→</span> <span className="font-medium">{outcomeText(source, rule)}</span>
          </>
        ) : (
          <>“{aiText}”</>
        )}
      </div>
      {preview && status !== "declined" && <div className="mt-1 text-xs text-muted">It starts in preview: turn it on in Customize › Proactive to let ARIA mark them by itself.</div>}
      <div className="mt-2 flex flex-wrap gap-1.5 phone:gap-2">
        {status === "open" ? (
          <>
            <Button testId="filter-rule-save" primary onClick={() => void decide(card.id, true).then(setError)}>
              Save rule
            </Button>
            <Button testId="filter-rule-decline" onClick={() => void decide(card.id, false).then(setError)}>
              No thanks
            </Button>
          </>
        ) : (
          <Button testId="filter-rule-open" onClick={() => openSetting({ view: "customize", page: "proactive", section: `${source}-${rule ? "rules" : "ai-rules"}` })}>
            Show the rules
          </Button>
        )}
      </div>
      {error && <div className="mt-1 text-xs text-bad">{error}</div>}
    </Shell>
  );
}
