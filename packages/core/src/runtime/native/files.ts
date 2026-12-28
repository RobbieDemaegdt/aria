/**
 * The Conductor's file tools on ARIA's own runtime (docs/standalone-harness-plan.md, Phase 3): `view`, `glob` and `grep`,
 * with the arguments Copilot's built-in tools of those names take, so ARIA's prompt and the model's habits carry over.
 * They only read, and every path they read is asked of the policy first (`mayRead`): the file viewed, or each folder
 * searched (and where a link in it really points). A search lists a repository's files as git does, so ignored files
 * (build output, dependencies) are left out; another folder is walked, without `.git` and `node_modules`.
 */
import { execFile } from "node:child_process";
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { inferMimeType } from "../../attachments.ts";
import { imageOf, MAX_IMAGE_BYTES, sizeOf } from "./attachments.ts";
import type { BuiltinContext, BuiltinResult, BuiltinTool } from "./tools.ts";

const execFileAsync = promisify(execFile);

/** What `view` shows of a file without a range: Copilot's limit. */
const MAX_VIEW_BYTES = 20_000;
/** What `view` shows at most, with a range or `forceReadLargeFiles`. */
const MAX_FORCED_BYTES = 400_000;
/** A file `view` won't read at all. */
const MAX_FILE_BYTES = 50_000_000;
/** Entries `view` lists of a folder. */
const MAX_ENTRIES = 1_000;
/** Files a search looks at, in each folder. */
const MAX_FILES = 50_000;
/** Results a search gives without a `head_limit`. */
const MAX_RESULTS = 1_000;
/** A file `grep` skips: too big to be source or notes. */
const MAX_SEARCHED_BYTES = 2_000_000;
/** Where a line `grep` shows is cut. */
const MAX_LINE = 400;

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|avif)$/i;

/** True when the bytes are a binary file's (a NUL in its first 8 KB, as git and ripgrep tell). */
const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8_000).includes(0);

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Asks to read `target` and, when it's a link, where it points. Throws what to tell the model when either is refused. */
async function askToRead(context: BuiltinContext, target: string): Promise<void> {
  const refused = await context.mayRead(target);
  if (refused) throw new Error(refused);
  const real = await realpath(target).catch(() => target);
  if (real !== target) {
    const elsewhere = await context.mayRead(real);
    if (elsewhere) throw new Error(elsewhere);
  }
}

const textOf = (bytes: Buffer): string => bytes.toString("utf8").replace(/^\uFEFF/, "");
const linesOf = (text: string): string[] => {
  const lines = text.split(/\r?\n/);
  // A last line break ends the last line; it doesn't start another.
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines;
};

// ── view ────────────────────────────────────────────────────────────────────────────────────────────────────────

const viewArgs = z.object({
  path: z.string().min(1).describe("Existing file or directory's absolute path."),
  view_range: z
    .array(z.number().int())
    .length(2)
    .optional()
    .describe("Optional 1-based inclusive line range. [start, -1] reads through the end of the file. Use it for files over 20KB, which are otherwise cut."),
  forceReadLargeFiles: z.boolean().optional().describe("Read a whole large file despite the size limit; default false. Only when the whole file is worth its room in the conversation."),
});

export function viewTool(cwd: string): BuiltinTool<z.infer<typeof viewArgs>, BuiltinResult> {
  return {
    name: "view",
    description:
      "View files, pictures, or directories. A file comes with its line numbers; a picture (PNG, JPEG, GIF or WebP) as a picture; a directory as its entries, folders ending in /.\n* Files over 20KB are cut: use `view_range` for sections.\n* Put independent reads in several `view` calls in one answer.",
    parameters: viewArgs,
    async run(args, context) {
      const target = path.resolve(cwd, args.path);
      await askToRead(context, target);
      const info = await stat(target).catch(() => undefined);
      if (!info) throw new Error(`${target} doesn't exist.`);
      if (info.isDirectory()) return listDirectory(target);
      if (IMAGE.test(target)) {
        // A picture is shown as one, when the model takes its type and size (attachments.ts).
        if (info.size > MAX_IMAGE_BYTES) throw new Error(`ARIA can't show ${target} to the model: it's ${sizeOf(info.size)}, over the ${sizeOf(MAX_IMAGE_BYTES)} a picture may be.`);
        const image = imageOf(await readFile(target), inferMimeType(target), path.basename(target));
        if (typeof image === "string") throw new Error(`ARIA can't show ${target} to the model: ${image}.`);
        return { text: `${target}: a picture, ${sizeOf(info.size)}.`, images: [image] };
      }
      if (info.size > MAX_FILE_BYTES) throw new Error(`${target} is too large to view (${Math.round(info.size / 1_000_000)} MB). Use grep to search in it.`);
      const bytes = await readFile(target);
      if (isBinary(bytes)) throw new Error(`${target} is a binary file (${bytes.length.toLocaleString("en-US")} bytes).`);
      const lines = linesOf(textOf(bytes));
      if (lines.length === 1 && lines[0] === "") return "(The file is empty.)";
      if (!args.view_range) return numbered(lines, 1, lines.length, args.forceReadLargeFiles ? MAX_FORCED_BYTES : MAX_VIEW_BYTES);
      const [start, end] = args.view_range as [number, number];
      if (start < 1) throw new Error(`Invalid view_range: the start line (${start}) has to be 1 or more.`);
      if (start > lines.length) throw new Error(`Invalid view_range: the start line (${start}) is past the end of the file, which has ${lines.length} line${lines.length === 1 ? "" : "s"}.`);
      if (end !== -1 && end < start) throw new Error(`Invalid view_range: the end line (${end}) has to be the start line (${start}) or more, or -1 for the end of the file.`);
      return numbered(lines, start, end === -1 ? lines.length : Math.min(end, lines.length), MAX_FORCED_BYTES);
    },
  };
}

/** Lines `first` to `last` (1-based), each with its number, cut where they pass `maxBytes`, saying how to read on. */
function numbered(lines: readonly string[], first: number, last: number, maxBytes: number): string {
  const out: string[] = [];
  let bytes = 0;
  for (let n = first; n <= last; n++) {
    const line = `${n}. ${lines[n - 1]}`;
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > maxBytes && out.length === 0) {
      // One line longer than the limit (a minified file): its start, and no line to read on from.
      out.push(Buffer.from(line).subarray(0, maxBytes).toString("utf8"), `[Line ${n} is cut: it's longer than ${maxBytes.toLocaleString("en-US")} bytes. Use grep to search in it.]`);
      if (n < last) out.push(`[Use view_range=[${n + 1}, ...] to read on.]`);
      break;
    }
    if (bytes > maxBytes) {
      out.push(`[Cut at line ${n - 1} of ${lines.length}. Use view_range=[${n}, ...] to read on.]`);
      break;
    }
    out.push(line);
  }
  return out.join("\n");
}

async function listDirectory(target: string): Promise<string> {
  const entries = (await readdir(target, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  if (entries.length === 0) return "(The folder is empty.)";
  const shown = entries.slice(0, MAX_ENTRIES).map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name));
  if (entries.length > MAX_ENTRIES) shown.push(`[${entries.length - MAX_ENTRIES} more entries. Use glob to narrow the listing.]`);
  return shown.join("\n");
}

// ── glob and grep: the files a search looks at ──────────────────────────────────────────────────────────────────

const pathsArg = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .describe("One directory or an array of directories; defaults to the working directory. Leave it out for the default: never null, and never several paths joined in one string.");

interface Listed {
  /** Paths from the folder searched, with / between folders. */
  files: string[];
  /** True when the folder had more files than a search looks at. */
  more: boolean;
}

/** The folders to search, each one asked to read. A file stands for itself. */
async function searchRoots(paths: string | string[] | undefined, cwd: string, context: BuiltinContext): Promise<string[]> {
  const asked = paths === undefined ? [cwd] : (Array.isArray(paths) ? paths : [paths]).filter((p) => p.trim());
  const roots = [...new Set((asked.length > 0 ? asked : [cwd]).map((p) => path.resolve(cwd, p)))];
  for (const root of roots) {
    await askToRead(context, root);
    if (!(await stat(root).catch(() => undefined))) throw new Error(`${root} doesn't exist.`);
  }
  return roots;
}

/** The files under `root`: as git lists them in a repository (ignored ones left out), else by walking it. */
async function listFiles(root: string, signal: AbortSignal): Promise<Listed> {
  const info = await stat(root);
  if (!info.isDirectory()) return { files: [""], more: false };
  const files = (await gitFiles(root, signal)) ?? (await walk(root, signal));
  return { files: files.slice(0, MAX_FILES).sort(), more: files.length > MAX_FILES };
}

async function gitFiles(root: string, signal: AbortSignal): Promise<string[] | undefined> {
  try {
    const { stdout } = await execFileAsync("git", ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
      signal,
    });
    return [...new Set(stdout.split("\0").filter(Boolean))];
  } catch (error) {
    if (signal.aborted) throw error;
    // Not a repository (or no git): the folder is walked instead.
    return undefined;
  }
}

const SKIPPED = new Set([".git", "node_modules"]);

async function walk(root: string, signal: AbortSignal): Promise<string[]> {
  const files: string[] = [];
  const folders = [""];
  while (folders.length > 0 && files.length <= MAX_FILES) {
    if (signal.aborted) throw new Error("Cancelled.");
    const folder = folders.shift()!;
    const entries = await readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const rel = folder ? `${folder}/${entry.name}` : entry.name;
      // Links aren't followed: they could lead out of the folder asked for.
      if (entry.isDirectory() && !SKIPPED.has(entry.name)) folders.push(rel);
      else if (entry.isFile()) files.push(rel);
    }
  }
  return files;
}

/** Whether a file matches a glob: one without a / matches the file's name in any folder. */
function matches(rel: string, pattern: string): boolean {
  const glob = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  return path.posix.matchesGlob(glob.includes("/") ? rel : path.posix.basename(rel), glob);
}

const absolute = (root: string, rel: string): string => (rel ? path.join(root, ...rel.split("/")) : root);

const tooMany = (root: string): string => `[Only the first ${MAX_FILES.toLocaleString("en-US")} files of ${root} were looked at. Search a folder inside it.]`;

// ── glob ────────────────────────────────────────────────────────────────────────────────────────────────────────

const globArgs = z.object({
  pattern: z.string().min(1).describe('Glob to match, e.g. "**/*.js", "src/**/*.ts", or "*.{ts,tsx}". One without a "/" matches file names in every folder.'),
  paths: pathsArg,
});

export function globTool(cwd: string): BuiltinTool<z.infer<typeof globArgs>> {
  return {
    name: "glob",
    description: "Find files by glob pattern. Gives their paths, one per line; files git ignores are left out.",
    parameters: globArgs,
    async run(args, context) {
      const roots = await searchRoots(args.paths, cwd, context);
      const found: string[] = [];
      const notes: string[] = [];
      for (const root of roots) {
        const listed = await listFiles(root, context.signal);
        if (listed.more) notes.push(tooMany(root));
        for (const rel of listed.files) {
          if (!matches(rel || path.basename(root), args.pattern)) continue;
          const file = absolute(root, rel);
          // git still lists a file deleted but not committed; a submodule is a folder.
          if ((await stat(file).catch(() => undefined))?.isFile()) found.push(file);
          if (found.length > MAX_RESULTS) break;
        }
      }
      const unique = [...new Set(found)];
      if (unique.length === 0) return ["No files matched.", ...notes].join("\n");
      const shown = unique.slice(0, MAX_RESULTS);
      if (unique.length > MAX_RESULTS) notes.push(`[Only the first ${MAX_RESULTS} files are shown. Use a narrower pattern.]`);
      return [...shown, ...notes].join("\n");
    },
  };
}

// ── grep ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** File types `type` takes (ripgrep's names for the common ones); another type is taken as an extension. */
const TYPES: Record<string, string[]> = {
  js: ["js", "jsx", "mjs", "cjs"],
  ts: ["ts", "tsx", "mts", "cts"],
  py: ["py", "pyi"],
  rust: ["rs"],
  go: ["go"],
  java: ["java"],
  kotlin: ["kt", "kts"],
  cs: ["cs", "csx"],
  csharp: ["cs", "csx"],
  c: ["c", "h"],
  cpp: ["cpp", "cc", "cxx", "hpp", "hh", "hxx", "h"],
  ruby: ["rb"],
  php: ["php"],
  swift: ["swift"],
  md: ["md", "markdown", "mdx"],
  markdown: ["md", "markdown", "mdx"],
  json: ["json", "jsonc"],
  yaml: ["yaml", "yml"],
  toml: ["toml"],
  xml: ["xml", "xaml", "csproj", "props", "targets"],
  html: ["html", "htm"],
  css: ["css", "scss", "sass", "less"],
  sh: ["sh", "bash", "zsh"],
  ps: ["ps1", "psm1", "psd1"],
  powershell: ["ps1", "psm1", "psd1"],
  sql: ["sql"],
};

function ofType(rel: string, type: string): boolean {
  const name = type.trim().toLowerCase().replace(/^\./, "");
  const wanted = TYPES[name === "tsx" ? "ts" : name === "jsx" ? "js" : name] ?? [name];
  const ext = path.posix.extname(rel).slice(1).toLowerCase();
  return wanted.includes(ext);
}

const grepArgs = z.object({
  pattern: z.string().min(1).describe("Regular expression to search for in file contents (JavaScript syntax)."),
  paths: pathsArg,
  output_mode: z
    .enum(["content", "files_with_matches", "count"])
    .optional()
    .describe("Output: matching lines (content, with context/line-number options), matching file paths (files_with_matches, default), or per-file counts (count)."),
  glob: z.string().optional().describe('File glob filter, e.g. "*.js" or "*.{ts,tsx}".'),
  type: z.string().optional().describe("File type filter, e.g. js, py, rust, go, or java; tsx/jsx normalize to ts/js."),
  "-i": z.boolean().optional().describe("Case-insensitive search."),
  "-A": z.number().int().min(0).optional().describe("Context lines after matches; requires content mode."),
  "-B": z.number().int().min(0).optional().describe("Context lines before matches; requires content mode."),
  "-C": z.number().int().min(0).optional().describe("Context lines around matches; requires content mode."),
  "-n": z.boolean().optional().describe('"-n": true adds line numbers; requires content mode.'),
  head_limit: z.number().int().min(1).optional().describe("Return first N results."),
  multiline: z.boolean().optional().describe("Allow cross-line patterns (`.` then matches line breaks too); default false."),
});

type GrepArgs = z.infer<typeof grepArgs>;

export function grepTool(cwd: string): BuiltinTool<GrepArgs> {
  return {
    name: "grep",
    description: "Search file contents with a regular expression. Files git ignores, binary files and files over 2 MB are left out.",
    parameters: grepArgs,
    async run(args, context) {
      let regex: RegExp;
      try {
        regex = new RegExp(args.pattern, `${args["-i"] ? "i" : ""}${args.multiline ? "gms" : ""}`);
      } catch (error) {
        throw new Error(`The pattern isn't a regular expression ARIA can read: ${message(error)}`, { cause: error });
      }
      const roots = await searchRoots(args.paths, cwd, context);
      const mode = args.output_mode ?? "files_with_matches";
      const limit = args.head_limit ?? MAX_RESULTS;
      const out: string[] = [];
      const notes: string[] = [];
      let more = false;
      search: for (const root of roots) {
        const listed = await listFiles(root, context.signal);
        if (listed.more) notes.push(tooMany(root));
        for (const rel of listed.files) {
          if (context.signal.aborted) throw new Error("Cancelled.");
          const name = rel || path.basename(root);
          if (args.glob && !matches(name, args.glob)) continue;
          if (args.type && !ofType(name, args.type)) continue;
          const file = absolute(root, rel);
          const lines = await searchable(file);
          if (!lines) continue;
          const hits = matchingLines(lines, regex, args.multiline === true);
          if (hits.length === 0) continue;
          const entries = mode === "files_with_matches" ? [file] : mode === "count" ? [`${file}:${hits.length}`] : contentLines(file, lines, hits, args);
          for (const entry of entries) {
            if (out.length >= limit) {
              more = true;
              break search;
            }
            out.push(entry);
          }
        }
      }
      if (out.length === 0) return ["No matches found.", ...notes].join("\n");
      if (more && args.head_limit === undefined) notes.push(`[Only the first ${MAX_RESULTS} results are shown. Narrow the search, or set head_limit.]`);
      return [...out, ...notes].join("\n");
    },
  };
}

/** A file's lines when it's one to search: a file (not a link), not too big and not binary. */
async function searchable(file: string): Promise<string[] | undefined> {
  const info = await lstat(file).catch(() => undefined);
  if (!info?.isFile() || info.size > MAX_SEARCHED_BYTES) return undefined;
  const bytes = await readFile(file).catch(() => undefined);
  if (!bytes || isBinary(bytes)) return undefined;
  return linesOf(textOf(bytes));
}

/** The 0-based lines a match is on, in order. A multiline match marks every line it spans. */
function matchingLines(lines: readonly string[], regex: RegExp, multiline: boolean): number[] {
  if (!multiline) return lines.flatMap((line, i) => (regex.test(line) ? [i] : []));
  const text = lines.join("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  /** The line the character at `index` is on: the last one starting at or before it. */
  const lineAt = (index: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= index) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  const hits = new Set<number>();
  regex.lastIndex = 0;
  for (let match = regex.exec(text); match; match = regex.exec(text)) {
    const first = lineAt(match.index);
    const last = lineAt(match.index + Math.max(match[0].length - 1, 0));
    for (let n = first; n <= last; n++) hits.add(n);
    if (match[0].length === 0) regex.lastIndex++;
  }
  return [...hits].sort((a, b) => a - b);
}

/**
 * Matching lines with their context, as ripgrep shows them: `path:line` for a match, `path-line` around it, and `--`
 * between groups of lines when there's context.
 */
function contentLines(file: string, lines: readonly string[], hits: readonly number[], args: GrepArgs): string[] {
  const before = args["-B"] ?? args["-C"] ?? 0;
  const after = args["-A"] ?? args["-C"] ?? 0;
  const hit = new Set(hits);
  const shown = new Set<number>();
  for (const n of hits) for (let i = Math.max(0, n - before); i <= Math.min(lines.length - 1, n + after); i++) shown.add(i);
  const out: string[] = [];
  let previous = -2;
  for (const n of [...shown].sort((a, b) => a - b)) {
    if ((before > 0 || after > 0) && previous >= 0 && n > previous + 1) out.push("--");
    const mark = hit.has(n) ? ":" : "-";
    const line = lines[n]!.length > MAX_LINE ? `${lines[n]!.slice(0, MAX_LINE)}…` : lines[n]!;
    out.push(args["-n"] ? `${file}${mark}${n + 1}${mark}${line}` : `${file}${mark}${line}`);
    previous = n;
  }
  return out;
}
