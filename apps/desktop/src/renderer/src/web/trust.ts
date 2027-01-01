/**
 * Whether this browser recognizes the PC (docs/lan-certificate-plan.md, D113): ARIA's certificate is installed on this device, so the
 * browser doesn't warn. A page can't ask that directly. But a browser runs a service worker only from a server it trusts, however
 * often you went on past its warning, so ARIA's own (sw.js) tells.
 */
import { useSyncExternalStore } from "react";
import { inApp } from "./in-app";

/** `unknown`: no answer, for example without a connection. It's never taken for a yes. */
export type Trust = "unknown" | "yes" | "no";

type Worker = { register(url: string): Promise<{ update(): Promise<unknown> }> };

export async function askBrowser(worker: Worker | undefined): Promise<Trust> {
  if (!worker) return "unknown";
  let registration: Awaited<ReturnType<Worker["register"]>>;
  try {
    registration = await worker.register("/sw.js");
  } catch (error) {
    return (error as Error).name === "SecurityError" ? "no" : "unknown";
  }
  try {
    // One that's here from before says nothing about the certificate of today: this asks the PC again.
    await registration.update();
    return "yes";
  } catch {
    return "unknown";
  }
}

/** ARIA's app knows this ARIA by its certificate, or it wouldn't show this page. So there it's a yes, and nothing is asked. */
let trust: Trust = inApp() ? "yes" : "unknown";
let asking = false;
const listeners = new Set<() => void>();

/** Asks again, until it's a yes: the certificate can be installed while this page is open. */
export async function checkTrust(): Promise<void> {
  if (trust === "yes" || asking) return;
  asking = true;
  const answer = await askBrowser(navigator.serviceWorker as Worker | undefined);
  asking = false;
  // Without an answer, what was known stays.
  if (answer === "unknown" || answer === trust) return;
  trust = answer;
  for (const listener of listeners) listener();
}

/** From the start of the page. It also keeps ARIA's page on the device, where that's possible (D111). */
export function watchTrust(): void {
  void checkTrust();
  const again = () => void (document.visibilityState === "visible" && checkTrust());
  document.addEventListener("visibilitychange", again);
  window.addEventListener("online", again);
}

export function onTrust(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** For the PC: nothing while it isn't known. */
export const trusts = (): boolean | undefined => (trust === "unknown" ? undefined : trust === "yes");

export const useTrust = (): Trust =>
  useSyncExternalStore(
    onTrust,
    () => trust,
    () => trust,
  );
