/** ARIA's page for other devices (D109): the same app as in the window, over a connection to the PC. */
import type { PcFolders } from "@aria/protocol";
import { LoaderCircle } from "lucide-react";
import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../App";
import { useAria } from "../store";
import "../styles.css";
import { webApi } from "./api";
import { forgetStep, Recognize } from "./Certificate";
import { PcConnection, type LinkState } from "./connection";
import { FolderDialog } from "./FolderDialog";
import { Pair } from "./Pair";
import { watchInstall } from "./install";
import { PinDialog } from "./PinDialog";
import { inApp, isThere, joinApp } from "./in-app";
import { watchTarget } from "./target";
import { checkTrust, onTrust, trusts, useTrust, watchTrust } from "./trust";
import { isServer } from "../pc";

const TOKEN_KEY = "aria.token";
/** For this tab only: it's there again when the browser drops the page while you're in the phone's Settings. */
const FRESH_KEY = "aria.recognize";
/** A connection that's gone for less than this isn't worth a word. */
const QUIET_MS = 1_500;
/** After this it's more than a nap. */
const LONG_MS = 20_000;

/** The code in the link you scanned. It works once, so it goes from the address (and the history) right away. */
function takeCode(): string | null {
  // With a fingerprint after it, it's the link for ARIA's app, and a browser can use it all the same.
  const code = /^#add=([\w-]+)(?:&ca=[\w-]+)?$/.exec(location.hash)?.[1] ?? null;
  if (code) history.replaceState(null, "", "/");
  return code;
}

type Asking = { answer: (unlocked: boolean) => void } | null;
type Picking = { title: string; list: (path?: string) => Promise<PcFolders>; answer: (folder: string | undefined) => void } | null;

function Connected({ connection, link, asking, setAsking }: { connection: PcConnection; link: LinkState; asking: Asking; setAsking: (asking: Asking) => void }) {
  const [late, setLate] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (link === "online") {
      setLate(false);
      setLong(false);
      return;
    }
    const timers = [setTimeout(() => setLate(true), QUIET_MS), setTimeout(() => setLong(true), LONG_MS)];
    return () => timers.forEach(clearTimeout);
  }, [link]);
  return (
    <div className="flex h-full flex-col">
      {late && (
        <div role="status" data-testid="reconnecting" className="flex shrink-0 items-center justify-center gap-2 bg-warn/15 px-3 py-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] text-sm text-warn">
          <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" />
          <span>
            {isServer() ? "Reconnecting to the server… It may be off, or on another network." : "Reconnecting to your PC… It may be asleep, or on another network."}
            {long && (
              <>
                {" "}
                {isServer() ? "If it's on and ARIA runs there," : "If it's awake and ARIA runs there,"}{" "}
                <a href="/?check" data-testid="reconnecting-check" className="underline">
                  see what your browser says
                </a>
                .
              </>
            )}
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <App />
      </div>
      {asking && (
        <PinDialog
          give={(pin) => connection.givePin(pin)}
          close={(unlocked) => {
            setAsking(null);
            asking.answer(unlocked);
          }}
        />
      )}
    </div>
  );
}

function Device() {
  const [code] = useState(takeCode);
  const [token, setToken] = useState<string | null>(() => (code ? null : localStorage.getItem(TOKEN_KEY)));
  const [removed, setRemoved] = useState(false);
  const [link, setLink] = useState<LinkState>("connecting");
  const [asking, setAsking] = useState<Asking>(null);
  const [picking, setPicking] = useState<Picking>(null);
  const [connection, setConnection] = useState<PcConnection | null>(null);
  /** Added just now, and not told to do that later: the only time it's asked. */
  const [fresh, setFreshHere] = useState(() => sessionStorage.getItem(FRESH_KEY) === "1");
  const setFresh = useCallback((next: boolean) => {
    if (next) sessionStorage.setItem(FRESH_KEY, "1");
    else sessionStorage.removeItem(FRESH_KEY);
    setFreshHere(next);
  }, []);
  const trust = useTrust();

  useEffect(() => {
    if (!token) return;
    let pin: Promise<boolean> | undefined;
    const app = inApp();
    const visible = () => (app ? isThere() : document.visibilityState === "visible");
    const made = new PcConnection({
      token,
      fetch: (...args) => fetch(...args),
      onLink: setLink,
      onReset: () => void useAria.getState().reload(),
      // Two changes that need it at once ask once.
      askPin: () => (pin ??= new Promise<boolean>((answer) => setAsking({ answer })).finally(() => (pin = undefined))),
      visible,
      trusts,
      toasts: app !== undefined,
    });
    window.aria = webApi(made, localStorage, {
      folder: (title, list) => new Promise((answer) => setPicking({ title, list: (path) => list(path === undefined ? {} : { path }), answer })),
      confirm: (question) => window.confirm(question),
      renew: () => location.reload(),
    });
    window.ariaRemote = true;
    made.start();
    setConnection(made);
    const shown = () => {
      made.shown(visible());
      if (visible()) made.look();
    };
    const look = () => made.look();
    const known = onTrust(() => made.shown(visible()));
    const left = app && joinApp(app, made);
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("online", look);
    window.addEventListener("pageshow", look);
    return () => {
      left?.();
      known();
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("online", look);
      window.removeEventListener("pageshow", look);
      made.stop();
      setConnection(null);
    };
  }, [token]);

  // Done: a next time, with another certificate, starts at the first step.
  useEffect(() => {
    if (trust !== "yes") return;
    forgetStep();
    setFresh(false);
  }, [trust, setFresh]);

  // Without the PC there was no answer.
  useEffect(() => {
    if (link === "online") void checkTrust();
  }, [link]);

  useEffect(() => {
    if (link !== "unpaired") return;
    localStorage.removeItem(TOKEN_KEY);
    setRemoved(true);
    setToken(null);
  }, [link]);

  const paired = useCallback((next: string) => {
    localStorage.setItem(TOKEN_KEY, next);
    setRemoved(false);
    setLink("connecting");
    setFresh(true);
    setToken(next);
  }, [setFresh]);

  if (!token) return <Pair code={code} removed={removed} onPaired={paired} />;
  if (!connection) return null;
  return (
    <>
      <Connected connection={connection} link={link} asking={asking} setAsking={setAsking} />
      {fresh && trust === "no" && <Recognize onLater={() => setFresh(false)} />}
      {picking && (
        <FolderDialog
          title={picking.title}
          list={picking.list}
          close={(folder) => {
            setPicking(null);
            picking.answer(folder);
          }}
        />
      )}
    </>
  );
}

// In the app there's nothing to install.
if (!inApp()) watchInstall();
watchTrust();
watchTarget();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Device />
  </StrictMode>,
);
