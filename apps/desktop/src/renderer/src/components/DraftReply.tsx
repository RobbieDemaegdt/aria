/**
 * A drafted reply (docs/proactive-plan.md, Part 3): yours to edit, send, or keep in Outlook's drafts. Nothing leaves until a button
 * here is pressed, and what goes is the text in the box.
 */
import { ANSWERED_ALREADY, MAX_DRAFT_TEXT, type DraftSuggestion } from "@aria/protocol";
import { Copy, Save, Send, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { addressLine, firstGap } from "../proactive";
import { useAria } from "../store";
import { Button } from "./CardParts";

/** Puts `text` on the clipboard from the box it's in: that needs no permission. */
function copyFrom(box: HTMLTextAreaElement | null): boolean {
  if (!box) return false;
  box.focus();
  box.select();
  return document.execCommand("copy");
}

export function DraftReplyView({ suggestion }: { suggestion: DraftSuggestion }) {
  const finish = useAria((s) => s.finishDraft);
  const rewrite = useAria((s) => s.rewriteDraft);
  const cannot = useAria((s) => s.proactive?.mail.cannot);
  const written = suggestion.draft?.text ?? "";
  const [text, setText] = useState(written);
  const [wish, setWish] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<{ text: string; how?: "reply" | "reply_all" } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // Written again: the new text takes the place of yours, which it was made from.
  useEffect(() => setText(written), [written]);
  if (!suggestion.draft) return null;
  const { to, all, elsewhere } = suggestion.draft;
  const gap = firstGap(text);
  const everyone = all.length > to.length;
  const writing = suggestion.state !== "ready";
  const blocked = busy || writing || !text.trim();
  const go = async (how: "reply" | "reply_all" | "draft", anyway = false) => {
    setBusy(true);
    setError(null);
    const problem = await finish(suggestion.id, text, how, anyway);
    setBusy(false);
    if (problem) setError({ text: problem, ...(how !== "draft" ? { how } : {}) });
  };
  const ask = async (instruction: string) => {
    if (!instruction.trim()) return;
    setBusy(true);
    const problem = await rewrite(suggestion.id, text, instruction.trim());
    setBusy(false);
    setError(problem ? { text: problem } : null);
    if (!problem) setWish("");
  };
  return (
    <div className="space-y-1.5 rounded border border-accent/50 bg-canvas/40 p-2 text-xs" data-testid="draft-reply">
      <div className="text-muted" data-testid="draft-to">
        ARIA's draft. Send goes to <span className="text-fg">{addressLine(to) || suggestion.from}</span>
        {elsewhere && <span className="text-warn"> (the sender asks for answers there, which isn't the address they wrote from)</span>}
      </div>
      <textarea
        ref={box}
        aria-label="Reply"
        data-testid="draft-text"
        value={text}
        rows={Math.min(16, Math.max(5, text.split("\n").length + 1))}
        maxLength={MAX_DRAFT_TEXT}
        disabled={writing}
        onChange={(e) => {
          setText(e.target.value);
          setCopied(false);
        }}
        className="block w-full rounded border border-line bg-canvas p-2 text-fg outline-none focus:border-accent disabled:opacity-60"
      />
      {gap && (
        <div className="text-warn" data-testid="draft-gap">
          Fill in {gap} before you send it.
        </div>
      )}
      {suggestion.draft.error && !writing && <div className="text-warn">It couldn't be written again: {suggestion.draft.error}</div>}
      <div className="flex flex-wrap items-center gap-1.5 phone:gap-2">
        <Button testId="draft-send" primary disabled={blocked || gap !== undefined || cannot?.reply !== undefined} title={cannot?.reply ?? `Send to ${addressLine(to)}`} onClick={() => void go("reply")}>
          <Send className="h-3 w-3" /> Send
        </Button>
        {everyone && (
          <Button testId="draft-send-all" disabled={blocked || gap !== undefined || cannot?.reply_all !== undefined} title={cannot?.reply_all ?? `Send to ${all.join(", ")}`} onClick={() => void go("reply_all")}>
            <Users className="h-3 w-3" /> Reply all ({all.length})
          </Button>
        )}
        <Button testId="draft-save" disabled={blocked || cannot?.draft !== undefined} title={cannot?.draft ?? "Nothing is sent"} onClick={() => void go("draft")}>
          <Save className="h-3 w-3" /> Save to Outlook drafts
        </Button>
        <Button testId="draft-copy" disabled={!text} onClick={() => setCopied(copyFrom(box.current))}>
          <Copy className="h-3 w-3" /> {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      {everyone && <div className="truncate text-muted" title={all.join(", ")}>Reply all goes to {addressLine(all)}</div>}
      {(cannot?.reply ?? cannot?.draft) && <div className="text-muted" data-testid="draft-cannot">{cannot.reply ?? cannot.draft}</div>}
      <form
        className="flex flex-wrap items-center gap-1.5 phone:gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(wish);
        }}
      >
        <Button testId="draft-shorter" disabled={blocked} onClick={() => void ask("Make it shorter.")}>
          Shorter
        </Button>
        <Button testId="draft-formal" disabled={blocked} onClick={() => void ask("Make it more formal.")}>
          More formal
        </Button>
        <input aria-label="How to write it again" data-testid="draft-wish" value={wish} maxLength={500} placeholder="Or say how: decline politely, ask for Tuesday…" onChange={(e) => setWish(e.target.value)} className="min-w-0 flex-1 basis-48 rounded border border-line bg-canvas px-2 py-1 text-fg outline-none focus:border-accent" />
        <Button testId="draft-rewrite" type="submit" disabled={blocked || !wish.trim()}>
          Rewrite
        </Button>
      </form>
      {error && (
        <div className="flex flex-wrap items-center gap-2 text-bad" role="alert" data-testid="draft-error">
          {error.text}
          {error.how && error.text.includes(ANSWERED_ALREADY) && (
            <Button testId="draft-anyway" onClick={() => void go(error.how!, true)}>
              Send it anyway
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
