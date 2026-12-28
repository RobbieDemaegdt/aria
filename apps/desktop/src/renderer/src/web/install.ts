/** ARIA as an app on the home screen (D111). Chrome offers it once it trusts the certificate; other browsers only have a menu. */
import { useSyncExternalStore } from "react";

/** Chrome's own event; not in TypeScript's list. */
interface InstallOffer extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type InstallState = "app" | "offered" | "menu";

let offer: InstallOffer | undefined;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

const isApp = (): boolean => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

/** From the start of the page: the offer comes once, before anyone looks at the button. */
export function watchInstall(): void {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    offer = event as InstallOffer;
    tell();
  });
  window.addEventListener("appinstalled", () => {
    offer = undefined;
    tell();
  });
  // A certificate the browser doesn't trust: ARIA works without this, it just isn't kept on the device.
  navigator.serviceWorker?.register("/sw.js").catch(() => undefined);
}

export function useInstall(): { state: InstallState; install: () => Promise<void> } {
  const state = useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    (): InstallState => (isApp() ? "app" : offer ? "offered" : "menu"),
    (): InstallState => "menu",
  );
  const install = async () => {
    const mine = offer;
    if (!mine) return;
    // It can be used once.
    offer = undefined;
    await mine.prompt();
    await mine.userChoice;
    tell();
  };
  return { state, install };
}
