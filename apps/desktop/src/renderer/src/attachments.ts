import type { AttachmentItem, ResolvedAttachment } from "@aria/protocol";

let fallbackCounter = 0;

/** A path as an attachment, from its name alone (the engine hasn't looked at it). */
export function fallbackResolvePath(filePath: string): ResolvedAttachment {
  const clean = filePath.replace(/[\\/]+$/, "");
  const parts = clean.split(/[\\/]/);
  const name = parts[parts.length - 1] || filePath;
  const lower = name.toLowerCase();
  const isImage = /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(lower);
  return {
    id: `att-local-${++fallbackCounter}`,
    kind: isImage ? "image" : "file",
    name,
    path: filePath,
  };
}

/** The same file, however a Windows path is written. */
export function pathKey(filePath: string): string {
  return /^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith("\\\\") ? filePath.toLowerCase() : filePath;
}

export function seedAttachmentsFromPaths(paths: readonly string[]): ResolvedAttachment[] {
  const seen = new Set<string>();
  const seeded: ResolvedAttachment[] = [];
  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = pathKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    seeded.push(fallbackResolvePath(trimmed));
  }
  return seeded;
}

/** Strips renderer-only `previewDataUrl` before sending attachments across IPC. */
export function toWireAttachments(items: readonly ResolvedAttachment[]): AttachmentItem[] {
  return items.map(({ previewDataUrl: _preview, ...wire }) => wire);
}
