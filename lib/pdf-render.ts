/** PDF support for the AI uploader: text extraction for normal PDFs,
 *  rasterisation for scans.
 *
 *  Real-world PDFs (DGT reports, lab results) are Flate-compressed and
 *  sometimes encrypted, so nothing about their text is visible in the raw
 *  bytes — a byte-sniff for "Tj" operators said every one of them was a
 *  scan, they got rasterised without fonts, and the model was shown a blank
 *  form. pdfjs reads them fine; ask it, don't guess.
 *
 *  Scans (no text layer) are rasterised to JPEG and sent as images. JPEG,
 *  not PNG — ~7x smaller at the same DPI, and the free vision endpoints
 *  rate-limit on payload size. */

import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const RENDER_DPI = 150; // legible for 8-10pt body text without bloating payload
// @napi-rs/canvas grades JPEG 0-100, NOT 0-1 like the browser's toBlob. This
// read 0.8 for a while, i.e. quality 0.8%: every scanned page reached the
// vision model as a 12 KB smear, which is why names and dates "couldn't be
// read". Verified against toBuffer: 0.8 -> 12 KB/page, 80 -> 672 KB/page.
const JPEG_QUALITY = 80;
const MAX_PAGES = 8; // bounds payload + runtime; reports rarely need more
/** Fewer letters than this across the document = no usable text layer. */
const MIN_TEXT_LETTERS = 40;

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type PdfDoc = Awaited<ReturnType<PdfJs["getDocument"]>["promise"]>;

/** pdfjs wants its asset dirs as forward-slash paths with a trailing "/",
 *  even on Windows; file:// URLs and backslashes both fail to load. */
function assetDir(pkgDir: string, sub: string): string {
  return path.join(pkgDir, sub).replace(/\\/g, "/") + "/";
}

/** Opens a PDF with pdfjs configured for Node/serverless: in-process worker,
 *  and the bundled standard fonts + wasm decoders located by path.
 *  next.config's outputFileTracingIncludes ships those directories with the
 *  lambda. */
async function openPdf(buffer: Buffer): Promise<{ doc: PdfDoc; destroy: () => Promise<void> }> {
  // The legacy build is the one that runs under Node without a DOM.
  const pdfjs: PdfJs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let pkgDir: string | undefined;
  try {
    const req = createRequire(import.meta.url);
    pkgDir = path.dirname(req.resolve("pdfjs-dist/package.json"));
    // pdfjs dynamic-imports this; a file:// URL works on Linux and Windows,
    // a bare "C:\..." path does not.
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(req.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs")).href;
  } catch {
    // Resolution can fail in some bundling modes; pdfjs then falls back to
    // its in-process path and its built-in font substitutes.
  }
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: false,
    disableFontFace: true, // everything runs in one process — no separate worker thread
    ...(pkgDir
      ? {
          standardFontDataUrl: assetDir(pkgDir, "standard_fonts"),
          wasmUrl: assetDir(pkgDir, "wasm"),
        }
      : {}),
  });
  const doc = await task.promise;
  return { doc, destroy: () => task.destroy() };
}

/** All text on the first MAX_PAGES pages, page-marked. Empty string when
 *  the document has no real text layer (a scan). Throws only if pdfjs can't
 *  open the file at all — callers fall back to the remote parser then. */
export async function extractPdfText(buffer: Buffer): Promise<{ text: string; pages: number }> {
  const { doc, destroy } = await openPdf(buffer);
  try {
    const count = Math.min(doc.numPages, MAX_PAGES);
    const parts: string[] = [];
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (text) parts.push(`--- page ${n} ---\n${text}`);
    }
    const text = parts.join("\n");
    const letters = (text.match(/\p{L}/gu) ?? []).length;
    return { text: letters >= MIN_TEXT_LETTERS ? text : "", pages: doc.numPages };
  } finally {
    await destroy();
  }
}

export interface RenderedPage {
  jpeg: Buffer;
  page: number;
}

/** Rasterises up to MAX_PAGES pages to JPEG. Throws if pdfjs/canvas can't
 *  load — callers fall back to the text engine rather than failing the job. */
export async function renderPdfToImages(buffer: Buffer): Promise<RenderedPage[]> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { doc, destroy } = await openPdf(buffer);
  try {
    const pages: RenderedPage[] = [];
    const count = Math.min(doc.numPages, MAX_PAGES);
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: RENDER_DPI / 72 });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      // Scans are often transparent-backed; paint white so text stays legible.
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport,
        canvas: canvas as unknown as HTMLCanvasElement,
      }).promise;
      pages.push({ jpeg: canvas.toBuffer("image/jpeg", JPEG_QUALITY), page: n });
    }
    return pages;
  } finally {
    await destroy();
  }
}

export const PDF_RENDER_MAX_PAGES = MAX_PAGES;
