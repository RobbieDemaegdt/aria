import type { AppShell, AriaApi, InApp } from "@aria/protocol";

declare global {
  interface Window {
    aria: AriaApi;
    /** This page is on another device, not in ARIA's own window (web/main.tsx). */
    ariaRemote?: boolean;
    /** ARIA's app on another computer shows this page (web/in-app.ts). */
    ariaInApp?: InApp;
    /** The app itself, around the ARIAs it shows: in its own window only (shell/). */
    ariaApp?: AppShell;
  }
}

export {};
