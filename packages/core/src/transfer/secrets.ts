/**
 * Your keys and tokens on their way to another ARIA (docs/settings-transfer-plan.md, "Keys and tokens"): what's in the sealed part of a
 * file, whether it fits the rest of it, and what it changes here.
 */
import type { SettingsGroup, SettingsKeyChanges, SettingsKeyRef } from "@aria/protocol";
import { z } from "zod";
import { DEFAULT_NTFY_SERVER_URL } from "../attention/phone.ts";
import { splitServerSecrets } from "../integrations/config.ts";
import { urlKey } from "../integrations/rules.ts";
import { redactText } from "../util/redact.ts";
import { DEFAULT_VOICE_CLOUD_ENDPOINT } from "../voice/voice.ts";
import { ENTER_AGAIN, serverOut, type Here } from "./collect.ts";
import { texts, type Groups } from "./format.ts";
import { alike, canonical } from "./merge-lists.ts";
import { placeIn, placeOut } from "./places.ts";

type Server = Groups["integrations"]["servers"][number];

const word = (max: number) => z.string().min(1).max(max);
const ServerKeysSchema = z.object({
  name: word(200),
  token: word(4_000).optional(),
  /** Its whole address, when that has a key in it. */
  url: word(2_000).optional(),
  /** The arguments that look like a key, by their place. */
  args: z.record(z.string().regex(/^\d{1,2}$/), z.string().max(1_000)).optional(),
  env: texts(120, 2_000).optional(),
  headers: texts(120, 2_000).optional(),
});
export type ServerKeys = z.output<typeof ServerKeysSchema>;

export const KeysSchema = z.object({
  voice: word(500).optional(),
  /** Not a key by name, but whoever knows it can read your alerts. */
  ntfyTopic: word(200).optional(),
  ntfyToken: word(500).optional(),
  pushover: z.object({ app: word(200), user: word(200) }).optional(),
  telegram: word(300).optional(),
  anthropic: word(500).optional(),
  openai: word(500).optional(),
  servers: z.array(ServerKeysSchema).max(2_000),
});
export type Keys = z.output<typeof KeysSchema>;

/** The keys a file can hold: one that's too long for it is left out, so that whoever imports it can read the others. */
export function soundKeys({ servers, ...own }: Keys): Keys {
  const { servers: _servers, ...shape } = KeysSchema.shape;
  const sound = Object.entries(own).filter(([of, value]) => shape[of as keyof typeof shape]?.safeParse(value).success);
  return { ...Object.fromEntries(sound), servers: servers.filter((keys) => ServerKeysSchema.safeParse(keys).success) };
}

/** The group a key goes along with: without the integrations, a server's key is no use. */
export const groupOfKey = ({ of }: SettingsKeyRef): SettingsGroup => (of === "server" ? "integrations" : of === "anthropic" || of === "openai" ? "models" : "general");

const OWN = ["voice", "ntfyTopic", "ntfyToken", "pushover", "telegram", "anthropic", "openai"] as const;
export const KEY_NAMES: Record<(typeof OWN)[number], string> = {
  voice: "the cloud voice API key",
  ntfyTopic: "the ntfy topic",
  ntfyToken: "the ntfy access token",
  pushover: "the Pushover keys",
  telegram: "the Telegram bot token",
  anthropic: "the Anthropic API key",
  openai: "the OpenAI API key",
};

interface OneKey {
  ref: SettingsKeyRef;
  value: string;
}

/** Each key by itself, under its name. */
export function eachKey(keys: Keys): Map<string, OneKey> {
  const out = new Map<string, OneKey>();
  const add = (ref: SettingsKeyRef, value: unknown) => {
    if (value !== undefined) out.set(canonical(ref), { ref, value: canonical(value) });
  };
  for (const of of OWN) add({ of }, keys[of]);
  for (const { name: server, token, url, args, env, headers } of keys.servers) {
    const one = (name: string, value: unknown) => add({ of: "server", server, name }, value);
    for (const [name, value] of Object.entries({ ...env, ...headers })) one(name, value);
    one("arguments", args);
    one("address", url);
    one("token", token);
  }
  return out;
}

/** Only the keys of these groups. */
export const keysOf = (keys: Keys, groups: readonly SettingsGroup[]): Keys => {
  const own = OWN.filter((of) => keys[of] !== undefined && groups.includes(groupOfKey({ of })));
  return { ...Object.fromEntries(own.map((of) => [of, keys[of]])), servers: groups.includes("integrations") ? keys.servers : [] };
};

/** A server of a file as it would start here, with its keys: what `splitServerSecrets` takes. */
export function serverWith(server: Server, keys: ServerKeys | undefined, home: string): Parameters<typeof splitServerSecrets>[0] {
  const here = (text: string) => (text === "~" || text.startsWith("~/") ? (placeIn(text, home) ?? text) : text);
  const { url, ...rest } = server;
  const address = keys?.url ?? url;
  return {
    ...rest,
    source: "aria",
    ...(server.command !== undefined ? { command: here(server.command) } : {}),
    ...(server.args ? { args: server.args.map((arg, i) => (arg === ENTER_AGAIN ? (keys?.args?.[String(i)] ?? arg) : here(arg))) } : {}),
    ...(server.cwd !== undefined ? { cwd: here(server.cwd) } : {}),
    ...(address !== undefined ? { url: address } : {}),
    env: { ...server.env, ...keys?.env },
    headers: { ...server.headers, ...keys?.headers },
    ...(keys?.token ? { bearerToken: keys.token } : {}),
  };
}

/**
 * Whether a server's sealed keys are only what the file says is missing from it. `Check these` shows the open part of the file, so the
 * sealed part can't bring something else along: another address, an argument or a variable that's no key. Taken apart again, the server
 * with its keys has to be the server in the file.
 */
export function fitsFile(server: Server, keys: ServerKeys, home: string): boolean {
  try {
    const { config, secrets } = splitServerSecrets(serverWith(server, keys, home));
    const again = serverOut(config, secrets, (folder) => placeOut(folder, home));
    const plain = (entry: object) => alikePart(entry as Server);
    const missing = Object.keys(keys.args ?? {}).every((i) => server.args?.[Number(i)] === ENTER_AGAIN);
    return missing && alike(plain(again.entry), plain(server)) && Object.keys(server.env ?? {}).every((name) => keys.env?.[name] === undefined) && Object.keys(server.headers ?? {}).every((name) => keys.headers?.[name] === undefined);
  } catch {
    return false;
  }
}
const alikePart = ({ transport, command, args, cwd, env, url, headers }: Server) => ({ transport, command, args, cwd, env, url, headers });

/** Whether a key for `before` may stay with `after`: the same program with the same arguments and variables, or the same address. */
function sameTarget(before: Server, after: Server, mine: ServerKeys | undefined, theirs: ServerKeys | undefined): boolean {
  if (before.transport !== after.transport) return false;
  if (before.transport === "stdio") return alike([before.command, before.args ?? [], before.cwd, before.env ?? {}], [after.command, after.args ?? [], after.cwd, after.env ?? {}]) && (!theirs?.args || alike(mine?.args, theirs.args));
  const address = (server: Server, keys: ServerKeys | undefined) => {
    const url = keys?.url ?? server.url;
    return url === undefined ? undefined : urlKey(url);
  };
  return address(before, mine) === address(after, theirs ?? (after.url === undefined ? mine : undefined));
}

/** What an import does to the keys here, when `next` is what this ARIA becomes. */
export function planKeys(here: Here, next: Partial<Groups>, theirs: Keys | undefined, copilots: ReadonlySet<string>, preview: boolean): SettingsKeyChanges {
  const mine = eachKey(here.keys);
  const servers = new Map((next.integrations?.servers ?? []).map((server) => [server.name, server]));
  const comes = ({ ref }: OneKey): boolean => {
    if (ref.of === "server") return servers.has(ref.server) && !copilots.has(ref.server);
    return groupOfKey(ref) === "models" ? preview && next.models !== undefined : next.general !== undefined;
  };
  const incoming = new Map([...eachKey(theirs ?? { servers: [] })].filter(([, key]) => comes(key)));
  const changes: SettingsKeyChanges = { added: [], replaced: [], dropped: [] };
  const names = new Map(here.missing.keys.map((ref) => [canonical(ref), ref]));
  for (const [id, { ref, value }] of incoming) {
    if (!names.has(id)) changes.added.push(ref);
    else if (mine.get(id)?.value !== value) changes.replaced.push(ref);
  }
  const moved = (field: "voiceCloudEndpoint" | "ntfyServerUrl", own: string) => next.general !== undefined && (here.groups.general.attention?.[field] || own) !== (next.general.attention?.[field] || own);
  const voice = moved("voiceCloudEndpoint", DEFAULT_VOICE_CLOUD_ENDPOINT);
  const ntfy = moved("ntfyServerUrl", DEFAULT_NTFY_SERVER_URL);
  const keysFor = (keys: Keys | undefined, name: string) => keys?.servers.find((s) => s.name === name);
  for (const [id, ref] of names) {
    if (incoming.has(id)) continue;
    if (ref.of === "server") {
      if (next.integrations === undefined || copilots.has(ref.server)) continue;
      const before = here.groups.integrations.servers.find((s) => s.name === ref.server);
      const after = servers.get(ref.server);
      if (!before || (after && sameTarget(before, after, keysFor(here.keys, ref.server), keysFor(theirs, ref.server)))) continue;
      changes.dropped.push(ref);
    } else if ((ref.of === "voice" && voice) || ((ref.of === "ntfyToken" || ref.of === "ntfyTopic") && ntfy)) changes.dropped.push(ref);
  }
  return changes;
}

/** Of a name a key goes by: its value isn't shown. `PATH` ends in no such word, though ARIA keeps it with the keys. */
const KEY_WORD = /(?:^|[_.-])(?:api_?key|key|token|secret|password|passwd|pwd|pat|credentials?|auth|authorization)$/i;

/**
 * What a server with its keys starts, for `Check these`: every variable and argument, with a key's value left out. One that only passes for a
 * key (`PATH`, or code with something like a token in it) is shown for what it is.
 */
export function startLine(server: Server, keys: ServerKeys | undefined): string {
  const shown = (name: string, value: string) => `${name}=${KEY_WORD.test(name) ? "<a key>" : redactText(value)}`;
  const args = (server.args ?? []).map((arg, i) => {
    const key = arg === ENTER_AGAIN ? keys?.args?.[String(i)] : undefined;
    return key === undefined ? arg : redactText(key) === key ? "<a key>" : redactText(key);
  });
  return [...Object.entries(server.env ?? {}).map(([name, value]) => `${name}=${value}`), ...Object.entries(keys?.env ?? {}).map(([name, value]) => shown(name, value)), server.command, ...args].join(" ");
}

/** The address a server's data goes to, without the key in it. */
export function shownAddress(server: Server, keys: ServerKeys | undefined): string {
  if (server.url !== undefined) return server.url;
  if (keys?.url === undefined) return "an address with a key in it";
  try {
    const { origin, pathname } = new URL(keys.url);
    return redactText(`${origin}${pathname}`);
  } catch {
    return redactText(keys.url);
  }
}

