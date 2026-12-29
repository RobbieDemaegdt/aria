import type { AriaApi } from "@aria/protocol";

declare global {
  interface Window {
    aria: AriaApi;
    /** This page is on another device, not in ARIA's own window (web/main.tsx). */
    ariaRemote?: boolean;
  }
}

export {};
