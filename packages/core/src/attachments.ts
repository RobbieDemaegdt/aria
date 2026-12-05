import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AttachmentItem, AttachmentKind, ResolvedAttachment, TranscriptAttachment } from "@aria/protocol";
import { reachesSecrets, tooBroad } from "./policy/sandbox.ts";

export const MAX_PASTED_BYTES = 25 * 1024 * 1024;
export const MAX_CLOUD_BLOB_BYTES = 15 * 1024 * 1024;
export const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
export const EMPTY_ATTACHMENT_PROMPT = "See the attached file(s).";

export type RuntimeAttachment =
  | { type: "file"; path: string; displayName?: string }
  | { type: "directory"; path: string; displayName?: string }
  | { type: "blob"; data: string; mimeType: string; displayName?: string };

const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
};

const FILE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ...IMAGE_MIME_BY_EXT,
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".csv": "text/csv",
  ".xml": "application/xml",
  ".yml": "text/yaml",
  ".yaml": "text/yaml",
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".ts": "text/plain",
  ".tsx": "text/plain",
  ".jsx": "text/javascript",
  ".py": "text/x-python",
  ".cs": "text/plain",
  ".log": "text/plain",
  ".zip": "application/zip",
};

const EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
  "image/svg+xml": ".svg",
  "image/avif": ".avif",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
  "image/tiff": ".tiff",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "application/json": ".json",
  "text/csv": ".csv",
  "application/xml": ".xml",
  "text/xml": ".xml",
  "text/html": ".html",
  "application/zip": ".zip",
};

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function isImageMime(mimeType: string | undefined): boolean {
  if (!mimeType) return false;
  const clean = mimeType.split(";")[0]!.trim().toLowerCase();
  return clean.startsWith("image/");
}

export function inferMimeType(filePath: string, fallback?: string): string {
  const cleanFallback = fallback?.split(";")[0]?.trim().toLowerCase();
  if (cleanFallback && cleanFallback !== "application/octet-stream") return cleanFallback;
  const ext = path.extname(filePath).toLowerCase();
  return FILE_MIME_BY_EXT[ext] ?? cleanFallback ?? "application/octet-stream";
}

export function inferAttachmentKind(filePath: string, mimeType?: string, isDirectory = false): AttachmentKind {
  if (isDirectory) return "directory";
  const ext = path.extname(filePath).toLowerCase();
  if (ext in IMAGE_MIME_BY_EXT || isImageMime(mimeType)) return "image";
  return "file";
}

function formatStamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export function sanitizeAttachmentFileName(rawName: string | undefined, mimeType: string, now: Date = new Date()): string {
  const cleanMime = mimeType.split(";")[0]!.trim().toLowerCase();
  const defaultExt = EXT_BY_MIME[cleanMime] ?? (cleanMime.startsWith("image/") ? ".png" : ".bin");
  const baseInput = rawName ? path.basename(rawName.replace(/\\/g, "/")).trim() : "";
  // Generic browser clipboard names like "image.png" or "blob" get a readable timestamped name.
  const isGeneric = !baseInput || /^image(\.[a-z0-9]+)?$/i.test(baseInput) || baseInput.toLowerCase() === "blob";
  if (isGeneric) {
    const prefix = cleanMime.startsWith("image/") ? "screenshot" : "pasted";
    return `${prefix}-${formatStamp(now)}${defaultExt}`;
  }
  let cleaned = baseInput
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "-")
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "")
    .trim();
  if (!cleaned || WINDOWS_RESERVED.test(cleaned)) {
    cleaned = `file-${formatStamp(now)}${defaultExt}`;
  }
  if (!path.extname(cleaned) && defaultExt) {
    cleaned = `${cleaned}${defaultExt}`;
  }
  if (cleaned.length > 140) {
    const ext = path.extname(cleaned).slice(0, 20);
    const stem = cleaned.slice(0, 140 - ext.length);
    cleaned = `${stem}${ext}`;
  }
  return cleaned;
}

export function readAttachmentPreviewDataUrl(targetPath: string, mimeHint?: string): string | null {
  try {
    const stat = statSync(targetPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_PREVIEW_BYTES) return null;
    const kind = inferAttachmentKind(targetPath, mimeHint, false);
    if (kind !== "image") return null;
    const mimeType = inferMimeType(targetPath, mimeHint);
    if (!isImageMime(mimeType)) return null;
    const data = readFileSync(targetPath);
    return `data:${mimeType};base64,${data.toString("base64")}`;
  } catch {
    return null;
  }
}

export function savePastedAttachmentFile(
  attachmentsRoot: string,
  input: { dataBase64: string; mimeType: string; fileName?: string },
  now: Date = new Date(),
): ResolvedAttachment {
  const cleanBase64 = input.dataBase64.replace(/^data:[^,]+,/, "").trim();
  const buffer = Buffer.from(cleanBase64, "base64");
  if (buffer.byteLength === 0) {
    throw new Error("The pasted attachment was empty.");
  }
  if (buffer.byteLength > MAX_PASTED_BYTES) {
    throw new Error("Pasted attachments are limited to 25 MB.");
  }
  const cleanMime = input.mimeType.split(";")[0]!.trim().toLowerCase() || "application/octet-stream";
  const safeName = sanitizeAttachmentFileName(input.fileName, cleanMime, now);
  const monthFolder = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const targetDir = path.join(attachmentsRoot, monthFolder);
  mkdirSync(targetDir, { recursive: true });
  const id = randomUUID();
  const diskPath = path.join(targetDir, `${id.slice(0, 8)}-${safeName}`);
  writeFileSync(diskPath, buffer);
  const real = (() => {
    try {
      return realpathSync.native(diskPath);
    } catch {
      return path.resolve(diskPath);
    }
  })();
  const mimeType = inferMimeType(real, cleanMime);
  const kind = inferAttachmentKind(real, mimeType, false);
  const previewDataUrl =
    kind === "image" && isImageMime(mimeType) && buffer.byteLength <= MAX_PREVIEW_BYTES
      ? `data:${mimeType};base64,${buffer.toString("base64")}`
      : undefined;
  return {
    id,
    kind,
    name: safeName,
    path: real,
    mimeType,
    size: buffer.byteLength,
    ...(previewDataUrl ? { previewDataUrl } : {}),
  };
}

export function resolveAttachmentPaths(
  paths: readonly string[],
  protectedDirs: readonly string[] = [],
): ResolvedAttachment[] {
  const seen = new Set<string>();
  const out: ResolvedAttachment[] = [];
  for (const raw of paths) {
    const trimmed = raw?.trim().replace(/^"(.*)"$/, "$1");
    if (!trimmed) continue;
    if (!path.isAbsolute(trimmed)) {
      throw new Error(`Attachment path must be absolute: ${trimmed}`);
    }
    if (tooBroad(trimmed)) {
      throw new Error(`That folder is too broad to attach (${trimmed}). Pick a project subfolder or specific files.`);
    }
    if (reachesSecrets(trimmed, protectedDirs)) {
      throw new Error("ARIA cannot attach files from credential or private app-data folders.");
    }
    let real: string;
    let stat: ReturnType<typeof statSync>;
    try {
      real = realpathSync.native(trimmed);
      stat = statSync(real);
    } catch {
      throw new Error(`File or folder not found: ${trimmed}`);
    }
    if (tooBroad(real) || reachesSecrets(real, protectedDirs)) {
      throw new Error("ARIA cannot attach files from credential or private app-data folders.");
    }
    const dedupeKey = process.platform === "win32" ? real.toLowerCase() : real;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const isDir = stat.isDirectory();
    const kind = inferAttachmentKind(real, undefined, isDir);
    const mimeType = isDir ? undefined : inferMimeType(real);
    const previewDataUrl = kind === "image" ? readAttachmentPreviewDataUrl(real, mimeType) : null;
    out.push({
      id: randomUUID(),
      kind,
      name: path.basename(real) || real,
      path: real,
      ...(mimeType ? { mimeType } : {}),
      ...(!isDir ? { size: stat.size } : {}),
      ...(previewDataUrl ? { previewDataUrl } : {}),
    });
  }
  return out;
}

export function sanitizeIncomingAttachments(
  items: readonly AttachmentItem[] | undefined,
  protectedDirs: readonly string[] = [],
): AttachmentItem[] {
  if (!items?.length) return [];
  const seen = new Set<string>();
  const out: AttachmentItem[] = [];
  for (const item of items) {
    const rawPath = item.path?.trim();
    if (!rawPath || !path.isAbsolute(rawPath)) {
      throw new Error(`Invalid attachment path for "${item.name}".`);
    }
    if (tooBroad(rawPath) || reachesSecrets(rawPath, protectedDirs)) {
      throw new Error(`ARIA cannot attach "${item.name}" from a credential or private app-data folder.`);
    }
    let real: string;
    let stat: ReturnType<typeof statSync>;
    try {
      real = realpathSync.native(rawPath);
      stat = statSync(real);
    } catch {
      throw new Error(`Attached file not found: ${item.name}`);
    }
    if (tooBroad(real) || reachesSecrets(real, protectedDirs)) {
      throw new Error(`ARIA cannot attach "${item.name}" from a credential or private app-data folder.`);
    }
    const dedupeKey = process.platform === "win32" ? real.toLowerCase() : real;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const isDir = stat.isDirectory();
    const kind = inferAttachmentKind(real, item.mimeType, isDir);
    const mimeType = isDir ? undefined : inferMimeType(real, item.mimeType);
    out.push({
      id: item.id || randomUUID(),
      kind,
      name: item.name?.trim() || path.basename(real) || real,
      path: real,
      ...(mimeType ? { mimeType } : {}),
      ...(!isDir ? { size: stat.size } : {}),
    });
  }
  return out;
}

export function toRuntimeAttachments(
  items: readonly AttachmentItem[] | undefined,
  options?: { cloud?: boolean },
): RuntimeAttachment[] {
  if (!items?.length) return [];
  if (options?.cloud) {
    return items.map((item) => {
      if (item.kind === "directory") {
        throw new Error(`Folder "${item.name}" cannot be uploaded directly to a cloud session; attach individual files instead.`);
      }
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(item.path);
      } catch {
        throw new Error(`Attached file not found: ${item.name}`);
      }
      if (!stat.isFile()) {
        throw new Error(`"${item.name}" is not a regular file.`);
      }
      if (stat.size > MAX_CLOUD_BLOB_BYTES) {
        throw new Error(`"${item.name}" is larger than 15 MB and cannot be uploaded inline to a cloud session.`);
      }
      const bytes = readFileSync(item.path);
      return {
        type: "blob",
        data: bytes.toString("base64"),
        mimeType: inferMimeType(item.path, item.mimeType),
        displayName: item.name,
      };
    });
  }
  return items.map((item) => ({
    type: item.kind === "directory" ? "directory" : "file",
    path: item.path,
    displayName: item.name,
  }));
}

export function toTranscriptAttachments(items: readonly RuntimeAttachment[] | undefined): TranscriptAttachment[] | undefined {
  if (!items?.length) return undefined;
  return items.map((item) => {
    if (item.type === "directory") {
      return {
        kind: "directory",
        name: item.displayName || path.basename(item.path) || item.path,
        path: item.path,
      };
    }
    if (item.type === "blob") {
      return {
        kind: isImageMime(item.mimeType) ? "image" : "file",
        name: item.displayName || (isImageMime(item.mimeType) ? "image" : "attachment"),
        mimeType: item.mimeType,
      };
    }
    const name = item.displayName || path.basename(item.path) || item.path;
    return {
      kind: inferAttachmentKind(item.path, undefined, false),
      name,
      path: item.path,
      mimeType: inferMimeType(item.path),
    };
  });
}

export function appendAttachmentNote(text: string, attachments: readonly AttachmentItem[] | undefined): string {
  if (!attachments?.length) return text;
  const lines = attachments.map((a) => `- ${a.name}: ${a.path}`).join("\n");
  const block = `Attached files (readable with view):\n${lines}`;
  return text.trim() ? `${text.trim()}\n\n${block}` : block;
}

export function formatAttachmentDigestSuffix(attachments: readonly AttachmentItem[] | undefined): string {
  if (!attachments?.length) return "";
  const names = attachments.slice(0, 3).map((a) => a.name).join(", ");
  const extra = attachments.length > 3 ? ` +${attachments.length - 3} more` : "";
  return ` [attached: ${names}${extra}]`;
}
