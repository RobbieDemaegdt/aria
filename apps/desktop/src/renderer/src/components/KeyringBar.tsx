import { KeyRound } from "lucide-react";
import { isRemote } from "../pc";
import { useAria } from "../store";
import { Button } from "./CardParts";

/** Across the top while a Linux desktop's keyring is locked: ARIA runs, but can't reach your keys and tokens (docs/linux-plan.md). */
export function KeyringBar() {
  const state = useAria((s) => s.pc?.keys?.state);
  const setKeyStore = useAria((s) => s.setKeyStore);
  if (state !== "locked" && state !== "refused") return null;
  return (
    <div data-testid="keyring-bar" data-state={state} role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-warn/40 bg-warn/10 px-3 py-1.5 text-xs">
      <KeyRound className="h-3.5 w-3.5 shrink-0 text-warn" />
      <span className="min-w-0 flex-1 text-fg">
        {isRemote() ? "The PC's keyring is locked" : "Your keyring is locked"}: ARIA can't reach its keys yet.{" "}
        <span className="text-muted">
          {state === "locked" ? `Your desktop asks for its password${isRemote() ? " there" : ""}. The rest works.` : "The rest works."}
        </span>
      </span>
      {state === "refused" && !isRemote() && (
        <Button testId="keyring-bar-unlock" primary onClick={() => void setKeyStore("unlock")}>
          Ask again
        </Button>
      )}
    </div>
  );
}
