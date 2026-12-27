/**
 * Customize › General › Devices (docs/lan-access-plan.md, D101): using ARIA from a phone or another PC on the network. The switch,
 * the PIN for sensitive changes, adding a device with its code, and the devices with what each may do. On another device only the
 * list is there: the rest is decided at the PC.
 */
import type { LanCheckItem, LanDevice, LanPairing, LanState } from "@aria/protocol";
import { Check, LoaderCircle, Smartphone, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { encode } from "uqr";
import { errorText, useAria } from "../store";
import { CertificateSteps, HomeScreen, SpeakHereSetting } from "../web/ThisDevice";
import { SettingsSection } from "./Settings";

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

/** Add a device: the code, then the question whether to let it in. */
function AddDevice({ pairing, close, act }: { pairing: LanPairing; close: () => void; act: (what: () => Promise<LanState>) => Promise<void> }) {
  const element = useRef<HTMLDialogElement>(null);
  const [byAddress, setByAddress] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (element.current && !element.current.open) element.current.showModal();
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const link = byAddress && pairing.addressLink ? pairing.addressLink : pairing.link;
  const address = link.replace(/\/#.*$/, "");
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
          Add a device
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
          <p className="text-muted">
            To stop the browser&apos;s warning, install ARIA&apos;s certificate on it: on the device, More › This device says how. The same page puts ARIA on its home screen.
          </p>
          <button type="button" className={primary} onClick={close}>
            Done
          </button>
        </div>
      ) : pairing.request ? (
        <div className="space-y-4" data-testid="add-device-request">
          <p>
            Let <span className="font-semibold">{pairing.request.name}</span> use ARIA? It can do everything you can here; sensitive changes ask for your PIN. Allow it only if it shows this number:
          </p>
          <div className="rounded-lg border border-line bg-canvas py-4 text-center font-mono text-3xl tracking-[0.3em]" data-testid="add-device-digits">
            {pairing.request.digits}
          </div>
          <div className="flex gap-2">
            <button type="button" data-testid="add-device-allow" className={primary} onClick={() => void act(() => window.aria.decidePairing({ requestId: pairing.request!.id, allow: true }))}>
              Allow
            </button>
            <button type="button" data-testid="add-device-allow-look" className={small} title="It can read everything, and change nothing" onClick={() => void act(() => window.aria.decidePairing({ requestId: pairing.request!.id, allow: true, access: "look" }))}>
              Allow, look only
            </button>
            <button type="button" data-testid="add-device-refuse" className={`${small} ml-auto`} onClick={() => void act(() => window.aria.decidePairing({ requestId: pairing.request!.id, allow: false }))}>
              Don&apos;t allow
            </button>
          </div>
        </div>
      ) : over ? (
        <div className="space-y-3" data-testid="add-device-over">
          <p className="text-warn">{over === "tries" ? "Too many wrong codes came in, so this one doesn't work anymore." : "This code's five minutes are over."}</p>
          <button type="button" className={primary} onClick={() => void act(() => window.aria.openPairing())}>
            Make a new code
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-4">
            <QrCode text={link} />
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
          {pairing.addressLink && (
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" data-testid="add-device-by-address" checked={byAddress} onChange={(e) => setByAddress(e.target.checked)} />
              The phone can&apos;t find the PC: use its address instead of its name. (You add the phone again when the address changes.)
            </label>
          )}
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
        <span className="text-muted">{seenText(device, now)}</span>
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
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<LanCheckItem[] | null>(null);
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
  const runChecks = async (what: () => Promise<LanCheckItem[]>) => {
    setBusy(true);
    setError(null);
    try {
      setChecks(await what());
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };

  return (
    <SettingsSection id="devices" testId="devices-section" className="space-y-3">
      <div className="font-medium">Devices</div>
      {remote ? (
        <p className="text-xs text-muted">The devices that can use ARIA. Adding one, and what each may do, is decided at the PC.</p>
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
          <button type="button" data-testid="lan-check" className={small} disabled={busy} title="Whether other devices can reach this PC" onClick={() => void runChecks(() => window.aria.checkLanAccess())}>
            {busy ? "Checking…" : "Check"}
          </button>
        </div>
      )}
      {checks && lan?.enabled && (
        <ul className="space-y-1 text-xs" data-testid="lan-checks">
          {checks.map((item) => (
            <li key={item.id} className={`flex items-start gap-2 ${item.ok ? "text-muted" : "text-warn"}`} data-check={item.id} data-ok={item.ok}>
              {item.ok ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" /> : <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <span>
                {item.text}
                {item.fix === "firewall" && (
                  <button type="button" data-testid="lan-allow-firewall" className={`${small} ml-2`} disabled={busy} title="Windows asks for an administrator" onClick={() => void runChecks(() => window.aria.allowLanFirewall())}>
                    Allow in Windows Firewall
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {remote && (
        <>
          <SpeakHereSetting />
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">ARIA as an app on this device</summary>
            <div className="pt-2">
              <HomeScreen />
            </div>
          </details>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Install ARIA&apos;s certificate on this device</summary>
            <div className="pt-2">
              <CertificateSteps />
            </div>
          </details>
        </>
      )}
      {!lan && !error && <LoaderCircle className="h-4 w-4 animate-spin text-muted" />}
      {error && (
        <div className="text-xs text-bad" data-testid="lan-error">
          {error}
        </div>
      )}
      {lan?.pairing && !remote && <AddDevice pairing={lan.pairing} act={act} close={() => void act(() => window.aria.closePairing())} />}
    </SettingsSection>
  );
}
