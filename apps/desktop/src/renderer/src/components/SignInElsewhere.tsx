/**
 * An MCP server's sign-in with ARIA on a server (docs/linux-plan.md, Phase G). The sign-in page opens here, in your browser. In the end
 * it sends that browser to an address on the server, which it can't find from here. So you give ARIA that address.
 */
import type { SignInState } from "@aria/protocol";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { useAria } from "../store";
import { Button } from "./CardParts";

export function SignInElsewhere({ state }: { state: SignInState }) {
  const page = useAria((s) => s.signInPage);
  const finishSignIn = useAria((s) => s.finishSignIn);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [given, setGiven] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finish = async () => {
    setBusy(true);
    const failed = await finishSignIn(state.server, address);
    setError(failed);
    setGiven(!failed);
    setBusy(false);
  };
  return (
    <div className="basis-full space-y-2 rounded border border-line bg-canvas/40 p-3 text-xs" data-testid="sign-in-elsewhere">
      {page ? (
        <a
          href={page}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="sign-in-open"
          className="inline-flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-white hover:bg-accent/90 phone:px-3.5 phone:text-sm"
        >
          <ExternalLink className="h-3 w-3" /> Open the sign-in page
        </a>
      ) : (
        <p className="text-muted">The sign-in page was opened on another device, or before this page was loaded again. Lost it? Cancel, and sign in again.</p>
      )}
      {state.endsOn && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (address.trim() && !busy) void finish();
          }}
        >
          <p className="text-muted">
            Once you&apos;ve signed in, your browser says that it can&apos;t open a page: that page is on the server. Copy its whole address, which starts with{" "}
            <code className="font-mono text-fg wrap-anywhere">{state.endsOn}</code>, and paste it here. You have five minutes.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              data-testid="sign-in-address"
              aria-label="The address the sign-in ended on"
              value={address}
              disabled={given}
              onChange={(event) => setAddress(event.target.value)}
              placeholder={`${state.endsOn}?code=…`}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 flex-1 basis-48 rounded border border-line bg-canvas px-2 py-1 font-mono text-fg outline-none focus:border-accent disabled:opacity-50"
            />
            <Button testId="sign-in-finish" type="submit" primary disabled={busy || given || !address.trim()}>
              {given ? "Signing in…" : "Finish"}
            </Button>
          </div>
          {error && (
            <p className="text-bad" role="alert" data-testid="sign-in-address-error">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
