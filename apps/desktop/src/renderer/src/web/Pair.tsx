/** Adding this device to ARIA: the code from the PC's screen, then your click there. */
import type { LanClaimAnswer, LanPairAnswer } from "@aria/protocol";
import { LoaderCircle, MonitorSmartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { isServer, onServer, say } from "../pc";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 outline-none focus:border-accent";

async function post<T>(route: string, body: unknown): Promise<T> {
  const response = await fetch(`/api/${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  return (await response.json()) as T;
}

/** A name to start with: "Pixel 8", "Android phone", "Windows PC". */
export function deviceName(agent: string): string {
  const model = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?\)/.exec(agent)?.[1]?.trim();
  if (model && model.length > 1 && !/^wv$/.test(model)) return model.slice(0, 40);
  if (/Android/.test(agent)) return "Android phone";
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Macintosh/.test(agent)) return "Mac";
  if (/Windows/.test(agent)) return "Windows PC";
  return "My device";
}

export function Pair({ code, removed, onPaired }: { code: string | null; removed: boolean; onPaired: (token: string) => void }) {
  const [typed, setTyped] = useState("");
  const [name, setName] = useState(() => deviceName(navigator.userAgent));
  const [asked, setAsked] = useState<{ request: string; digits: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Until you decide on the PC. The phone's screen can go off meanwhile: it asks on when it's back.
  useEffect(() => {
    if (!asked) return;
    let current = true;
    const timer = setInterval(() => {
      void post<LanClaimAnswer>("claim", { request: asked.request })
        .then((answer) => {
          if (!current || answer.state === "waiting") return;
          current = false;
          if (answer.state === "allowed") onPaired(answer.token);
          else {
            setAsked(null);
            setError(isServer() ? `It wasn't allowed on the server, or it took too long. Run ${onServer("devices add")} there again.` : "It wasn't allowed on the PC, or it took too long. Start Add a device there again.");
          }
        })
        .catch(() => {
          // No connection right now: it asks again.
        });
    }, 1_000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [asked, onPaired]);

  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      const answer = await post<LanPairAnswer | { ok: false; error: string }>("pair", { code: code ?? typed, name, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (answer.ok) setAsked(answer);
      else setError(answer.error);
    } catch {
      setError(say("The PC doesn't answer. Is this device on the same network?"));
    }
    setBusy(false);
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6" data-testid="pair">
      <div className="flex items-center gap-3">
        <MonitorSmartphone className="h-8 w-8 shrink-0 text-accent" />
        <h1 className="text-xl font-semibold">Add this device to ARIA</h1>
      </div>
      {asked ? (
        <div className="space-y-4" data-testid="pair-waiting">
          <p>
            {isServer()
              ? "The server's terminal asks whether to let this device in. Check that it shows the same number, then answer yes there."
              : "Your PC asks whether to let this device in. Check that it shows the same number, then click Allow there."}
          </p>
          <div className="rounded-xl border border-line bg-panel py-6 text-center font-mono text-4xl tracking-[0.3em]" data-testid="pair-digits">
            {asked.digits}
          </div>
          <div className="flex items-center justify-center gap-2 text-sm text-muted">
            <LoaderCircle className="h-4 w-4 animate-spin" /> {say("Waiting for the PC…")}
          </div>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && (code ?? typed.trim())) void ask();
          }}
        >
          {removed && <p className="rounded-lg border border-warn/50 bg-warn/10 px-3 py-2 text-sm">This device was removed from ARIA. Add it again to go on.</p>}
          {!code && (
            <>
              <p className="text-sm text-muted">
                {isServer()
                  ? `On the server, run ${onServer("devices add")}. Scan the code it shows, or type the short one:`
                  : "On the PC, open ARIA and go to Customize › General › Devices › Add a device. Scan the code there, or type the short one:"}
              </p>
              <label className="block space-y-1">
                <span className="text-sm text-muted">Code</span>
                <input data-testid="pair-code" className={`${field} font-mono uppercase tracking-widest`} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="XXXX-XXXX" value={typed} maxLength={12} onChange={(e) => setTyped(e.target.value)} />
              </label>
            </>
          )}
          <label className="block space-y-1">
            <span className="text-sm text-muted">What ARIA calls this device</span>
            <input data-testid="pair-name" className={field} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </label>
          {error && (
            <p className="text-sm text-bad" data-testid="pair-error">
              {error}
            </p>
          )}
          <button type="submit" data-testid="pair-add" disabled={busy || (!code && !typed.trim())} className="w-full rounded-lg bg-accent px-4 py-2.5 font-medium text-white disabled:opacity-40">
            Add this device
          </button>
        </form>
      )}
    </main>
  );
}
