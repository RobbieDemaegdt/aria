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

/** The machine's own, as this program was started with. */
const started = process.env.TZ;

/** This whole program's from now on, and that of what it starts. Undefined: the machine's own again. */
export function liveIn(name: string | undefined): void {
  const next = name ?? started;
  // Node looks at the time zone again when this changes.
  if (next === undefined) delete process.env.TZ;
  else process.env.TZ = next;
}
