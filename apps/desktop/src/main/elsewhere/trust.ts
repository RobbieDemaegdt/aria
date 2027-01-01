/**
 * Which machine an ARIA elsewhere is: the one whose authority signed its certificate (core's lan/certificates.ts). The app keeps that
 * authority from the day you added it, and takes nothing else: not what the system trusts, and no other ARIA's. No Electron import.
 */
import { X509Certificate } from "node:crypto";
import { isIP } from "node:net";

export const parseCertificate = (certificate: string | Buffer): X509Certificate | undefined => {
  try {
    return new X509Certificate(certificate);
  } catch {
    return undefined;
  }
};

const isNow = (cert: X509Certificate, now: number) => Date.parse(cert.validFrom) <= now && now <= Date.parse(cert.validTo);

/** Whether a server that shows this certificate is that ARIA, at this address, today. */
export function isThatAria(shown: X509Certificate | undefined, authority: X509Certificate, host: string, now: number): boolean {
  if (!shown || shown.ca || !authority.ca) return false;
  if (!isNow(shown, now) || !isNow(authority, now)) return false;
  if (!shown.checkIssued(authority) || !shown.verify(authority.publicKey)) return false;
  return (isIP(host) ? shown.checkIP(host) : shown.checkHost(host, { subject: "never" })) !== undefined;
}
