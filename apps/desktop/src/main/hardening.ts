/**
 * What a page in ARIA's window may ask the system for. (What an installed ARIA takes from its environment is in packages/host,
 * dev-switches.ts.) Pure (no Electron), so its unit test holds it to that.
 */

/** The window only ever asks for the microphone (push-to-talk): that's all it, or a page in it, gets. */
export function allowsPermission(permission: string, mediaTypes?: readonly string[]): boolean {
  return permission === "media" && mediaTypes !== undefined && mediaTypes.length > 0 && mediaTypes.every((type) => type === "audio");
}
