#!/usr/bin/env node
/**
 * Builds ARIA-manual.pdf from the Markdown chapters in this folder:
 *
 *   node docs/manual/build-pdf.mjs
 *
 * Two packages that are not in the project's dependencies are needed, and a Chromium. Install the packages with
 *
 *   npm install --no-save markdown-it pdf-lib
 *
 * Chromium comes from Playwright (`npx playwright install chromium`), or from the file named in ARIA_CHROMIUM.
 *
 * How it works: each chapter's first page is found by printing the manual up to that chapter and counting pages, so the page
 * numbers on the contents page are the pages the chapters really start on. The whole manual is then printed once more, with its
 * bookmarks and links, and every page after the cover gets a header and a page number.
 */
import { createRequire } from "node:module";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const MarkdownIt = require("markdown-it");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const { chromium } = require("playwright");

const here = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(here, "ARIA-manual.pdf");
/** Where links to files outside this folder (SECURITY.md, docs/trackers.md, …) go. */
const sourceOnGitHub = "https://github.com/RobbieDemaegdt/aria/blob/preview/";
const MM = 72 / 25.4; // PDF points per millimetre

const chapterFile = /^\d{2}-[\w-]+\.md$/;
const chapters = readdirSync(here).filter((file) => chapterFile.test(file)).sort();
const parts = [
  { id: "top", file: "README.md", label: "Start here" },
  ...chapters.map((file) => ({ id: `ch-${file.slice(0, 2)}`, file })),
];

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });

/** Where a link of the Markdown goes: a chapter, the start page, or the file on GitHub. */
function linkTarget(href) {
  if (href.startsWith("#") || /^(https?:|mailto:)/.test(href)) return href;
  const [file, anchor] = href.split("#");
  if (file === "README.md") return "#top";
  if (chapterFile.test(file)) return `#ch-${file.slice(0, 2)}`;
  const repoPath = path.posix.normalize(path.posix.join("docs/manual", file));
  return sourceOnGitHub + repoPath + (anchor ? `#${anchor}` : "");
}

/** An image of this folder, embedded, so that the HTML is self-contained. */
function imageData(src) {
  const type = path.extname(src).slice(1).toLowerCase();
  const bytes = readFileSync(path.resolve(here, src));
  return `data:image/${type === "jpg" ? "jpeg" : type};base64,${bytes.toString("base64")}`;
}

function render(part) {
  const source = readFileSync(path.join(here, part.file), "utf8");
  const html = md
    .render(source)
    .replace(/ href="([^"]+)"/g, (_, href) => ` href="${linkTarget(href)}"`)
    .replace(/ src="([^"]+)"/g, (_, src) => ` src="${imageData(src)}"`);
  const title = /^#\s+(.+?)\s*$/m.exec(source)?.[1] ?? part.file;
  return { html, label: part.label ?? title };
}

const CSS = `
@page { size: A4; margin: 24mm 20mm 22mm; }
html { font-family: "Liberation Sans", Arial, "DejaVu Sans", sans-serif; font-size: 10pt; line-height: 1.5; color: #1c2430; }
body { margin: 0; }
h1 { font-size: 19pt; line-height: 1.2; color: #12305e; margin: 0 0 12pt; padding-bottom: 6pt; border-bottom: 1.6pt solid #2f6fdb; break-after: avoid; }
h2 { font-size: 13.5pt; color: #12305e; margin: 16pt 0 6pt; break-after: avoid; }
h3 { font-size: 11pt; color: #1e3d6f; margin: 12pt 0 4pt; break-after: avoid; }
h4 { font-size: 10pt; color: #1e3d6f; margin: 10pt 0 3pt; break-after: avoid; }
p { margin: 0 0 7pt; orphans: 3; widows: 3; }
ul, ol { margin: 0 0 8pt; padding-left: 16pt; }
li { margin: 0 0 3pt; }
a { color: #1b5ac2; text-decoration: none; }
strong { color: #111a27; }
code { font-family: "Liberation Mono", "DejaVu Sans Mono", monospace; font-size: 8.6pt; background: #eef2f8; border-radius: 2pt; padding: 0 2pt; overflow-wrap: anywhere; }
pre { background: #f4f7fb; border: 0.6pt solid #d5deec; border-left: 2.5pt solid #2f6fdb; border-radius: 2pt; padding: 6pt 8pt; margin: 4pt 0 9pt; white-space: pre-wrap; overflow-wrap: anywhere; break-inside: avoid; }
pre code { background: none; padding: 0; font-size: 8.5pt; }
table { width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; font-size: 8.7pt; line-height: 1.4; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 0.6pt solid #cfd8e8; padding: 3.5pt 5pt; vertical-align: top; text-align: left; }
th { background: #e6edf9; color: #12305e; font-weight: 700; }
tbody tr:nth-child(even) td { background: #f9fbfd; }
blockquote { margin: 6pt 0 9pt; padding: 5pt 9pt; background: #f1f6ff; border-left: 2.5pt solid #2f6fdb; color: #26313f; }
blockquote p { margin: 0; }
hr { border: 0; border-top: 0.6pt solid #d5deec; margin: 10pt 0; }
p:has(> img) { text-align: center; margin: 8pt 0 2pt; break-inside: avoid; }
img { max-width: 100%; border: 0.6pt solid #d5deec; }
p:has(> img) + p { text-align: center; font-size: 8.6pt; color: #5a6578; margin: 0 0 10pt; }
section.brk { break-before: page; }
section > :last-child { margin-bottom: 0 !important; }
.cover { break-after: page; height: 240mm; overflow: hidden; }
.cover .band { background: #12305e; color: #ffffff; padding: 20mm 16mm 16mm; border-radius: 3pt; margin-bottom: 12mm; }
.cover .kicker { font-size: 9pt; letter-spacing: 0.16em; text-transform: uppercase; opacity: 0.85; }
.cover .title { font-size: 50pt; font-weight: 700; line-height: 1; margin: 6pt 0 4pt; }
.cover .sub { font-size: 15pt; line-height: 1.3; }
.cover .lead { font-size: 11pt; }
.cover .meta { font-size: 9pt; color: #5a6578; margin-top: 14pt; }
.toc { break-after: page; }
.toc ol { list-style: none; margin: 10pt 0 0; padding: 0; }
.toc li { margin: 0; }
.toc a { display: flex; align-items: baseline; gap: 5pt; color: #1c2430; padding: 5pt 0; }
.toc .leader { flex: 1; border-bottom: 1pt dotted #9aa8c2; transform: translateY(-2.5pt); }
.toc .pg { font-weight: 700; color: #12305e; min-width: 2.2em; text-align: right; font-variant-numeric: tabular-nums; }
`;

function cover(built) {
  return `<section id="cover" class="cover">
  <div class="band">
    <div class="kicker">User manual</div>
    <div class="title">ARIA</div>
    <div class="sub">How to use ARIA, from the first install to every setting</div>
  </div>
  <p class="lead">This manual is for people who have never used ARIA. It covers the whole program: the desktop app on Windows and Linux,
  ARIA on a Linux server, phones and other computers, and every page of Customize. It describes the preview line, the 0.7
  pre-releases. Features that exist only in ARIA Preview are marked <em>Preview only</em>.</p>
  <p>Start with chapters 1 and 2, then go to the chapter you need. The contents page links to every chapter, the settings
  reference lists every setting with its default, and the glossary explains each term.</p>
  <p class="meta">Built from the preview branch of the ARIA repository on ${built}. The screenshots show ARIA's demo, so the projects
  and names on them are made up.</p>
</section>`;
}

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function contents(starts, labels) {
  const rows = parts
    .map((part, i) => `<li><a href="#${part.id}"><span class="label">${escape(labels[i])}</span><span class="leader"></span><span class="pg">${starts[i]}</span></a></li>`)
    .join("\n");
  return `<section id="contents" class="toc"><h1>Contents</h1><ol>\n${rows}\n</ol></section>`;
}

const section = (part, html, breakBefore) => `<section id="${part.id}"${breakBefore ? ' class="brk"' : ""}>${html}</section>`;
const document_ = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>ARIA manual</title><style>${CSS}</style></head><body>${body}</body></html>`;
/** Characters the standard PDF font can draw. */
const plain = (text) => text.replace(/[^\x20-\x7e]/g, "?");

const browser = await chromium.launch(process.env.ARIA_CHROMIUM ? { executablePath: process.env.ARIA_CHROMIUM } : {});
const scratch = mkdtempSync(path.join(tmpdir(), "aria-manual-"));
let written = 0;

try {
  const page = await browser.newPage();
  const print = async (html, options = {}) => {
    const file = path.join(scratch, `part-${written++}.html`);
    writeFileSync(file, html);
    await page.goto(pathToFileURL(file).href, { waitUntil: "load" });
    return page.pdf({ printBackground: true, preferCSSPageSize: true, ...options });
  };
  const countPages = async (html) => (await PDFDocument.load(await print(html))).getPageCount();

  const built = new Date().toISOString().slice(0, 10);
  const rendered = parts.map((part) => ({ part, ...render(part) }));
  const labels = rendered.map((r) => r.label);

  // Pass 1: the page each part starts on. A part is counted in a document that holds everything before it: the lines of a
  // part can break differently when it is printed alone, and the manual is the one that has to match.
  const coverPages = await countPages(document_(cover(built)));
  const before = [cover(built), contents(parts.map(() => 0), labels)];
  let pages = await countPages(document_(before.join("\n")));
  if (pages - coverPages !== 1) throw new Error("The contents page should take exactly one page.");
  const starts = [];
  for (const { part, html } of rendered) {
    starts.push(pages + 1);
    before.push(section(part, html, true));
    pages = await countPages(document_(before.join("\n")));
  }
  const total = pages;

  // Pass 2: the whole manual, with its bookmarks and links.
  const body = [cover(built), contents(starts, labels), ...rendered.map(({ part, html }) => section(part, html, true))].join("\n");
  const pdf = await PDFDocument.load(await print(document_(body), { outline: true, tagged: true }));
  if (pdf.getPageCount() !== total) throw new Error(`Expected ${total} pages, the manual has ${pdf.getPageCount()}.`);

  // Headers and page numbers: every page after the cover.
  const ranges = [
    { from: coverPages + 1, label: "Contents" },
    ...rendered.map((r, i) => ({ from: starts[i], label: r.label })),
  ];
  const labelOf = (pageNumber) => ranges.filter((range) => range.from <= pageNumber).at(-1).label;
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const grey = rgb(0.34, 0.38, 0.45);
  pdf.getPages().forEach((p, index) => {
    const number = index + 1;
    if (number === 1) return;
    const { width, height } = p.getSize();
    const left = 20 * MM;
    const right = width - 20 * MM;
    const headY = height - 12 * MM;
    p.drawText("ARIA manual", { x: left, y: headY, size: 8, font, color: grey });
    const label = plain(labelOf(number));
    p.drawText(label, { x: right - font.widthOfTextAtSize(label, 8), y: headY, size: 8, font, color: grey });
    p.drawLine({ start: { x: left, y: headY - 3 * MM }, end: { x: right, y: headY - 3 * MM }, thickness: 0.4, color: rgb(0.78, 0.82, 0.88) });
    const footer = `Page ${number} of ${total}`;
    p.drawText(footer, { x: (width - font.widthOfTextAtSize(footer, 8)) / 2, y: 10 * MM, size: 8, font, color: grey });
  });

  pdf.setTitle("ARIA manual");
  pdf.setAuthor("ARIA project");
  pdf.setSubject("How to use ARIA, for people who have never used it");
  pdf.setKeywords(["ARIA", "manual", "user guide"]);
  pdf.setCreator("docs/manual/build-pdf.mjs");

  writeFileSync(output, await pdf.save());
  console.log(`Wrote ${path.relative(process.cwd(), output)}: ${total} pages.`);
  parts.forEach((part, i) => console.log(`  page ${String(starts[i]).padStart(3)}  ${labels[i]}`));
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
