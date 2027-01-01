/**
 * Customize › General › Devices (docs/lan-access-plan.md, D109): using ARIA from a phone or another PC on the network. The switch,
 * the PIN for sensitive changes, adding a device with its code, and the devices with what each may do. On another device only the
 * list is there: the rest is decided at the PC. The code has the PC's address, and says what's wrong when no device comes (D112).
 */
import type { LanCheckItem, LanDevice, LanPairing, LanState } from "@aria/protocol";
import { Check, LoaderCircle, Smartphone, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { encode } from "uqr";
import { errorText, useAria } from "../store";
import { Certificate } from "../web/Certificate";
import { inApp } from "../web/in-app";
import { HomeScreen, SpeakHereSetting } from "../web/ThisDevice";
import { Copyable } from "./Copyable";
import { EditorSetting } from "./OpenInEditor";
import { SettingsSection } from "./Settings";
import { isServer, onServer, say } from "../pc";
import { useWords } from "../words";

const small = "rounded border border-line px-2 py-1 text-xs text-fg hover:border-accent disabled:opacity-40";
const primary = "rounded bg-accent px-3 py-1 text-xs text-white hover:bg-accent/90 disabled:opacity-40";

/** "just now", "5 minutes ago", "3 days ago". */
export function seenText(device: Pick<LanDevice, "connected" | "lastSeenAt">, now: number): string {
  if (device.connected) return "open now";
  const minutes = Math.floor((now - device.lastSeenAt) / 60_000);
  if (minutes < 2) return "seen just now";
  if (minutes < 60) return `seen ${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `seen ${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `seen ${days} day${days === 1 ? "" : "s"} ago`;
}

function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: "M", border: 2 });
  const path = data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="The code to scan" data-testid="lan-qr" data-link={text} className="h-56 w-56 rounded-lg bg-white" shapeRendering="crispEdges">
      <path d={path} fill="#000" />
    </svg>
  );
}

/** What Check says about the network and Windows' firewall, and asking it again or having it allow ARIA. */
function useChecks() {
  const [items, setItems] = useState<LanCheckItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (what: () => Promise<LanCheckItem[]>) => {
    setBusy(true);
    setError(null);
    try {
      setItems(await what());
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  }, []);
  return { items, busy, error, run };
}

function CheckList({ items, busy, run, testId }: { items: LanCheckItem[]; busy: boolean; run: (what: () => Promise<LanCheckItem[]>) => Promise<void>; testId: string }) {
  const words = useWords();
  return (
    <ul className="space-y-1 text-xs" data-testid={testId}>
      {items.map((item) => (
        <li key={item.id} className={`flex items-start gap-2 ${item.ok ? "text-muted" : "text-warn"}`} data-check={item.id} data-ok={item.ok}>
          {item.ok ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" /> : <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
          <span>
            {item.text}
            {item.fix === "firewall" && (
              <button type="button" data-testid="lan-allow-firewall" className={`${small} ml-2`} disabled={busy} title={words.allowFirewallHint} onClick={() => void run(() => window.aria.allowLanFirewall())}>
                {words.allowFirewall}
              </button>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The certificate as a file on this PC, for a phone that can't download it (D113). */
function SaveCertificate() {
  const [said, setSaid] = useState<{ file: string } | { error: string } | null>(null);
  const save = async () => {
    try {
      setSaid(await window.aria.saveLanCertificate());
    } catch (e) {
      setSaid({ error: errorText(e) });
    }
  };
  return (
    <>
      <button type="button" data-testid="lan-save-certificate" className={small} title="For a phone that can't download it" onClick={() => void save()}>
        Save the certificate…
      </button>
      {said && (
        <span role="status" data-testid="lan-certificate-saved" className={`min-w-0 basis-full wrap-anywhere text-xs ${"file" in said ? "text-muted" : "text-bad"}`}>
          {"file" in said ? `Saved as ${said.file}. Send it to the device by cable, Quick Share or mail: there's nothing secret in it. On an Android phone, don't open the file. Install it from the phone's Settings, as ARIA there shows.` : said.error}
        </span>
      )}
    </>
  );
}

/** Without a device for this long, something is probably in its way. */
const SILENT_MS = 20_000;

/** How far the device is, as far as the PC can tell: it only hears of one that finds it. */
export function Progress({ reached, waitedMs, byName, several }: { reached: boolean; waitedMs: number; byName: boolean; several: boolean }) {
  if (reached) {
    return (
      <p className="flex items-start gap-2 text-xs text-ok" role="status" data-testid="add-device-reached">
        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />A device reached this PC. On it, go on past the browser&apos;s warning (Advanced), then tap Add this device.
      </p>
    );
  }
  if (waitedMs < SILENT_MS) return null;
  return (
    <div className="space-y-1 rounded border border-line bg-canvas px-3 py-2 text-xs" role="status" data-testid="add-device-silent">
      <p className="text-warn">No device has reached this PC yet. If its browser shows an error:</p>
      <ul className="list-disc space-y-1 pl-4 text-muted">
        {byName && <li>It can&apos;t find the PC (DNS_PROBE_FINISHED_NXDOMAIN): choose an address above instead of the name, and scan again.</li>}
        <li>It takes too long, or can&apos;t be reached: put it on the same network as this PC. Not on a guest Wi-Fi, mobile data or a VPN.</li>
        {several && !byName && <li>Still nothing: choose the next address above, and scan again.</li>}
      </ul>
    </div>
  );
}

/** Add a device: the code, then the question whether to let it in. */
function AddDevice({ pairing, fingerprint, devices, close, act }: { pairing: LanPairing; fingerprint: string | undefined; devices: LanDevice[]; close: () => void; act: (what: () => Promise<LanState>) => Promise<void> }) {
  const element = useRef<HTMLDialogElement>(null);
  const [host, setHost] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  /** Since when this code is on the screen. */
  const [since, setSince] = useState(now);
  const checks = useChecks();
  const { run } = checks;
  useEffect(() => {
    if (element.current && !element.current.open) element.current.showModal();
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  // What's wrong on this side shows here, before you wonder at the phone.
  useEffect(() => void run(() => window.aria.checkLanAccess()), [run]);
  useEffect(() => setSince(Date.now()), [pairing.shortCode, host]);
  const shown = pairing.links.find((l) => l.host === host) ?? pairing.links[0];
  const byName = shown !== undefined && shown.adapter === undefined;
  const { replaces } = pairing;
  const trusts = devices.find((d) => d.id === pairing.added?.id)?.trusts === true;
  const wrong = checks.items?.filter((item) => !item.ok) ?? [];
  const address = shown?.link.replace(/\/#.*$/, "") ?? "";
  const left = Math.max(0, Math.ceil((pairing.expiresAt - now) / 1_000));
  const over = pairing.ended ?? (left === 0 && !pairing.added ? "expired" : undefined);
  return (
    <dialog
      ref={element}
      data-testid="add-device"
      aria-labelledby="add-device-title"
      className="m-auto w-[30rem] max-w-[92vw] rounded-lg border border-line bg-panel p-5 text-sm text-fg shadow-xl backdrop:bg-black/50"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 id="add-device-title" className="text-base font-semibold">
          {replaces ? `Add ${replaces.name} again` : "Add a device"}
        </h2>
        <button type="button" aria-label="Close" data-testid="add-device-close" onClick={close} className="rounded p-1 text-muted hover:bg-raised hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      {pairing.added ? (
        <div className="space-y-3" data-testid="add-device-done">
          <p className="flex items-center gap-2 text-ok">
            <Check className="h-4 w-4" /> {pairing.added.name} is added.
          </p>
          {trusts ? (
            <p className="text-muted">Its browser recognizes this PC, so there&apos;s nothing more to do.</p>
          ) : (
            <p className="text-muted" data-testid="add-device-certificate">
              One more step, on the device: its screen says how to let it recognize this PC. Then its browser stops warning. Doesn&apos;t the certificate download there? Save it here and send it.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={primary} onClick={close}>
              Done
            </button>
            {!trusts && <SaveCertificate />}
          </div>
        </div>
      ) : pairing.request ? (
        <div className="space-y-4" data-testid="add-device-request">
          <p>
            Let <span className="font-semibold">{pairing.request.name}</span> use ARIA?{" "}
            {replaces
              ? `It takes the place of ${replaces.name} on the list, and ${replaces.access === "look" ? "can only look, as before" : "has full control, as before"}.`
              : "It can do everything you can here; sensitive changes ask for your PIN."}{" "}
            Allow it only if it shows this number:
          </p>
          <div className="rounded-lg border border-line bg-canvas py-4 text-center font-mono text-3xl tracking-[0.3em]" data-testid="add-device-digits">
            {pairing.request.digits}
          </div>
          <div className="flex gap-2">
            <button type="button" data-testid="add-device-allow" className={primary} onClick={() => void act(() => window.aria.decidePairing({ requestId: pairing.request!.id, allow: true }))}>
              Allow
            </button>
            {!replaces && (
              <button type="button" data-testid="add-device-allow-look" className={small} title="It can read everything, and change nothing" onClick={() => void act(() => window.aria.decidePairing({ requestId: pairing.request!.id, allow: true, access: "look" }))}>
                Allow, look only
              </button>
            )}
            <button type="button" data-testid="add-device-refuse" className={`${small} ml-auto`} onClick={() => void act(() => window.aria.decidePairing({ requestId: pairing.request!.id, allow: false }))}>
              Don&apos;t allow
            </button>
          </div>
        </div>
      ) : over ? (
        <div className="space-y-3" data-testid="add-device-over">
          <p className="text-warn">{over === "tries" ? "Too many wrong codes came in, so this one doesn't work anymore." : "This code's five minutes are over."}</p>
          <button type="button" className={primary} onClick={() => void act(() => window.aria.openPairing(replaces ? { deviceId: replaces.id } : {}))}>
            Make a new code
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {wrong.length > 0 && <CheckList items={wrong} busy={checks.busy} run={run} testId="add-device-checks" />}
          {checks.error && <p className="text-xs text-bad">{checks.error}</p>}
          <div className="flex gap-4">
            {shown && <QrCode text={shown.link} />}
            <div className="min-w-0 flex-1 space-y-2 text-xs text-muted">
              <p className="text-sm text-fg">Scan this with the phone&apos;s camera. It has to be on the same network as this PC.</p>
              <p>The browser warns about ARIA&apos;s certificate the first time: choose Advanced, then go on to the page.</p>
              <p data-testid="add-device-left">
                The code works once, for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} more.
              </p>
            </div>
          </div>
          <p className="text-xs text-muted">
            Without a camera: open <span className="select-all font-mono text-fg">{address}</span> and type{" "}
            <span className="select-all font-mono text-fg" data-testid="add-device-code">
              {pairing.shortCode}
            </span>
          </p>
          {shown?.appLink && (
            <div className="space-y-1 text-xs text-muted">
              <p>In ARIA&apos;s app on another computer: Add an ARIA…, and paste this link there.</p>
              <Copyable text={shown.appLink} testId="add-device-app-link" />
              {fingerprint && (
                <p>
                  Or type the address and the code there, and compare this: <span className="select-all font-mono wrap-anywhere" data-testid="add-device-fingerprint">{fingerprint}</span>
                </p>
              )}
            </div>
          )}
          {shown && pairing.links.length > 1 && (
            <div className="space-y-1 text-xs text-muted">
              <label className="flex items-center gap-2">
                The code leads to
                <select data-testid="add-device-host" value={shown.host} onChange={(e) => setHost(e.target.value)} className="min-w-0 rounded border border-line bg-canvas px-1.5 py-0.5 text-fg outline-none focus:border-accent">
                  {pairing.links.map((l) => (
                    <option key={l.host} value={l.host}>
                      {l.adapter ?? "This PC's name"} · {l.host}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                {byName
                  ? "The name stays the same when the PC's address changes, but many phones can't find it."
                  : "If your router ever gives this PC another address, you add the device again. Reserving the address in the router prevents that."}
              </p>
            </div>
          )}
          <Progress reached={pairing.reached === true} waitedMs={now - since} byName={byName} several={pairing.links.filter((l) => l.adapter !== undefined).length > 1} />
        </div>
      )}
    </dialog>
  );
}

function Pin({ hasPin, act }: { hasPin: boolean; act: (what: () => Promise<LanState>, done?: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState("");
  const good = /^\d{6,12}$/.test(pin);
  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="lan-pin">
        <span className={hasPin ? "text-muted" : "text-warn"}>{hasPin ? "A PIN is set. Sensitive changes from a device ask for it." : "No PIN yet, so devices can't make sensitive changes: rules, the sandbox, servers, plugins, keys."}</span>
        <button type="button" data-testid="lan-pin-edit" className={small} onClick={() => setEditing(true)}>
          {hasPin ? "Change PIN" : "Set a PIN"}
        </button>
        {hasPin && (
          <button type="button" data-testid="lan-pin-remove" className={small} onClick={() => void act(() => window.aria.setLanPin({ pin: null }), "The PIN is gone: devices can't make sensitive changes.")}>
            Remove
          </button>
        )}
      </div>
    );
  }
  return (
    <form
      className="flex flex-wrap items-center gap-2 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        if (!good) return;
        setEditing(false);
        setPin("");
        void act(() => window.aria.setLanPin({ pin }), "The PIN is set.");
      }}
    >
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        aria-label="New PIN"
        data-testid="lan-pin-input"
        placeholder="6 to 12 digits"
        value={pin}
        maxLength={12}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
        className="w-36 rounded border border-line bg-canvas px-2 py-1 outline-none focus:border-accent"
      />
      <button type="submit" data-testid="lan-pin-save" className={primary} disabled={!good}>
        Save PIN
      </button>
      <button
        type="button"
        className={small}
        onClick={() => {
          setEditing(false);
          setPin("");
        }}
      >
        Cancel
      </button>
    </form>
  );
}

function DeviceRow({ device, now, remote, act }: { device: LanDevice; now: number; remote: boolean; act: (what: () => Promise<LanState>, done?: string) => Promise<void> }) {
  const [removing, setRemoving] = useState(false);
  return (
    <li className="space-y-1.5 rounded border border-line bg-canvas px-3 py-2 text-xs" data-testid="lan-device" data-device={device.name}>
      <div className="flex flex-wrap items-center gap-2">
        <Smartphone className={`h-4 w-4 shrink-0 ${device.connected ? "text-ok" : "text-muted"}`} />
        <span className="min-w-0 truncate text-sm font-medium">{device.name}</span>
        <span className="text-muted">
          {seenText(device, now)}
          {device.trusts !== undefined && <span data-testid="lan-device-trusts">{device.trusts ? " · certificate installed" : " · no certificate yet"}</span>}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {remote ? (
            <span className="text-muted">{device.access === "full" ? "Full control" : "Look only"}</span>
          ) : (
            <select
              aria-label={`What ${device.name} may do`}
              data-testid="lan-device-access"
              value={device.access}
              onChange={(e) => void act(() => window.aria.setDeviceAccess({ deviceId: device.id, access: e.target.value as LanDevice["access"] }))}
              className="rounded border border-line bg-panel px-1.5 py-0.5 text-xs outline-none focus:border-accent"
            >
              <option value="full">Full control</option>
              <option value="look">Look only</option>
            </select>
          )}
          {removing ? (
            <>
              <button type="button" data-testid="lan-device-remove-confirm" className="rounded border border-bad/50 bg-bad/10 px-2 py-1 text-bad" onClick={() => void act(() => window.aria.removeDevice({ deviceId: device.id }), `${device.name} can't use ARIA anymore.`)}>
                Remove it
              </button>
              <button type="button" className={small} onClick={() => setRemoving(false)}>
                Keep
              </button>
            </>
          ) : (
            <button type="button" data-testid="lan-device-remove" className={small} onClick={() => setRemoving(true)}>
              Remove
            </button>
          )}
        </span>
      </div>
      {device.lostHost && (
        <div className="flex flex-wrap items-center gap-2 text-warn" data-testid="lan-device-lost">
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            {say("It knows this PC as")} <span className="font-mono">{device.lostHost}</span>, {say("and the PC isn't there now. On another network that's normal: it works again back on the old one. Otherwise, add it again.")}
          </span>
          {!remote && (
            <button type="button" data-testid="lan-device-again" className={small} onClick={() => void act(() => window.aria.openPairing({ deviceId: device.id }))}>
              Add again…
            </button>
          )}
        </div>
      )}
      {device.pinLocked && (
        <div className="flex flex-wrap items-center gap-2 text-warn" data-testid="lan-device-locked">
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" /> Five wrong PINs came from it, so it can&apos;t make sensitive changes.
          {!remote && (
            <button type="button" className={small} onClick={() => void act(() => window.aria.allowDevicePin({ deviceId: device.id }))}>
              Let it try again
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function DevicesSection({ onSaved }: { onSaved: (msg: string | null) => void }) {
  const lan = useAria((s) => s.lan);
  const [error, setError] = useState<string | null>(null);
  const checks = useChecks();
  const [now, setNow] = useState(Date.now());
  const remote = window.ariaRemote === true;

  useEffect(() => {
    window.aria
      .getLanState()
      .then((state) => useAria.setState({ lan: state }))
      .catch((e: unknown) => setError(errorText(e)));
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const act = async (what: () => Promise<LanState>, done?: string) => {
    setError(null);
    onSaved(null);
    try {
      useAria.setState({ lan: await what() });
      if (done) onSaved(done);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <SettingsSection id="devices" testId="devices-section" className="space-y-3">
      <div className="font-medium">Devices</div>
      {remote ? (
        <p className="text-xs text-muted">
          {isServer()
            ? `The devices that can use ARIA. Adding one, what each may do and the PIN are decided on the server, with ${onServer("devices")}.`
            : "The devices that can use ARIA. Adding one, and what each may do, is decided at the PC."}
        </p>
      ) : (
        <>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" data-testid="lan-enabled" checked={lan?.enabled === true} disabled={!lan} onChange={(e) => void act(() => window.aria.setLanAccess({ enabled: e.target.checked }))} />
            Use ARIA from other devices on this network
          </label>
          <p className="text-xs text-muted">
            ARIA opens in the browser of a phone or another PC on the same Wi-Fi or cable network, once you&apos;ve added it here. Nothing goes over the internet, and this PC has to be awake.
          </p>
        </>
      )}
      {lan?.enabled && !remote && (
        <>
          {lan.problem ? (
            <div className="flex items-center gap-2 text-xs text-warn" data-testid="lan-problem">
              <TriangleAlert className="h-3.5 w-3.5 shrink-0" /> {lan.problem}
            </div>
          ) : (
            <div className="text-xs text-muted" data-testid="lan-address">
              Its address: <span className="select-all font-mono text-fg">{lan.addresses[0]}</span>
            </div>
          )}
          <Pin hasPin={lan.hasPin} act={act} />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" data-testid="lan-keep-awake" checked={lan.keepAwake} onChange={(e) => void act(() => window.aria.setLanAccess({ keepAwake: e.target.checked }))} />
            Keep this PC awake while this is on. The screen can still go off; closing a laptop&apos;s lid still lets it sleep.
          </label>
        </>
      )}
      {lan && lan.devices.length > 0 && (
        <ul className="space-y-1.5">
          {lan.devices.map((device) => (
            <DeviceRow key={device.id} device={device} now={now} remote={remote} act={act} />
          ))}
        </ul>
      )}
      {lan?.enabled && !remote && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-testid="lan-add" className={primary} disabled={lan.addresses.length === 0} onClick={() => void act(() => window.aria.openPairing())}>
            Add a device…
          </button>
          <button type="button" data-testid="lan-check" className={small} disabled={checks.busy} title="Whether other devices can reach this PC" onClick={() => void checks.run(() => window.aria.checkLanAccess())}>
            {checks.busy ? "Checking…" : "Check"}
          </button>
          {lan.certificate && <SaveCertificate />}
        </div>
      )}
      {checks.items && lan?.enabled && <CheckList items={checks.items} busy={checks.busy} run={checks.run} testId="lan-checks" />}
      {remote && (
        <>
          <SpeakHereSetting />
          {isServer() && !inApp() && <EditorSetting />}
        </>
      )}
      {remote && !inApp() && (
        <>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">ARIA as an app on this device</summary>
            <div className="pt-2">
              <HomeScreen />
            </div>
          </details>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">ARIA&apos;s certificate on this device</summary>
            <div className="pt-2">
              <Certificate />
            </div>
          </details>
        </>
      )}
      {!lan && !error && <LoaderCircle className="h-4 w-4 animate-spin text-muted" />}
      {(error ?? checks.error) && (
        <div className="text-xs text-bad" data-testid="lan-error">
          {error ?? checks.error}
        </div>
      )}
      {lan?.pairing && !remote && <AddDevice fingerprint={lan.certificate?.fingerprint} pairing={lan.pairing} devices={lan.devices} act={act} close={() => void act(() => window.aria.closePairing())} />}
    </SettingsSection>
  );
}
