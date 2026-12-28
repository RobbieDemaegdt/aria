/**
 * ARIA's certificate on this device (docs/lan-certificate-plan.md, D113): whether the browser recognizes the PC, the certificate as a
 * file, and the steps to install it, which differ per device. Right after a device was added they have a page of their own.
 */
import { Check, Download, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { FullScreen } from "../components/PhoneParts";
import { usePhone } from "../phone";
import { isFirefox, useDeviceKind, type DeviceKind } from "./deviceKind";
import { useTrust } from "./trust";

const FILE = "aria-ca.crt";
const button = "flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 font-medium text-white disabled:opacity-40";

/**
 * The certificate, saved by the page itself: it gets the file over its own connection before you tap. As a link to the PC, the
 * browser's download manager may connect again by itself to go on, and that refuses the very certificate it's getting: the
 * download stays paused, whatever warning you went past.
 */
export function DownloadCertificate({ kind }: { kind: DeviceKind }) {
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
      <a href={link ? `/${FILE}` : file!} {...(link ? {} : { download: FILE })} className={button} data-testid="certificate-download">
        <Download className="h-4 w-4" /> Download the certificate
      </a>
    );
  }
  return (
    <button type="button" className={button} data-testid={failed ? "certificate-retry" : "certificate-loading"} disabled={!failed} onClick={() => void get()}>
      {failed ? (
        "Your PC didn't answer. Try again"
      ) : (
        <>
          <LoaderCircle className="h-4 w-4 animate-spin" /> Getting the certificate…
        </>
      )}
    </button>
  );
}

const Name = ({ children }: { children: ReactNode }) => <span className="font-medium text-fg">{children}</span>;

const pick = (
  <>
    Choose <Name>Install anyway</Name>, confirm with your screen lock, and pick {FILE} from your downloads. It has to be <Name>CA certificate</Name>: the ones for VPN, apps and Wi-Fi do nothing here.
  </>
);
const reopen = <>Close the browser completely, also from the list of recent apps, and open ARIA again.</>;

/** What comes after the download, per device. */
const STEPS: Record<DeviceKind, ReactNode[]> = {
  android: [
    <>
      Open the phone&apos;s Settings and search for <Name>CA certificate</Name>. Not there? Security &amp; privacy › More security settings › Encryption &amp; credentials › Install a certificate.
    </>,
    pick,
    reopen,
  ],
  samsung: [
    <>
      Open the phone&apos;s Settings and search for <Name>CA certificate</Name>. Not there? Security and privacy › More security settings › Install from device storage.
    </>,
    pick,
    reopen,
  ],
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

export function CertificateSteps({ kind, firefox = false }: { kind: DeviceKind; firefox?: boolean }) {
  const phone = kind === "android" || kind === "samsung";
  return (
    <div className="space-y-3 text-sm" data-testid="certificate-steps" data-kind={kind}>
      {firefox && phone && (
        <p className="text-warn" data-testid="certificate-firefox">
          Firefox may go on warning, since it doesn&apos;t use the certificates you install on the phone. Chrome does.
        </p>
      )}
      <DownloadCertificate kind={kind} />
      <ol className="list-decimal space-y-2 pl-5 text-muted">
        {phone && <li>If the browser asks whether to keep the file, keep it.</li>}
        {STEPS[kind].map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
      <p className="text-xs text-muted">
        Doesn&apos;t it download? On the PC, Customize › General › Devices › Save the certificate… puts the same file there. Send it here by cable, Quick Share or mail.
      </p>
      {phone && <p className="text-xs text-muted">Android then says that your network may be monitored. It says that about every certificate you add yourself.</p>}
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
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> This browser recognizes your PC: ARIA&apos;s certificate is installed.
      </p>
    );
  }
  return (
    <div className="space-y-3 text-sm">
      <p>
        ARIA makes its own certificate, so your browser warns that it doesn&apos;t know it. Install it on this device once, at home, and the warning goes. It only counts for your PC&apos;s name and for addresses inside a home network, so nobody can imitate a website with it.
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
        <h2 className="text-lg font-semibold">Let this {what} recognize your PC</h2>
        <p className="text-sm">
          ARIA works now. But your browser can&apos;t tell yet that it&apos;s really your PC on the other side, so it calls the connection not secure. Installing ARIA&apos;s certificate, once, ends that.
        </p>
        <CertificateSteps kind={kind} firefox={isFirefox(navigator.userAgent)} />
        <p className="text-xs text-muted">You find this again under {phone ? "More › This device" : "Customize › General › Devices"}.</p>
      </div>
    </FullScreen>
  );
}
