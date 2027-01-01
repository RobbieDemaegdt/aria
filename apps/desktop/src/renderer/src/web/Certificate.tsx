/**
 * ARIA's certificate on this device (docs/lan-certificate-plan.md, D113): whether the browser recognizes the PC, the certificate as a
 * file, and the steps to install it, which differ per device. On Android they come one at a time, since they leave ARIA for the
 * phone's Settings and come back. Right after a device was added they have a page of their own.
 */
import { Check, Download, Info, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { FullScreen } from "../components/PhoneParts";
import { usePhone } from "../phone";
import { isFirefox, useDeviceKind, type DeviceKind } from "./deviceKind";
import { useTrust } from "./trust";
import { isServer, onServer, say } from "../pc";

const FILE = "aria-ca.crt";
const button = "flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 font-medium text-white disabled:opacity-40";

/**
 * The certificate, saved by the page itself: it gets the file over its own connection before you tap. As a link to the PC, the
 * browser's download manager may connect again by itself to go on, and that refuses the very certificate it's getting: the
 * download stays paused, whatever warning you went past.
 */
export function DownloadCertificate({ kind, onSaved }: { kind: DeviceKind; onSaved?: () => void }) {
  const [file, setFile] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Safari offers to install a certificate only when it opens one from a server.
  const link = kind === "ios";
  const get = useCallback(async () => {
    setFailed(false);
    try {
      const response = await fetch(`/${FILE}`, { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      // Never let go of again: a browser that's still saving would lose it, and it's less than a kilobyte.
      setFile(URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: "application/x-x509-ca-cert" })));
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (!link) void get();
  }, [link, get]);
  if (link || file) {
    return (
      // The link stays for a moment after the tap: the browser is still taking the file from it.
      <a href={link ? `/${FILE}` : file!} {...(link ? {} : { download: FILE })} onClick={() => onSaved && setTimeout(onSaved, 300)} className={button} data-testid="certificate-download">
        <Download className="h-4 w-4" /> Download the certificate
      </a>
    );
  }
  return (
    <button type="button" className={button} data-testid={failed ? "certificate-retry" : "certificate-loading"} disabled={!failed} onClick={() => void get()}>
      {failed ? (
        say("Your PC didn't answer. Try again")
      ) : (
        <>
          <LoaderCircle className="h-4 w-4 animate-spin" /> Getting the certificate…
        </>
      )}
    </button>
  );
}

const Name = ({ children }: { children: ReactNode }) => <span className="font-medium text-fg">{children}</span>;

/** What comes after the download, per device. A phone with Android has its guide. */
const STEPS: Record<Exclude<DeviceKind, "android" | "samsung">, ReactNode[]> = {
  ios: [
    <>
      Allow the download, then open Settings: <Name>Profile Downloaded</Name> is at the top. Install it.
    </>,
    <>
      Then General › About › <Name>Certificate Trust Settings</Name>, and turn it on for ARIA. Without this the warning stays.
    </>,
    <>Close the browser completely and open ARIA again.</>,
  ],
  windows: [
    <>
      Open {FILE} and choose <Name>Install Certificate</Name>, for the current user.
    </>,
    <>
      Choose <Name>Place all certificates in the following store</Name>, then Trusted Root Certification Authorities. Say yes to the question about it.
    </>,
    <>Close every window of the browser and open ARIA again.</>,
  ],
  mac: [
    <>Open {FILE}: it goes to Keychain Access.</>,
    <>
      Open it there, and under Trust choose <Name>Always Trust</Name>.
    </>,
    <>Quit the browser and open ARIA again.</>,
  ],
  other: [<>Add {FILE} to your browser or system as an authority it trusts for websites.</>, <>Close the browser completely and open ARIA again.</>],
};

const FromThePc = () => (
  <p className="text-xs text-muted">
    {isServer()
      ? `Doesn't it download? ${onServer("certificate aria-ca.crt")} puts the same file on the server. Send it here by cable, Quick Share or mail.`
      : "Doesn't it download? On the PC, Customize › General › Devices › Save the certificate… puts the same file there. Send it here by cable, Quick Share or mail."}
  </p>
);

// ── Android ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where Settings has it, when its search doesn't find it. */
const PATHS = {
  android: "Security & privacy › More security settings › Encryption & credentials › Install a certificate › CA certificate",
  samsung: "Security and privacy › More security settings › Install from device storage › CA certificate",
};

/** What the phone says or does, and what to do then. */
const HELP: Array<[says: string, todo: string]> = [
  ["“Can't install CA certificates”", "Close it. Go through Settings, not through the file: Android refuses every other way."],
  ["It asks for a password, or for a name for the certificate", "That's another kind of certificate. Go back and choose CA certificate."],
  ["The file is grey, or isn't in the list", "Choose Downloads in the menu of that list. Still grey? Move the file to another folder with the phone's Files app."],
  ["It wants a screen lock first", "Android only does this on a phone with a PIN, a pattern or a password."],
  ["There's no CA certificate in Settings", "Search in the language of the phone. On a work phone, the company may have switched it off."],
  ["It's installed, and the browser still warns", say("Close the browser completely. Then look in Settings under Trusted credentials › User: ARIA on your PC's name has to be there.")],
];

const STEP_KEY = "aria.certificate.step";
const LAST = 3;
/** The browser may load the page again while you're in Settings, so the step is kept until the browser recognizes the PC. */
export function keptStep(kept: string | null | undefined): number {
  const step = Number(kept ?? 0);
  return Number.isInteger(step) && step >= 0 && step <= LAST ? step : 0;
}
export const forgetStep = () => localStorage.removeItem(STEP_KEY);

/** Since Android 11 only the phone's Settings may install an authority, and no page can open that place: so it's a guide. */
export function AndroidGuide({ kind, start }: { kind: "android" | "samsung"; start?: number }) {
  const [step, setStep] = useState(() => start ?? keptStep(globalThis.localStorage?.getItem(STEP_KEY)));
  const [help, setHelp] = useState(false);
  const go = (next: number) => {
    localStorage.setItem(STEP_KEY, String(next));
    setStep(next);
  };
  const steps: Array<{ title: string; what: ReactNode }> = [
    {
      title: "Get the file",
      what: (
        <>
          <DownloadCertificate kind={kind} onSaved={() => go(1)} />
          <p>
            <Name>Only download it, don&apos;t open it.</Name> Android installs it from its own Settings, which is the next step. If the browser asks whether to keep the file, keep it.
          </p>
          <FromThePc />
        </>
      ),
    },
    {
      title: "Find CA certificate in Settings",
      what: (
        <>
          <p className="flex items-start gap-2 rounded-lg border border-line bg-panel px-3 py-2" data-testid="certificate-normal">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <span>
              Does the phone say <Name>“Can&apos;t install CA certificates”</Name>? That&apos;s normal, and the file is saved. Close the message.
            </span>
          </p>
          <p>
            Open the phone&apos;s Settings and search for <Name>CA certificate</Name>.
          </p>
          <p>Not there? {PATHS[kind]}.</p>
          <p className="text-xs">ARIA is still at this step when you come back.</p>
        </>
      ),
    },
    {
      title: "Pick the file",
      what: (
        <>
          <p>
            Choose <Name>Install anyway</Name>, confirm with your screen lock, and pick <Name>{FILE}</Name> from your downloads.
          </p>
          <p>
            It has to be <Name>CA certificate</Name>: the ones for VPN, apps and Wi-Fi do nothing here.
          </p>
          <p className="text-xs">Android then says that your network may be monitored. It says that about every certificate you add yourself.</p>
        </>
      ),
    },
    {
      title: "Close the browser",
      what: (
        <>
          <p>Close the browser completely, also from the list of recent apps, and open ARIA again.</p>
          <p>{say("The warning is gone then, and ARIA says that this browser recognizes your PC.")}</p>
        </>
      ),
    },
  ];
  const { title, what } = steps[step]!;
  const move = "flex-1 rounded-lg border border-line px-4 py-2.5 font-medium";
  return (
    <div className="space-y-4" data-testid="certificate-guide" data-step={step}>
      <div className="space-y-3 text-muted">
        <h3 className="text-base font-semibold text-fg">
          <span className="block text-xs font-normal text-muted">
            Step {step + 1} of {steps.length}
          </span>
          {title}
        </h3>
        {what}
      </div>
      <div className="flex gap-2">
        {step > 0 && (
          <button type="button" data-testid="certificate-back" className={move} onClick={() => go(step - 1)}>
            Back
          </button>
        )}
        {step < LAST ? (
          <button type="button" data-testid="certificate-next" className={move} onClick={() => go(step + 1)}>
            {step === 0 ? "I have the file" : "Next"}
          </button>
        ) : (
          <button type="button" data-testid="certificate-still-warns" className={move} onClick={() => setHelp(true)}>
            It still warns
          </button>
        )}
      </div>
      {help ? (
        <div className="space-y-3 rounded-lg border border-line px-3 py-2" data-testid="certificate-help">
          <h3 className="font-medium">What the phone does, and what to do</h3>
          <dl className="space-y-3">
            {HELP.map(([says, todo]) => (
              <div key={says}>
                <dt className="font-medium">{says}</dt>
                <dd className="text-muted">{todo}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <button type="button" data-testid="certificate-help-open" className="w-full px-4 py-2.5 text-accent" onClick={() => setHelp(true)}>
          Something else happens?
        </button>
      )}
    </div>
  );
}

export function CertificateSteps({ kind, firefox = false }: { kind: DeviceKind; firefox?: boolean }) {
  const android = kind === "android" || kind === "samsung";
  return (
    <div className="space-y-3 text-sm" data-testid="certificate-steps" data-kind={kind}>
      {firefox && android && (
        <p className="text-warn" data-testid="certificate-firefox">
          Firefox may go on warning, since it doesn&apos;t use the certificates you install on the phone. Chrome does.
        </p>
      )}
      {android ? (
        <AndroidGuide kind={kind} />
      ) : (
        <>
          <DownloadCertificate kind={kind} />
          <ol className="list-decimal space-y-2 pl-5 text-muted">
            {STEPS[kind].map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
          <FromThePc />
        </>
      )}
    </div>
  );
}

/** For This device: that it's done, or how to do it. */
export function Certificate() {
  const trust = useTrust();
  const kind = useDeviceKind();
  if (trust === "yes") {
    return (
      <p className="flex items-start gap-2 text-sm" data-testid="certificate-trusted">
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> {say("This browser recognizes your PC: ARIA's certificate is installed.")}
      </p>
    );
  }
  return (
    <div className="space-y-3 text-sm">
      <p>
        {say(
          "ARIA makes its own certificate, so your browser warns that it doesn't know it. Install it on this device once, at home, and the warning goes. It only counts for your PC's name and for addresses inside a home network, so nobody can imitate a website with it.",
        )}
      </p>
      <CertificateSteps kind={kind} firefox={isFirefox(navigator.userAgent)} />
    </div>
  );
}

/** Right after this device was added, while its browser doesn't recognize the PC. Once it does, this goes by itself. */
export function Recognize({ onLater }: { onLater: () => void }) {
  const kind = useDeviceKind();
  const phone = usePhone();
  const what = kind === "android" || kind === "samsung" ? "phone" : "device";
  return (
    <FullScreen
      testId="recognize"
      title="One more step"
      onClose={onLater}
      footer={
        <div className="mx-auto max-w-md pt-2">
          <button type="button" data-testid="recognize-later" onClick={onLater} className="w-full rounded-lg border border-line px-4 py-2.5 font-medium">
            Later
          </button>
        </div>
      }
    >
      <div className="mx-auto max-w-md space-y-4">
        <h2 className="text-lg font-semibold">{say(`Let this ${what} recognize your PC`)}</h2>
        <p className="text-sm">
          {say("ARIA works now. But your browser can't tell yet that it's really your PC on the other side, so it calls the connection not secure. Installing ARIA's certificate, once, ends that.")}
        </p>
        <CertificateSteps kind={kind} firefox={isFirefox(navigator.userAgent)} />
        <p className="text-xs text-muted">You find this again under {phone ? "More › This device" : "Customize › General › Devices"}.</p>
      </div>
    </FullScreen>
  );
}
