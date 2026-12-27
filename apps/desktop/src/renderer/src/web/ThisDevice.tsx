/** More › This device, on a phone: installing ARIA's certificate, so the browser stops warning. */
import { FullScreen } from "../components/PhoneParts";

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

export function ThisDevice({ onClose }: { onClose: () => void }) {
  return (
    <FullScreen testId="this-device" title="This device" onClose={onClose}>
      <CertificateSteps />
    </FullScreen>
  );
}
