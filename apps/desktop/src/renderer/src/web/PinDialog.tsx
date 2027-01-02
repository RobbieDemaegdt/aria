/** The PIN, asked when a sensitive change needs it; then ten minutes not again. */
import { useState } from "react";
import { FullScreen } from "../components/PhoneParts";
import { isServer, onServer, say } from "../pc";

export function PinDialog({ give, close }: { give: (pin: string) => Promise<"right" | "wrong" | "locked" | "none">; close: (unlocked: boolean) => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const answer = await give(pin);
      if (answer === "right") {
        close(true);
        return;
      }
      setError(answer === "wrong" ? "That isn't your PIN." : isServer() ? `Too many wrong PINs. Allow this device to try again, on the server: ${onServer("devices unlock")}` : "Too many wrong PINs. Allow this device to try again on the PC, in Customize › General › Devices.");
      setPin("");
    } catch {
      setError(say("No connection to your PC. Try again."));
    }
    setBusy(false);
  };
  return (
    <FullScreen testId="pin-screen" title="Your PIN" onClose={() => close(false)}>
      <form
        className="mx-auto max-w-sm space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (pin.length >= 6 && !busy) void submit();
        }}
      >
        <p className="text-sm text-muted">This change loosens a safety rule, or brings in something ARIA runs or keeps secret. After your PIN, the next ten minutes need none.</p>
        <input
          data-testid="pin-input"
          aria-label="PIN"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={pin}
          maxLength={12}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          className="w-full rounded-lg border border-line bg-panel px-3 py-2.5 text-center tracking-[0.4em] outline-none focus:border-accent"
        />
        {error && (
          <p className="text-sm text-bad" data-testid="pin-error">
            {error}
          </p>
        )}
        <button type="submit" data-testid="pin-give" disabled={busy || pin.length < 6} className="w-full rounded-lg bg-accent px-4 py-2.5 font-medium text-white disabled:opacity-40">
          Go on
        </button>
      </form>
    </FullScreen>
  );
}
