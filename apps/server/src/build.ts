/** What the build says about this program (scripts/build.mjs puts it in). From its source it's a development run. */
declare const ARIA_BUILD: { version: string } | undefined;

const build = typeof ARIA_BUILD === "undefined" ? undefined : ARIA_BUILD;

/** Installed, so development switches do nothing. */
export const PACKAGED = build !== undefined;
export const VERSION = build?.version ?? process.env.ARIA_APP_VERSION?.trim() ?? "0.0.0-dev";
