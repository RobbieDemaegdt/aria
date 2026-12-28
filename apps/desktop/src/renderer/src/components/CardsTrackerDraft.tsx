// A task tracker config drafted from a server's own answers (D83): the draft, what ARIA read with it, Import and Discard.
import type { CardItem } from "@aria/protocol";
import { Check, FileJson, Loader2 } from "lucide-react";
import { useState } from "react";
import { useAria } from "../store";
import { draftProgressText, DRAFT_STATUS_LABEL, errorLines } from "../trackerSetup";
import { Button, Shell } from "./CardParts";
import { TryReport } from "./CustomizeTracker";

const TONE = { drafting: "border-accent/60", ready: "border-accent/60", failed: "border-bad/50", imported: "border-ok/50", discarded: "border-line" } as const;

export function TrackerDraftCard({ card }: { card: Extract<CardItem, { cardType: "tracker_draft" }> }) {
  const p = card.payload;
  const importTrackerDraft = useAria((s) => s.importTrackerDraft);
  const discardTrackerDraft = useAria((s) => s.discardTrackerDraft);
  const setCustomizePage = useAria((s) => s.setCustomizePage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (run: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(true);
    setError(await run());
    setBusy(false);
  };
  const importIt = (replace: boolean) => act(() => importTrackerDraft({ cardId: card.id, revision: p.revision, ...(replace ? { replace: true } : {}) }));
  const discard = () => act(() => discardTrackerDraft(card.id));

  const icon =
    p.status === "drafting" ? (
      <Loader2 className="h-4 w-4 animate-spin text-accent" />
    ) : p.status === "imported" ? (
      <Check className="h-4 w-4 text-ok" />
    ) : (
      <FileJson className="h-4 w-4 text-accent" />
    );

  return (
    <Shell
      testId="card-tracker-draft"
      cardId={card.id}
      tone={TONE[p.status]}
      icon={icon}
      title={
        <span data-testid="tracker-draft-title" data-status={p.status}>
          Tracker config from {p.server}
        </span>
      }
      right={
        <span className="shrink-0 text-xs text-muted" data-testid="tracker-draft-status">
          {DRAFT_STATUS_LABEL[p.status]}
        </span>
      }
    >
      <div className="mt-1 text-xs text-muted" data-testid="tracker-draft-progress">
        {draftProgressText(p)}
      </div>

      {p.status === "failed" && (
        <div className="mt-1.5 space-y-0.5 text-xs" data-testid="tracker-draft-error">
          {p.error && <div className="text-bad">{p.error}</div>}
          {errorLines((p.errors ?? []).join("\n"), 6).map((line, i) => (
            <div key={i} className="wrap-anywhere font-mono text-[11px] text-bad">
              {line}
            </div>
          ))}
          <div className="text-muted">
            Draft again with <span className="font-mono">/tracker new {p.server}</span>, or write the config by hand (docs/trackers.md).
          </div>
        </div>
      )}

      {p.draft && p.status !== "failed" && p.status !== "discarded" && (
        <div className="mt-2 space-y-1.5 text-xs" data-testid="tracker-draft-body">
          <div data-testid="tracker-draft-file">
            <span className="font-mono">{p.draft.file}</span> <span className="text-muted">({p.draft.hash})</span>
            {p.status === "drafting" && <span className="text-muted"> · the best draft so far</span>}
          </div>
          <div className="wrap-anywhere text-muted" data-testid="tracker-draft-link">
            Task links: <span className="font-mono text-fg">{p.draft.taskLink}</span> (written by the drafter: check it opens your tracker)
          </div>
          <div className="wrap-anywhere" data-testid="tracker-draft-reads">
            <span className="text-muted">ARIA would read without asking: </span>
            <span className="font-mono">{p.draft.reads.join(", ")}</span>
          </div>
          {p.draft.reserved.length > 0 && (
            <div className="wrap-anywhere" data-testid="tracker-draft-reserved">
              <span className="text-muted">Only the Time view may call, after your click: </span>
              <span className="font-mono">{p.draft.reserved.join(", ")}</span>
            </div>
          )}
          {p.report && <TryReport result={p.report} />}
          <div className="text-muted">
            Submit, Update and Delete were never tried. The Time view shows the exact payload of your first Submit before it runs.
          </div>
          <details>
            <summary className="cursor-pointer text-muted">The draft</summary>
            <textarea
              readOnly
              data-testid="tracker-draft-text"
              className="mt-1 h-56 w-full rounded border border-line bg-raised px-2 py-1 font-mono text-[11px]"
              value={p.draft.text}
              onFocus={(e) => e.currentTarget.select()}
            />
          </details>
        </div>
      )}

      {p.status === "ready" && p.exists && (
        <div className="mt-1.5 text-xs text-warn" data-testid="tracker-draft-exists">
          {p.exists.file} is already in the trackers folder{p.exists.active ? ", and it is the config in use" : ""}. Replace puts the draft in its place.
        </div>
      )}

      {p.status === "imported" && p.imported && (
        <div className="mt-1.5 space-y-0.5 text-xs" data-testid="tracker-draft-imported">
          <div className="text-ok">
            Imported as {p.imported.file}
            {p.imported.replaced ? ", in place of the one there" : ""}. Use it from the Task tracker panel in Customize › Integrations.
          </div>
          {p.imported.note && <div className="text-muted">{p.imported.note}</div>}
        </div>
      )}

      {error && (
        <div className="mt-1.5 text-xs text-bad" data-testid="tracker-draft-action-error">
          {error}
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-1.5 phone:gap-2">
        {p.status === "ready" && !p.exists && (
          <Button primary testId="tracker-draft-import" disabled={busy} onClick={() => void importIt(false)}>
            Import
          </Button>
        )}
        {p.status === "ready" && p.exists && (
          <Button primary testId="tracker-draft-replace" disabled={busy} onClick={() => void importIt(true)}>
            Replace
          </Button>
        )}
        {(p.status === "ready" || p.status === "drafting") && (
          <Button testId="tracker-draft-discard" disabled={busy} onClick={() => void discard()}>
            {p.status === "drafting" ? "Stop" : "Discard"}
          </Button>
        )}
        {p.status === "imported" && (
          <Button testId="tracker-draft-open" onClick={() => setCustomizePage("integrations")}>
            Integrations
          </Button>
        )}
      </div>
    </Shell>
  );
}
