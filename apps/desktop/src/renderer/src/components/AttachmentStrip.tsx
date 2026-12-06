import type { AttachmentItem, AttachmentKind, ResolvedAttachment, TranscriptAttachment } from "@aria/protocol";
import { AlertCircle, FileText, Folder, Image as ImageIcon, LoaderCircle, Paperclip, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "../store";

/**
 * Rich-text editors (Word, Excel, Teams, Outlook) place both `text/plain` and an in-memory `image/png` rendering of
 * the selection on the clipboard. When real text is present (and HTML is not a standalone `<img>`), keep normal text
 * paste instead of turning the text into an image attachment.
 */
export function shouldIgnoreRichTextImagePaste(
  types: readonly string[],
  plainText: string,
  htmlText: string,
): boolean {
  if (!types.includes("text/plain") || plainText.trim().length === 0) return false;
  if (htmlText.trim().length > 0) {
    const hasImg = /<img\b/i.test(htmlText);
    const strippedText = htmlText
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .trim();
    if (hasImg && strippedText.length === 0) return false;
  }
  return true;
}

/** Parses `text/uri-list` (`file://...`) lines from clipboard or drag-and-drop into local filesystem paths. */
export function parseFileUriList(uriList: string): string[] {
  if (!uriList) return [];
  const results: string[] = [];
  for (const rawLine of uriList.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.toLowerCase().startsWith("file://")) continue;
    try {
      const url = new URL(line);
      if (url.protocol !== "file:") continue;
      const decodedPath = decodeURIComponent(url.pathname);
      if (url.host && url.host.toLowerCase() !== "localhost") {
        // UNC path: file://server/share/folder -> \\server\share\folder
        results.push(`\\\\${url.host}${decodedPath.replace(/\//g, "\\")}`);
      } else if (/^\/[a-zA-Z]:/.test(decodedPath)) {
        // Windows drive URI: file:///C:/Users/... -> C:\Users\...
        results.push(decodedPath.slice(1).replace(/\//g, "\\"));
      } else {
        results.push(decodedPath);
      }
    } catch {
      // Ignore malformed URI lines.
    }
  }
  return [...new Set(results)];
}

/** Strips renderer-only `previewDataUrl` before sending attachments across IPC. */
export function toWireAttachments(items: readonly ResolvedAttachment[]): AttachmentItem[] {
  return items.map(({ previewDataUrl: _preview, ...wire }) => wire);
}

export function formatAttachmentSize(bytes?: number): string | null {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

let fallbackCounter = 0;

function fallbackResolvePath(filePath: string): ResolvedAttachment {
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

function pathKey(filePath: string): string {
  return /^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith("\\\\") ? filePath.toLowerCase() : filePath;
}

function mergeResolvedAttachments(
  existing: readonly ResolvedAttachment[],
  incoming: readonly ResolvedAttachment[],
): ResolvedAttachment[] {
  if (incoming.length === 0) return [...existing];
  const next = [...existing];
  const seen = new Set(existing.map((item) => pathKey(item.path)));
  for (const item of incoming) {
    const key = pathKey(item.path);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(item);
  }
  return next;
}

function extractFilesFromTransfer(dt: DataTransfer | null | undefined): File[] {
  if (!dt) return [];
  const direct = Array.from(dt.files ?? []);
  if (direct.length > 0) return direct;
  const fromItems: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind === "file") {
      const file = item.getAsFile();
      if (file) fromItems.push(file);
    }
  }
  return fromItems;
}

export interface UseAttachmentsResult {
  items: ResolvedAttachment[];
  wireItems: AttachmentItem[];
  busy: boolean;
  error: string | null;
  dragging: boolean;
  addPaths: (paths: string[]) => Promise<void>;
  replacePaths: (paths: string[]) => Promise<void>;
  pickFiles: () => Promise<void>;
  onPaste: (e: React.ClipboardEvent) => void;
  dragProps: {
    onDragEnter: (e: React.DragEvent) => void;
    onDragOver: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
  };
  remove: (id: string) => void;
  clear: () => void;
  clearError: () => void;
  /** Snapshots and clears staged attachments for optimistic submit. Pair with `restore` if submit fails. */
  take: () => ResolvedAttachment[];
  restore: (previous: ResolvedAttachment[]) => void;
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

export function useAttachments(initialItems?: ResolvedAttachment[] | (() => ResolvedAttachment[])): UseAttachmentsResult {
  const [items, setItems] = useState<ResolvedAttachment[]>(() =>
    typeof initialItems === "function" ? initialItems() : (initialItems ?? []),
  );
  const [busyCount, setBusyCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const withBusy = useCallback(async (fn: () => Promise<void>) => {
    setBusyCount((n) => n + 1);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyCount((n) => Math.max(0, n - 1));
    }
  }, []);

  const resolvePaths = useCallback(async (paths: string[]): Promise<ResolvedAttachment[]> => {
    const trimmed = [...new Set(paths.map((p) => p.trim()).filter(Boolean))];
    if (trimmed.length === 0) return [];
    if (typeof window !== "undefined" && window.aria?.resolveFilePaths) {
      return window.aria.resolveFilePaths({ paths: trimmed });
    }
    return trimmed.map(fallbackResolvePath);
  }, []);

  const persistMemoryFiles = useCallback(async (files: File[]): Promise<ResolvedAttachment[]> => {
    if (files.length === 0) return [];
    if (typeof window === "undefined" || !window.aria?.savePastedAttachment) {
      throw new Error("Saving pasted clipboard files is not available in this environment.");
    }
    const saved: ResolvedAttachment[] = [];
    for (const file of files) {
      const buffer = await file.arrayBuffer();
      if (buffer.byteLength === 0) continue;
      const mimeType = file.type || "application/octet-stream";
      const resolved = await window.aria.savePastedAttachment({
        dataBase64: arrayBufferToBase64(buffer),
        mimeType,
        ...(file.name ? { fileName: file.name } : {}),
      });
      saved.push(resolved);
    }
    return saved;
  }, []);

  const addPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      await withBusy(async () => {
        setError(null);
        const resolved = await resolvePaths(paths);
        setItems((prev) => mergeResolvedAttachments(prev, resolved));
      });
    },
    [resolvePaths, withBusy],
  );

  const replacePaths = useCallback(
    async (paths: string[]) => {
      setError(null);
      if (paths.length === 0) {
        setItems([]);
        return;
      }
      await withBusy(async () => {
        const resolved = await resolvePaths(paths);
        setItems(resolved);
      });
    },
    [resolvePaths, withBusy],
  );

  const pickFiles = useCallback(async () => {
    if (typeof window === "undefined" || !window.aria?.pickFiles) return;
    await withBusy(async () => {
      setError(null);
      const chosen = await window.aria.pickFiles!();
      if (!chosen.length) return;
      const resolved = await resolvePaths(chosen);
      setItems((prev) => mergeResolvedAttachments(prev, resolved));
    });
  }, [resolvePaths, withBusy]);

  const onPaste = useCallback(
    (e: React.ClipboardEvent) => {
      const dt = e.clipboardData;
      if (!dt) return;
      const types = Array.from(dt.types ?? []);
      const plainText = dt.getData("text/plain") ?? "";
      const htmlText = dt.getData("text/html") ?? "";
      const uriList = dt.getData("text/uri-list") ?? "";
      const rawFiles = extractFilesFromTransfer(dt);

      const diskPaths: string[] = [];
      let memoryFiles: File[] = [];
      for (const file of rawFiles) {
        const nativePath = typeof window !== "undefined" ? (window.aria?.getPathForFile?.(file) ?? "") : "";
        if (nativePath) {
          diskPaths.push(nativePath);
        } else {
          memoryFiles.push(file);
        }
      }

      if (memoryFiles.length > 0 && shouldIgnoreRichTextImagePaste(types, plainText, htmlText)) {
        memoryFiles = memoryFiles.filter((f) => !f.type.toLowerCase().startsWith("image/"));
      }

      const uriPaths = parseFileUriList(uriList);
      const allDiskPaths = [...new Set([...diskPaths, ...uriPaths])];

      if (allDiskPaths.length > 0 || memoryFiles.length > 0) {
        e.preventDefault();
        void withBusy(async () => {
          setError(null);
          const [resolvedDisk, savedMemory] = await Promise.all([
            resolvePaths(allDiskPaths),
            persistMemoryFiles(memoryFiles),
          ]);
          setItems((prev) => mergeResolvedAttachments(prev, [...resolvedDisk, ...savedMemory]));
        });
        return;
      }

      // Fallback when copying files/folders in OS file managers leaves renderer DataTransfer empty.
      if (
        plainText.length === 0 &&
        htmlText.length === 0 &&
        typeof window !== "undefined" &&
        window.aria?.readClipboardFiles
      ) {
        e.preventDefault();
        void withBusy(async () => {
          setError(null);
          const fromOs = await window.aria.readClipboardFiles!();
          if (fromOs.length > 0) {
            setItems((prev) => mergeResolvedAttachments(prev, fromOs));
          }
        });
      }
    },
    [persistMemoryFiles, resolvePaths, withBusy],
  );

  const hasDraggedFiles = (dt: DataTransfer | null | undefined): boolean => {
    if (!dt) return false;
    const types = Array.from(dt.types ?? []);
    return types.includes("Files") || types.includes("text/uri-list");
  };

  const onDragEnter = useCallback((e: React.DragEvent) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current += 1;
    setDragging(true);
  }, []);

  const onDragOver = useCallback((e: React.DragEvent) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  }, [dragging]);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    if (!hasDraggedFiles(e.dataTransfer) && dragDepth.current === 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth.current = 0;
      setDragging(false);

      const dt = e.dataTransfer;
      const uriList = dt.getData("text/uri-list") ?? "";
      const rawFiles = extractFilesFromTransfer(dt);
      const diskPaths: string[] = [];
      const memoryFiles: File[] = [];
      for (const file of rawFiles) {
        const nativePath = typeof window !== "undefined" ? (window.aria?.getPathForFile?.(file) ?? "") : "";
        if (nativePath) diskPaths.push(nativePath);
        else memoryFiles.push(file);
      }
      const allDiskPaths = [...new Set([...diskPaths, ...parseFileUriList(uriList)])];
      if (allDiskPaths.length === 0 && memoryFiles.length === 0) return;

      void withBusy(async () => {
        setError(null);
        const [resolvedDisk, savedMemory] = await Promise.all([
          resolvePaths(allDiskPaths),
          persistMemoryFiles(memoryFiles),
        ]);
        setItems((prev) => mergeResolvedAttachments(prev, [...resolvedDisk, ...savedMemory]));
      });
    },
    [persistMemoryFiles, resolvePaths, withBusy],
  );

  const remove = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clear = useCallback(() => {
    setItems([]);
    setError(null);
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const take = useCallback((): ResolvedAttachment[] => {
    const current = itemsRef.current;
    setItems([]);
    setError(null);
    return current;
  }, []);

  const restore = useCallback((previous: ResolvedAttachment[]) => {
    if (previous.length === 0) return;
    setItems((current) => mergeResolvedAttachments(previous, current));
  }, []);

  const wireItems = useMemo(() => toWireAttachments(items), [items]);

  return {
    items,
    wireItems,
    busy: busyCount > 0,
    error,
    dragging,
    addPaths,
    replacePaths,
    pickFiles,
    onPaste,
    dragProps: { onDragEnter, onDragOver, onDragLeave, onDrop },
    remove,
    clear,
    clearError,
    take,
    restore,
  };
}

function KindIcon({ kind, className }: { kind: AttachmentKind; className?: string }) {
  if (kind === "directory") return <Folder className={className ?? "size-3.5 shrink-0 text-accent"} />;
  if (kind === "image") return <ImageIcon className={className ?? "size-3.5 shrink-0 text-accent"} />;
  return <FileText className={className ?? "size-3.5 shrink-0 text-muted"} />;
}

function AttachmentLightbox({
  src,
  name,
  onClose,
}: {
  src: string;
  name: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
      onClick={onClose}
      data-testid="attachment-lightbox"
    >
      <div
        className="relative flex max-h-[90vh] max-w-[90vw] flex-col items-center gap-2 rounded-xl border border-line bg-panel p-3 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex w-full items-center justify-between gap-4 px-1">
          <span className="truncate text-xs font-medium text-fg" title={name}>
            {name}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-raised hover:text-fg"
            aria-label="Close preview"
          >
            <X className="size-4" />
          </button>
        </div>
        <img src={src} alt={name} className="max-h-[80vh] max-w-[85vw] rounded object-contain" />
      </div>
    </div>
  );
}

export function AttachmentStrip({
  items,
  onRemove,
  busy,
  error,
  onDismissError,
  compact,
  listTestId,
  removeTestIdPrefix,
}: {
  items: readonly ResolvedAttachment[];
  onRemove: (id: string) => void;
  busy?: boolean;
  error?: string | null;
  onDismissError?: () => void;
  compact?: boolean;
  listTestId?: string;
  removeTestIdPrefix?: string;
}) {
  const [lightbox, setLightbox] = useState<{ src: string; name: string } | null>(null);

  if (items.length === 0 && !busy && !error) return null;

  return (
    <div className="flex flex-col gap-1.5" data-testid="attachment-strip">
      {(items.length > 0 || busy) && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid={listTestId}>
          {items.map((item, idx) => {
            const sizeLabel = formatAttachmentSize(item.size);
            const hasThumb = item.kind === "image" && Boolean(item.previewDataUrl);
            return (
              <div
                key={item.id}
                data-testid="attachment-chip"
                title={item.path}
                className={`group flex items-center gap-2 rounded-lg border border-line bg-raised text-xs text-fg ${
                  compact ? "px-2 py-1" : "px-2.5 py-1.5"
                }`}
              >
                {hasThumb ? (
                  <button
                    type="button"
                    onClick={() => setLightbox({ src: item.previewDataUrl!, name: item.name })}
                    className="overflow-hidden rounded border border-line/70 bg-canvas focus:outline-none focus:ring-1 focus:ring-accent"
                    title={`Preview ${item.name}`}
                  >
                    <img
                      src={item.previewDataUrl}
                      alt={item.name}
                      className={compact ? "size-6 object-cover" : "size-8 object-cover"}
                    />
                  </button>
                ) : (
                  <KindIcon kind={item.kind} />
                )}
                <div className="flex min-w-0 flex-col">
                  <span className="max-w-44 truncate font-medium leading-tight">{item.name}</span>
                  {sizeLabel && <span className="text-[10px] leading-tight text-muted">{sizeLabel}</span>}
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(item.id)}
                  aria-label={`Remove ${item.name}`}
                  data-testid={removeTestIdPrefix ? `${removeTestIdPrefix}${idx}` : "attachment-remove"}
                  className="ml-0.5 rounded p-0.5 text-muted hover:bg-panel hover:text-fg"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            );
          })}
          {busy && (
            <span
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-xs text-muted"
              data-testid="attachment-busy"
            >
              <LoaderCircle className="size-3.5 animate-spin text-accent" />
              Attaching…
            </span>
          )}
        </div>
      )}
      {error && (
        <div
          className="flex items-center justify-between gap-2 rounded-lg border border-bad/40 bg-bad/10 px-2.5 py-1.5 text-xs text-bad"
          data-testid="attachment-error"
        >
          <span className="flex items-center gap-1.5">
            <AlertCircle className="size-3.5 shrink-0" />
            <span>{error}</span>
          </span>
          {onDismissError && (
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss attachment error"
              className="rounded p-0.5 text-bad/80 hover:text-bad"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      )}
      {lightbox && (
        <AttachmentLightbox src={lightbox.src} name={lightbox.name} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}

export function AttachmentButton({
  onClick,
  disabled,
  compact,
  title = "Attach files or images (or paste with Ctrl+V / drag & drop)",
}: {
  onClick: () => void;
  disabled?: boolean;
  compact?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label="Attach files or images"
      data-testid="attach-button"
      className={`inline-flex shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-muted transition-colors hover:border-accent/50 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 ${
        compact ? "size-7" : "size-9"
      }`}
    >
      <Paperclip className={compact ? "size-3.5" : "size-4"} />
    </button>
  );
}

const previewCache = new Map<string, string | null>();

function useAttachmentPreview(kind: AttachmentKind, filePath?: string): string | null {
  const [url, setUrl] = useState<string | null>(() => {
    if (kind !== "image" || !filePath) return null;
    return previewCache.get(filePath) ?? null;
  });

  useEffect(() => {
    if (kind !== "image" || !filePath) {
      setUrl(null);
      return;
    }
    if (previewCache.has(filePath)) {
      setUrl(previewCache.get(filePath) ?? null);
      return;
    }
    if (typeof window === "undefined" || !window.aria?.getAttachmentPreview) return;
    let cancelled = false;
    void window.aria
      .getAttachmentPreview({ path: filePath })
      .then((result) => {
        previewCache.set(filePath, result);
        if (!cancelled) setUrl(result);
      })
      .catch(() => {
        previewCache.set(filePath, null);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, filePath]);

  return url;
}

function GalleryItem({
  item,
  onPreview,
}: {
  item: AttachmentItem | TranscriptAttachment;
  onPreview: (src: string, name: string) => void;
}) {
  const preview = useAttachmentPreview(item.kind, item.path);
  const sizeLabel = formatAttachmentSize(item.size);

  if (item.kind === "image" && preview) {
    return (
      <button
        type="button"
        onClick={() => onPreview(preview, item.name)}
        title={item.path ?? item.name}
        data-testid="message-attachment-image"
        className="group relative overflow-hidden rounded-lg border border-line bg-canvas text-left focus:outline-none focus:ring-1 focus:ring-accent"
      >
        <img src={preview} alt={item.name} className="max-h-36 max-w-52 object-cover" />
        <span className="block max-w-52 truncate bg-panel/90 px-2 py-0.5 text-[10px] text-muted group-hover:text-fg">
          {item.name}
        </span>
      </button>
    );
  }

  return (
    <div
      title={item.path ?? item.name}
      data-testid="message-attachment-chip"
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised/90 px-2.5 py-1 text-xs text-fg"
    >
      <KindIcon kind={item.kind} />
      <span className="max-w-48 truncate">{item.name}</span>
      {sizeLabel && <span className="text-[10px] text-muted">({sizeLabel})</span>}
    </div>
  );
}

/** Renders attached images, files, and directories inside chat bubbles and session/inspector transcripts. */
export function AttachmentGallery({
  attachments,
  align = "left",
}: {
  attachments?: readonly (AttachmentItem | TranscriptAttachment)[] | undefined;
  align?: "left" | "right";
}) {
  const [lightbox, setLightbox] = useState<{ src: string; name: string } | null>(null);
  if (!attachments || attachments.length === 0) return null;

  return (
    <div
      className={`flex flex-wrap gap-1.5 ${align === "right" ? "justify-end" : "justify-start"}`}
      data-testid="attachment-gallery"
    >
      {attachments.map((att, index) => (
        <GalleryItem
          key={`${"id" in att && att.id ? att.id : (att.path ?? att.name)}-${index}`}
          item={att}
          onPreview={(src, name) => setLightbox({ src, name })}
        />
      ))}
      {lightbox && (
        <AttachmentLightbox src={lightbox.src} name={lightbox.name} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}
