/** The time zone ARIA lives in. A PC is where you are; a server is often set to UTC, so there you can say it (docs/linux-plan.md, "Time"). */

/** Whether the system knows it: `Europe/Brussels`. */
export function isTimeZone(name: string): boolean {
  if (!/^[A-Za-z][\w+/-]{0,63}$/.test(name)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

export const timeZoneNow = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The machine's own, as this program was started with: what was said, and what that is. */
const started = process.env.TZ;
const machine = timeZoneNow();

/** This whole program's from now on, and that of what it starts. Undefined: the machine's own again. */
export function liveIn(name: string | undefined): void {
  // Node looks at the time zone again when this changes. On Windows not when it goes, so it's the machine's own by name first.
  process.env.TZ = name ?? started ?? machine;
  if (name === undefined && started === undefined) delete process.env.TZ;
}
