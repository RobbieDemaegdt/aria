/**
 * Words for a page on another device (D110): what a button does on the PC's own screen says so there. And for a page of a server
 * (docs/linux-plan.md, Phase G), where there's no PC, no window and no screen.
 */
import { forHost } from "@aria/protocol";

export const isRemote = (): boolean => typeof window !== "undefined" && window.ariaRemote === true;

/** The server's own command (`aria`), when ARIA runs as a service. Its server puts it in the page, so it's known before you're let in. */
const command = (): string | undefined => (typeof document === "undefined" ? undefined : document.documentElement?.dataset?.server);

export const isServer = (): boolean => command() !== undefined;

/** What to run on the server: `sudo aria sign-in`. */
export const onServer = (what: string): string => `sudo ${command() ?? "aria"} ${what}`;

/** A sentence of ARIA's about the PC it runs on; about the server, where it's one. `pc-words.test.ts` finds those that don't come by here. */
export const say = (text: string): string => forHost(command(), text);

/** " on the PC", on another device only. */
export const onThePc = (): string => (isRemote() ? say(" on the PC") : "");
