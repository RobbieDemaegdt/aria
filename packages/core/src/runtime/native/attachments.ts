/**
 * Your attachments as ARIA's own runtime gives them to the model (docs/standalone-harness-plan.md, Phase 3): a picture as
 * a picture, a PDF as a document, a text file as its text, and a folder as its path, for `view`, `glob` and `grep`. They
 * go in your message, before its text. A file the model can't take (too large, a binary file, a picture of another type)
 * is named and not sent, so it can't make every later turn fail: what's sent stays in the conversation.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { inferMimeType, type RuntimeAttachment } from "../../attachments.ts";
import type { ModelImage, ModelPart } from "./model.ts";

/** The pictures the model takes (Anthropic's four types), and how large one may be: 5 MB once in base64. */
export const IMAGE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
export const MAX_IMAGE_BYTES = 3_750_000;
/** A PDF sent whole: a request holds 32 MB at most, with the rest of the conversation. */
export const MAX_PDF_BYTES = 10_000_000;
/** Where a text file's text is cut (`view` reads on). */
export const MAX_TEXT_BYTES = 200_000;
/** A file not read at all. */
const MAX_READ_BYTES = 50_000_000;

const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8_000).includes(0);

/** A size as people read it: 820 KB, 4.2 MB. */
export const sizeOf = (bytes: number): string => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1_000))} KB`);

/** A picture the model can see, or why it can't. */
export function imageOf(bytes: Buffer, mimeType: string, name?: string): ModelImage | string {
  if (!IMAGE_TYPES.has(mimeType)) return `it's a ${mimeType.replace(/^image\//, "").replace(/^x-/, "").toUpperCase()} picture, and the model sees PNG, JPEG, GIF and WebP only`;
  if (bytes.length > MAX_IMAGE_BYTES) return `it's ${sizeOf(bytes.length)}, over the ${sizeOf(MAX_IMAGE_BYTES)} a picture may be`;
  return { mimeType, data: bytes.toString("base64"), ...(name ? { name } : {}) };
}

/** What the model gets of these attachments, in order. */
export async function attachmentParts(attachments: readonly RuntimeAttachment[]): Promise<ModelPart[]> {
  const parts: ModelPart[] = [];
  for (const attachment of attachments) parts.push(...(await partsOf(attachment)));
  return parts;
}

const text = (value: string): ModelPart => ({ type: "text", text: value });

async function partsOf(attachment: RuntimeAttachment): Promise<ModelPart[]> {
  if (attachment.type === "directory") {
    const name = attachment.displayName || path.basename(attachment.path);
    return [text(`Attached folder ${name}: ${attachment.path}. Read it with view, glob and grep.`)];
  }
  let bytes: Buffer;
  let mimeType: string;
  let name: string;
  let where: string;
  if (attachment.type === "blob") {
    bytes = Buffer.from(attachment.data, "base64");
    mimeType = attachment.mimeType.split(";")[0]!.trim().toLowerCase();
    name = attachment.displayName || "attachment";
    where = name;
  } else {
    name = attachment.displayName || path.basename(attachment.path);
    where = `${name} (${attachment.path})`;
    const info = await stat(attachment.path).catch(() => undefined);
    if (!info?.isFile()) return [text(`Attached: ${where}. It isn't there anymore, so the model doesn't get it.`)];
    if (info.size > MAX_READ_BYTES) return [text(`Attached: ${where}. It's ${sizeOf(info.size)}, too large to send the model.`)];
    mimeType = inferMimeType(attachment.path);
    try {
      bytes = await readFile(attachment.path);
    } catch (error) {
      return [text(`Attached: ${where}. ARIA couldn't read it (${error instanceof Error ? error.message : String(error)}).`)];
    }
  }
  const cannot = (why: string): ModelPart[] => [text(`Attached: ${where}. The model doesn't get it: ${why}.`)];

  if (mimeType.startsWith("image/") && mimeType !== "image/svg+xml") {
    const image = imageOf(bytes, mimeType, name);
    if (typeof image === "string") return cannot(image);
    // The picture's name, so the model can tell it from the others (and from the list in your message).
    return [text(`Attached picture: ${where}`), { type: "image", ...image }];
  }
  if (mimeType === "application/pdf") {
    if (bytes.length > MAX_PDF_BYTES) return cannot(`it's ${sizeOf(bytes.length)}, over the ${sizeOf(MAX_PDF_BYTES)} a PDF may be`);
    return [{ type: "document", mimeType, data: bytes.toString("base64"), name }];
  }
  if (isBinary(bytes)) return cannot("it isn't text, a picture or a PDF");
  const content = bytes.toString("utf8").replace(/^\uFEFF/, "");
  const cut = Buffer.byteLength(content) > MAX_TEXT_BYTES;
  const shown = cut ? Buffer.from(content).subarray(0, MAX_TEXT_BYTES).toString("utf8") : content;
  const more = cut ? `\n[Cut at ${sizeOf(MAX_TEXT_BYTES)} of ${sizeOf(bytes.length)}: view the file for the rest.]` : "";
  const at = attachment.type === "file" ? ` path="${attachment.path}"` : "";
  return [text(`<attached_file name="${name}"${at}>\n${shown}${more}\n</attached_file>`)];
}
