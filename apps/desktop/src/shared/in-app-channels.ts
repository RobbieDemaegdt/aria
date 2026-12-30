/** Between the app and the page of an ARIA elsewhere (preload/elsewhere.ts, main/elsewhere). */
export const IN_APP_CHANNELS = { say: "aria-in-app:say", hear: "aria-in-app:hear" } as const;

/** What the page has in the place of its key. It opens nothing. */
export const KEPT_BY_THE_APP = "this-key-is-kept-by-the-app";
