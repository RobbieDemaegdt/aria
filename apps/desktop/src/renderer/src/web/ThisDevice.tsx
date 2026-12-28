/** What's set per device: on a phone under More › This device, and on any in Customize › General › Devices. */
import { useState } from "react";
import { FullScreen } from "../components/PhoneParts";
import { useAria } from "../store";
import { speakAnnouncement } from "../voice";
import { useInstall } from "./install";
import { setSpeakHere, speakHere, type SpeakHere } from "./speech";

export function CertificateSteps() {
  const android = /Android/.test(navigator.userAgent);
  return (
    <div className="space-y-3 text-sm" data-testid="certificate-steps">
      <p>ARIA makes its own certificate, so your browser warns that it doesn&apos;t know it. Install it on this device once, at home, and the warning goes. It only counts for your PC&apos;s name and for addresses inside a home network, so nobody can imitate a website with it.</p>
      <ol className="list-decimal space-y-2 pl-5">
        <li>
          <a href="/aria-ca.crt" download="aria-ca.crt" className="text-accent underline" data-testid="certificate-download">
            Download the certificate
          </a>
        </li>
        {android ? (
          <>
            <li>Open your phone&apos;s Settings and search for “CA certificate”. (It&apos;s under Security, Encryption &amp; credentials, Install a certificate.)</li>
            <li>Choose Install anyway, and pick aria-ca.crt from your downloads. Android wants a screen lock for this.</li>
            <li>Close this page and open ARIA again.</li>
          </>
        ) : (
          <li>Open the file and trust it as a certificate authority for websites. Then open ARIA again.</li>
        )}
      </ol>
      {android && <p className="text-muted">Android then says that your network may be monitored. It says that about every certificate you add yourself.</p>}
    </div>
  );
}

/** What this device says aloud. Its browser only speaks while ARIA is on its screen. */
export function SpeakHereSetting() {
  const [value, setValue] = useState<SpeakHere>(speakHere);
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">Say announcements aloud on this device</span>
      <select
        data-testid="speak-here"
        value={value}
        onChange={(e) => {
          const next = e.target.value as SpeakHere;
          setSpeakHere(next);
          setValue(next);
          // Said right after your tap, which also makes the browser allow the next ones.
          if (next !== "off") void speakAnnouncement({ id: "this-device", text: "ARIA speaks here now.", priority: "test" }, useAria.getState().attention);
        }}
        className="block w-full rounded border border-line bg-canvas px-2 py-1.5 outline-none focus:border-accent"
      >
        <option value="off">Off</option>
        <option value="blocking">When something needs me</option>
        <option value="all">Also when a task is done</option>
      </select>
      <span className="block text-xs text-muted">Only while ARIA is on this screen. The PC has its own setting, in Customize › General › Voice.</span>
    </label>
  );
}

/** ARIA with an icon of its own, without the browser's bars. */
export function HomeScreen() {
  const { state, install } = useInstall();
  if (state === "app") return <p className="text-sm text-muted">This is ARIA from your home screen.</p>;
  return (
    <div className="space-y-2 text-sm" data-testid="home-screen" data-state={state}>
      <p>ARIA then opens from an icon, without the browser&apos;s bars, and also shows itself while your PC doesn&apos;t answer.</p>
      {state === "offered" ? (
        <button type="button" data-testid="home-screen-install" onClick={() => void install()} className="rounded-lg bg-accent px-4 py-2 font-medium text-white">
          Add ARIA to the home screen
        </button>
      ) : (
        <p data-testid="home-screen-menu">
          Install ARIA&apos;s certificate first (below), then use <span className="font-medium">Add to Home screen</span> or <span className="font-medium">Install app</span> in the browser&apos;s menu. Without the certificate you only get a shortcut.
        </p>
      )}
      {/Android/.test(navigator.userAgent) && <p className="text-muted">Chrome has Google make the app. Google sees its name, its icon and your PC&apos;s address on your network for that, and nothing of what&apos;s in ARIA.</p>}
    </div>
  );
}

export function ThisDevice({ onClose }: { onClose: () => void }) {
  return (
    <FullScreen testId="this-device" title="This device" onClose={onClose}>
      <div className="space-y-6">
        <SpeakHereSetting />
        <div className="space-y-2">
          <h2 className="font-medium">On the home screen</h2>
          <HomeScreen />
        </div>
        <div className="space-y-2">
          <h2 className="font-medium">ARIA&apos;s certificate</h2>
          <CertificateSteps />
        </div>
      </div>
    </FullScreen>
  );
}
