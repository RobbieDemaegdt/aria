/**
 * The page of an ARIA elsewhere, shown in the app on this computer (docs/linux-plan.md, "The app on another ARIA"): all the two ever say to
 * each other, and nothing else. The page comes from that ARIA, which can be another version than the app, or be broken into. So the app
 * checks each word of it, and nothing here lets a page read, change or start anything on this computer that you didn't say yes to.
 */
import { z } from "zod";

const id = z.string().min(1).max(200);

/** What the page may say. */
export const FromPageMessage = z.discriminatedUnion("say", [
  /** It knows the app. An older page doesn't, and works as in a browser. */
  z.strictObject({ say: z.literal("hello"), v: z.literal(1) }),
  z.strictObject({
    say: z.literal("toast"),
    id,
    title: z.string().min(1).max(300),
    body: z.string().max(1_000),
    silent: z.boolean(),
    replaces: id.optional(),
    taskId: id.optional(),
    cardId: id.optional(),
  }),
  /** How many tasks need you there: for the strip and the tray. */
  z.strictObject({ say: z.literal("needsYou"), count: z.number().int().min(0).max(9_999) }),
  /** Whether the quick prompt is open, so that Ctrl+Tab takes it along to the next ARIA. */
  z.strictObject({ say: z.literal("quick"), open: z.boolean() }),
  /** Open a task's folder on that computer, in VS Code here, over SSH. The app has the name you gave it for that. */
  z.strictObject({ say: z.literal("folder"), path: z.string().min(1).max(4_096).startsWith("/") }),
  /** Open an MCP server's sign-in page, and hand over the address it ends on. */
  z.strictObject({ say: z.literal("signIn"), server: id, page: z.string().min(1).max(8_192) }),
]);
export type FromPageMessage = z.infer<typeof FromPageMessage>;

/** What the app says. */
export type ToPageMessage =
  /** Whether you're looking at this ARIA: it's the one that's shown, the window is in front, and you're not idle or locked. */
  | { hear: "there"; there: boolean }
  /** What this ARIA is called here. `others`: there's more than one, so it's worth saying. */
  | { hear: "name"; name: string; others: boolean }
  /** A toast was clicked. */
  | { hear: "focus"; taskId?: string; cardId?: string }
  /** The hotkey, or the tray: the quick prompt opens, or goes to another ARIA. */
  | { hear: "quick"; open: boolean }
  /** The address a sign-in ended on. Without one the app couldn't wait for it, and you paste it. */
  | { hear: "signedIn"; server: string; address?: string };

/** What the app puts in the page. */
export interface InApp {
  v: 1;
  say(message: FromPageMessage): void;
  hear(listener: (message: ToPageMessage) => void): () => void;
}

// ── adding one: the link ────────────────────────────────────────────────────────────────────────────────────────────

/** SHA-256 of ARIA's authority, as it goes in a link: 43 characters. */
const FINGERPRINT = /^[\w-]{43}$/;

/** `AA:BB:…` as Node says it, and back. */
export const fingerprintForLink = (hex: string): string => {
  const bytes = hex.replaceAll(":", "").match(/../g)?.map((pair) => Number.parseInt(pair, 16)) ?? [];
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};
export const fingerprintFromLink = (text: string): string =>
  [...atob(text.replaceAll("-", "+").replaceAll("_", "/"))].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase()).join(":");

export interface AppLink {
  /** `https://192.168.1.5:47800` */
  address: string;
  code: string;
  /** Which ARIA it has to be. A link for a phone doesn't say. */
  fingerprint?: string;
}

/** The link for the app: the phone's, with the fingerprint of that ARIA's authority. A browser takes it too. */
export const appLink = (link: string, fingerprint: string): string => `${link}&ca=${fingerprintForLink(fingerprint)}`;

/** What was pasted, when it's such a link. */
export function readAppLink(text: string): AppLink | undefined {
  const raw = text.trim();
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  const params = new URLSearchParams(url.hash.slice(1));
  const code = params.get("add");
  const ca = params.get("ca");
  if (url.protocol !== "https:" || url.username || url.password || !code || !/^[\w-]{4,100}$/.test(code)) return undefined;
  if (ca !== null && !FINGERPRINT.test(ca)) return undefined;
  return { address: url.origin, code, ...(ca ? { fingerprint: fingerprintFromLink(ca) } : {}) };
}
