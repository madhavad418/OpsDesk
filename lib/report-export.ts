/** Branded report exports for the Analytics page — PDF and PowerPoint, both
 *  carrying the JSAN, Waymo and Spain marks, the project name and the period.
 *
 *  PDF uses pdf-lib (already a dependency for upload compression) rather than
 *  a screenshot library: the output is real text, so it stays selectable,
 *  searchable and a fraction of the size of a rasterised page.
 *
 *  Both builders are pure data-in/bytes-out — they take the already-computed
 *  analytics payload and never fetch anything but the logos, so the same
 *  numbers the page shows are the numbers that get exported. Browser-only. */

export interface ReportSection {
  title: string;
  /** Header row first, then body rows. Every row must be the same length. */
  rows: string[][];
  /** Optional one-line note printed under the table. */
  note?: string;
}

/** The Analytics page's charts, as data: a trend line or a set of bars. */
export interface ReportChart {
  title: string;
  kind: "line" | "bars";
  /** "%" fixes the scale at 0–100 and labels values as percentages. */
  unit?: "%";
  points: { label: string; value: number; color?: string }[];
}

export interface ReportPayload {
  projectName: string;
  subtitle: string;
  /** "1 Aug 2026 – 4 Sep 2026" */
  period: string;
  generatedAt: string;
  headline: { label: string; value: string; hint?: string }[];
  charts?: ReportChart[];
  sections: ReportSection[];
}

const DEFAULT_BAR = "#2a78d6";
const MAX_BARS = 10;
const fmtVal = (v: number, unit?: "%") => `${Number.isInteger(v) ? v : v.toFixed(1)}${unit ?? ""}`;
/** More than MAX_BARS bars: keep the biggest, in their original order. */
function topBars(points: ReportChart["points"]) {
  if (points.length <= MAX_BARS) return { shown: points, hidden: 0 };
  const keep = new Set([...points].sort((a, b) => b.value - a.value).slice(0, MAX_BARS));
  return { shown: points.filter((p) => keep.has(p)), hidden: points.length - MAX_BARS };
}

const BRAND = { r: 0.11, g: 0.31, b: 0.55 }; // JSAN navy
const INK = { r: 0.13, g: 0.13, b: 0.14 };
const MUTED = { r: 0.42, g: 0.44, b: 0.47 };

// ---- shared table rules -------------------------------------------------------

/** Figures, percentages, hours, times, "3 / 12" and the "—" placeholder. */
const NUMERIC = /^[\d.,%:/ hH+\-—–]+$/;

/** A column is numeric when every non-empty body cell looks like a figure —
 *  decided per column so the header and every cell below align the same way. */
function numericColumns(rows: string[][]): boolean[] {
  const cols = rows[0]?.length ?? 0;
  return Array.from({ length: cols }, (_, c) => {
    if (c === 0) return false;
    const cells = rows.slice(1).map((r) => String(r[c] ?? "").trim()).filter(Boolean);
    return cells.length > 0 && cells.every((t) => NUMERIC.test(t)) && cells.some((t) => /\d/.test(t));
  });
}

/** Summary rows ("Total", "Total active", …) print bold. */
const isTotalRow = (row: string[]) => /^total\b/i.test(String(row[0] ?? ""));

/** Natural width of each column from its longest cell, fitted to `avail`:
 *  spare room goes to the label column; if too wide, every column shrinks in
 *  proportion and cells are cut with "…" rather than overlapping. */
function fitColumns(rows: string[][], measure: (text: string, header: boolean) => number, avail: number, pad: number): number[] {
  const cols = rows[0]?.length ?? 0;
  const natural = Array.from({ length: cols }, (_, c) =>
    Math.max(...rows.map((r, ri) => measure(String(r[c] ?? ""), ri === 0))) + pad);
  const total = natural.reduce((a, b) => a + b, 0);
  if (total <= avail) { natural[0]! += avail - total; return natural; }
  return natural.map((w) => (w * avail) / total);
}

// ---- logos ----------------------------------------------------------------------

interface Mark { bytes: Uint8Array; aspect: number }
interface Marks { jsan: Mark | null; waymo: Mark | null; spain: Mark | null }

async function loadPng(url: string): Promise<Mark | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const v = new DataView(bytes.buffer);
    // PNG IHDR: width and height are big-endian uint32 at byte 16 and 20.
    const w = v.byteLength > 24 ? v.getUint32(16) : 0;
    const h = v.byteLength > 24 ? v.getUint32(20) : 0;
    return { bytes, aspect: w && h ? w / h : 1 };
  } catch {
    return null;
  }
}

/** The Waymo mark only exists as SVG, which neither pdf-lib nor older
 *  PowerPoint can embed — rasterise it to a crisp PNG in the browser. */
async function svgToPng(url: string, height = 220): Promise<Mark | null> {
  try {
    const svg = await (await fetch(url)).text();
    const vb = svg.match(/viewBox="([\d.\-\s]+)"/)?.[1]?.trim().split(/\s+/).map(Number);
    const aspect = vb && vb[2] && vb[3] ? vb[2] / vb[3] : 2;
    const width = Math.round(height * aspect);
    // Explicit size: an SVG with only a viewBox rasterises at 300x150 (or not at all in Firefox).
    const sized = svg.replace(/<svg\b/, `<svg width="${width}" height="${height}"`);
    const img = new Image();
    const src = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
    await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(new Error("svg")); img.src = src; });
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(src);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
    return blob ? { bytes: new Uint8Array(await blob.arrayBuffer()), aspect } : null;
  } catch {
    return null;
  }
}

/** A logo that fails to load must never block the export — it is just left out. */
async function loadMarks(): Promise<Marks> {
  const [jsan, waymo, spain] = await Promise.all([loadPng("/logo.png"), svgToPng("/waymo-mark.svg"), loadPng("/spain-flag.png")]);
  return { jsan, waymo, spain };
}

// ---- PDF --------------------------------------------------------------------------

export async function buildAnalyticsPdf(p: ReportPayload): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  doc.setTitle(`${p.projectName} — Analytics`);
  doc.setSubject(p.period);
  doc.setProducer("JSAN OpsDesk");

  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const body = await doc.embedFont(StandardFonts.Helvetica);
  type Font = typeof body;
  const marks = await loadMarks();
  const embed = async (m: Mark | null) => (m ? { img: await doc.embedPng(m.bytes).catch(() => null), aspect: m.aspect } : null);
  const jsan = await embed(marks.jsan), waymo = await embed(marks.waymo), spain = await embed(marks.spain);

  const W = 595.28, H = 841.89, M = 42; // A4 portrait
  const color = (c: { r: number; g: number; b: number }) => rgb(c.r, c.g, c.b);
  const fit = (text: string, font: Font, size: number, maxW: number) => {
    if (font.widthOfTextAtSize(text, size) <= maxW) return text;
    let t = text;
    while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > maxW) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };

  let page = doc.addPage([W, H]);
  let y = H - M;

  const header = () => {
    const top = H - M;
    // Left: JSAN mark + product name.
    let x = M;
    if (jsan?.img) { const h = 20; page.drawImage(jsan.img, { x, y: top - h, width: h * jsan.aspect, height: h }); x += h * jsan.aspect + 8; }
    page.drawText("JSAN OpsDesk", { x, y: top - 14, size: 10.5, font: bold, color: color(BRAND) });
    // Right: Waymo mark, Spain flag and "SPAIN", laid out right-to-left.
    let rx = W - M;
    const label = "SPAIN";
    rx -= bold.widthOfTextAtSize(label, 9);
    page.drawText(label, { x: rx, y: top - 14, size: 9, font: bold, color: color(INK) });
    if (spain?.img) { const h = 11; rx -= h * spain.aspect + 5; page.drawImage(spain.img, { x: rx, y: top - 15, width: h * spain.aspect, height: h }); }
    if (waymo?.img) {
      const h = 18; rx -= h * waymo.aspect + 12;
      page.drawImage(waymo.img, { x: rx, y: top - 19, width: h * waymo.aspect, height: h });
      page.drawLine({ start: { x: rx + h * waymo.aspect + 6, y: top - 20 }, end: { x: rx + h * waymo.aspect + 6, y: top - 2 }, thickness: 0.6, color: rgb(0.8, 0.82, 0.85) });
    }
    page.drawLine({ start: { x: M, y: top - 28 }, end: { x: W - M, y: top - 28 }, thickness: 0.7, color: rgb(0.85, 0.86, 0.88) });
    y = top - 48;
  };
  const newPage = () => { page = doc.addPage([W, H]); header(); };
  const room = (need: number) => { if (y - need < M + 22) { newPage(); return true; } return false; };

  header();

  // ---- title block ----------------------------------------------------------
  page.drawText(fit(p.projectName, bold, 20, W - M * 2), { x: M, y, size: 20, font: bold, color: color(INK) });
  y -= 20;
  page.drawText(p.subtitle, { x: M, y, size: 10, font: body, color: color(MUTED) });
  y -= 14;
  page.drawText(p.period, { x: M, y, size: 10, font: bold, color: color(BRAND) });
  y -= 24;

  // ---- headline tiles, three across ----------------------------------------
  const tileW = (W - M * 2 - 16) / 3, tileH = 52;
  for (let i = 0; i < p.headline.length; i++) {
    const col = i % 3;
    if (col === 0 && i > 0) y -= tileH + 8;
    if (col === 0) room(tileH + 8);
    const x = M + col * (tileW + 8);
    const t = p.headline[i]!;
    page.drawRectangle({ x, y: y - tileH, width: tileW, height: tileH, color: rgb(0.97, 0.975, 0.98), borderColor: rgb(0.88, 0.89, 0.91), borderWidth: 0.6 });
    page.drawText(fit(t.value, bold, 16, tileW - 16), { x: x + 8, y: y - 20, size: 16, font: bold, color: color(BRAND) });
    page.drawText(fit(t.label, bold, 7.5, tileW - 16), { x: x + 8, y: y - 33, size: 7.5, font: bold, color: color(INK) });
    if (t.hint) page.drawText(fit(t.hint, body, 7, tileW - 16), { x: x + 8, y: y - 44, size: 7, font: body, color: color(MUTED) });
  }
  y -= tileH + 22;

  // ---- charts: the page's trend line and bar breakdowns ---------------------
  const hexRgb = (h: string) => {
    const n = parseInt(h.replace("#", ""), 16);
    return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  };
  const GRID = rgb(0.9, 0.91, 0.93);

  const drawLineChart = (c: ReportChart, x: number, top: number, w: number, h: number) => {
    page.drawText(c.title, { x, y: top - 10, size: 10.5, font: bold, color: color(INK) });
    const plotX = x + 30, plotTop = top - 22, plotW = w - 34, plotH = h - 40;
    const max = c.unit === "%" ? 100 : Math.max(1, ...c.points.map((p) => p.value));
    for (const f of [0, 0.5, 1]) {
      const gy = plotTop - plotH + plotH * f;
      page.drawLine({ start: { x: plotX, y: gy }, end: { x: plotX + plotW, y: gy }, thickness: 0.5, color: GRID });
      const lbl = fmtVal(Math.round(max * f), c.unit);
      page.drawText(lbl, { x: plotX - 4 - body.widthOfTextAtSize(lbl, 7), y: gy - 2.5, size: 7, font: body, color: color(MUTED) });
    }
    const n = c.points.length;
    const px = (i: number) => (n === 1 ? plotW / 2 : (i * plotW) / (n - 1));
    const py = (v: number) => plotH - (Math.min(v, max) / max) * plotH; // SVG space: y grows down from plotTop
    if (n) {
      const line = c.points.map((p, i) => `${i ? "L" : "M"} ${px(i).toFixed(1)} ${py(p.value).toFixed(1)}`).join(" ");
      page.drawSvgPath(`${line} L ${px(n - 1).toFixed(1)} ${plotH} L ${px(0).toFixed(1)} ${plotH} Z`, { x: plotX, y: plotTop, color: hexRgb(DEFAULT_BAR), opacity: 0.12, borderWidth: 0 });
      page.drawSvgPath(line, { x: plotX, y: plotTop, borderColor: hexRgb(DEFAULT_BAR), borderWidth: 1.6 });
      // First, middle and last dates under the axis.
      for (const i of [...new Set([0, Math.floor((n - 1) / 2), n - 1])]) {
        const lbl = c.points[i]!.label;
        const lw = body.widthOfTextAtSize(lbl, 7);
        page.drawText(lbl, { x: Math.min(Math.max(plotX + px(i) - lw / 2, plotX), plotX + plotW - lw), y: plotTop - plotH - 11, size: 7, font: body, color: color(MUTED) });
      }
    }
  };

  const drawBarChart = (c: ReportChart, x: number, top: number, w: number, h: number) => {
    page.drawText(fit(c.title, bold, 10.5, w), { x, y: top - 10, size: 10.5, font: bold, color: color(INK) });
    const { shown, hidden } = topBars(c.points);
    const labelW = w * 0.36, valueW = 34;
    const barX = x + labelW + 4, barMax = w - labelW - valueW - 8;
    const rowH = Math.min(16, (h - 26) / Math.max(shown.length, 1));
    const max = c.unit === "%" ? 100 : Math.max(1, ...shown.map((p) => p.value));
    shown.forEach((p, i) => {
      const ry = top - 22 - rowH * (i + 1);
      page.drawText(fit(p.label, body, 7.5, labelW), { x, y: ry + rowH * 0.3, size: 7.5, font: body, color: color(INK) });
      const bw = Math.max(p.value > 0 ? 1.5 : 0, (Math.min(p.value, max) / max) * barMax);
      page.drawRectangle({ x: barX, y: ry + rowH * 0.18, width: barMax, height: rowH * 0.64, color: rgb(0.955, 0.96, 0.968) });
      if (bw) page.drawRectangle({ x: barX, y: ry + rowH * 0.18, width: bw, height: rowH * 0.64, color: hexRgb(p.color ?? DEFAULT_BAR) });
      page.drawText(fmtVal(p.value, c.unit), { x: barX + barMax + 6, y: ry + rowH * 0.3, size: 7.5, font: bold, color: color(INK) });
    });
    if (hidden) page.drawText(`+${hidden} more (smallest)`, { x, y: top - 22 - rowH * shown.length - 10, size: 7, font: body, color: color(MUTED) });
  };

  const charts = (p.charts ?? []).filter((c) => c.points.length);
  if (charts.length) {
    const CH = 150, GAP = 16, half = (W - M * 2 - GAP) / 2;
    const lines = charts.filter((c) => c.kind === "line");
    const bars = charts.filter((c) => c.kind === "bars");
    for (const c of lines) {
      room(CH + 10);
      page.drawRectangle({ x: M, y: y - CH, width: W - M * 2, height: CH, borderColor: rgb(0.9, 0.91, 0.93), borderWidth: 0.6 });
      drawLineChart(c, M + 10, y - 8, W - M * 2 - 20, CH - 8);
      y -= CH + GAP;
    }
    for (let i = 0; i < bars.length; i += 2) {
      room(CH + 10);
      [bars[i], bars[i + 1]].forEach((c, k) => {
        if (!c) return;
        const x = M + k * (half + GAP);
        page.drawRectangle({ x, y: y - CH, width: half, height: CH, borderColor: rgb(0.9, 0.91, 0.93), borderWidth: 0.6 });
        drawBarChart(c, x + 10, y - 8, half - 20, CH - 8);
      });
      y -= CH + GAP;
    }
    y -= 6;
  }

  // ---- sections -------------------------------------------------------------
  const ROW_H = 16, PAD = 6;
  for (const s of p.sections) {
    const head = s.rows[0];
    if (!head?.length) continue;
    room(ROW_H * 3 + 18);
    page.drawText(s.title, { x: M, y, size: 12, font: bold, color: color(INK) });
    y -= 18;

    const numeric = numericColumns(s.rows);
    const sizeOf = (header: boolean) => (header ? 7.5 : 8);
    const widths = fitColumns(s.rows, (t, h) => (h ? bold : body).widthOfTextAtSize(t, sizeOf(h)), W - M * 2, PAD * 2);
    const xs = widths.map((_, c) => M + widths.slice(0, c).reduce((a, b) => a + b, 0));

    const drawRow = (row: string[], kind: "header" | "body" | "total", zebra: boolean) => {
      if (kind === "header") page.drawRectangle({ x: M, y: y - 4, width: W - M * 2, height: ROW_H, color: rgb(0.11, 0.31, 0.55) });
      else if (zebra) page.drawRectangle({ x: M, y: y - 4, width: W - M * 2, height: ROW_H, color: rgb(0.965, 0.97, 0.978) });
      if (kind === "total") page.drawLine({ start: { x: M, y: y + ROW_H - 4 }, end: { x: W - M, y: y + ROW_H - 4 }, thickness: 0.8, color: rgb(0.6, 0.63, 0.67) });
      row.forEach((cell, ci) => {
        const font = kind === "body" ? body : bold;
        const size = sizeOf(kind === "header");
        const text = fit(String(cell ?? ""), font, size, widths[ci]! - PAD * 2);
        const w = font.widthOfTextAtSize(text, size);
        const x = numeric[ci] ? xs[ci]! + widths[ci]! - PAD - w : xs[ci]! + PAD;
        page.drawText(text, { x, y: y + 1, size, font, color: kind === "header" ? rgb(1, 1, 1) : color(INK) });
      });
      y -= ROW_H;
    };

    drawRow(head, "header", false);
    s.rows.slice(1).forEach((row, ri) => {
      // A table that runs onto the next page repeats its header row.
      if (room(ROW_H)) drawRow(head, "header", false);
      drawRow(row, isTotalRow(row) ? "total" : "body", ri % 2 === 1);
    });
    page.drawLine({ start: { x: M, y: y + ROW_H - 4 }, end: { x: W - M, y: y + ROW_H - 4 }, thickness: 0.5, color: rgb(0.85, 0.86, 0.88) });
    if (s.note) {
      room(14);
      y -= 2;
      page.drawText(fit(s.note, body, 7.5, W - M * 2), { x: M, y, size: 7.5, font: body, color: color(MUTED) });
      y -= 10;
    }
    y -= 16;
  }

  // ---- footer on every page -------------------------------------------------
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    const label = `${i + 1} / ${pages.length}`;
    pg.drawText(label, { x: W - M - body.widthOfTextAtSize(label, 8), y: M - 14, size: 8, font: body, color: color(MUTED) });
    pg.drawText(fit(`${p.projectName} · ${p.period} · Generated ${p.generatedAt}`, body, 8, W - M * 2 - 40), { x: M, y: M - 14, size: 8, font: body, color: color(MUTED) });
  });

  return new Blob([new Uint8Array(await doc.save())], { type: "application/pdf" });
}

// ---- PowerPoint -------------------------------------------------------------------

export async function buildAnalyticsPptx(p: ReportPayload): Promise<Blob> {
  const PptxGenJS = (await import("pptxgenjs")).default;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9"; // 10" x 5.625"
  pptx.author = "JSAN OpsDesk";
  pptx.company = "JSAN Consulting";
  pptx.title = `${p.projectName} — Analytics`;

  const NAVY = "1C4F8C";
  const INK_HEX = "222223";
  const GREY = "8A8F96";
  const marks = await loadMarks();
  const data = (m: Mark | null) => (m ? `data:image/png;base64,${bytesToBase64(m.bytes)}` : null);
  const jsan = data(marks.jsan), waymo = data(marks.waymo), spain = data(marks.spain);
  const aspect = { jsan: marks.jsan?.aspect ?? 1, waymo: marks.waymo?.aspect ?? 2, spain: marks.spain?.aspect ?? 1.5 };
  type Slide = ReturnType<typeof pptx.addSlide>;

  /** Waymo | flag SPAIN, right-aligned so it ends at `right`. */
  const clientMarks = (slide: Slide, right: number, y: number, h: number) => {
    let x = right;
    const labelW = 0.55;
    x -= labelW;
    slide.addText("SPAIN", { x, y, w: labelW, h, fontSize: h > 0.35 ? 13 : 10, bold: true, color: INK_HEX, valign: "middle", margin: 0 });
    if (spain) { const fh = h * 0.6, fw = fh * aspect.spain; x -= fw + 0.08; slide.addImage({ data: spain, x, y: y + (h - fh) / 2, w: fw, h: fh }); }
    if (waymo) {
      const ww = h * aspect.waymo; x -= ww + 0.18;
      slide.addImage({ data: waymo, x, y, w: ww, h });
      slide.addShape(pptx.ShapeType.line, { x: x + ww + 0.09, y: y + 0.03, w: 0, h: h - 0.06, line: { color: "D0D4DA", width: 0.75 } });
    }
  };

  /** Every content slide: JSAN left, title, Waymo | Spain right, footer. */
  const chrome = (slide: Slide, title: string) => {
    const lh = 0.3;
    if (jsan) slide.addImage({ data: jsan, x: 0.35, y: 0.22, w: lh * aspect.jsan, h: lh });
    slide.addText(title, { x: jsan ? 0.35 + lh * aspect.jsan + 0.2 : 0.35, y: 0.17, w: 5.6, h: 0.42, fontSize: 18, bold: true, color: INK_HEX, valign: "middle", margin: 0 });
    clientMarks(slide, 9.65, 0.2, 0.34);
    slide.addShape(pptx.ShapeType.line, { x: 0.35, y: 0.72, w: 9.3, h: 0, line: { color: "D9DCE0", width: 0.75 } });
    slide.addText(`${p.projectName} · ${p.period} · Generated ${p.generatedAt}`, { x: 0.35, y: 5.3, w: 9.3, h: 0.22, fontSize: 8, color: GREY, margin: 0 });
  };

  // ---- title slide ----------------------------------------------------------
  const cover = pptx.addSlide();
  cover.background = { color: NAVY };
  // A white strip so all three marks read on the navy cover.
  cover.addShape(pptx.ShapeType.roundRect, { x: 0.5, y: 0.4, w: 9, h: 0.9, fill: { color: "FFFFFF" }, line: { color: "FFFFFF" }, rectRadius: 0.08 });
  if (jsan) cover.addImage({ data: jsan, x: 0.75, y: 0.6, w: 0.5 * aspect.jsan, h: 0.5 });
  cover.addText("JSAN OpsDesk", { x: 0.75 + 0.5 * aspect.jsan + 0.2, y: 0.6, w: 3, h: 0.5, fontSize: 15, bold: true, color: NAVY, valign: "middle", margin: 0 });
  clientMarks(cover, 9.25, 0.6, 0.5);
  cover.addText(p.projectName, { x: 0.5, y: 1.9, w: 9, h: 0.9, fontSize: 40, bold: true, color: "FFFFFF" });
  cover.addText(p.subtitle, { x: 0.5, y: 2.8, w: 9, h: 0.4, fontSize: 15, color: "C8D8EC" });
  cover.addText(p.period, { x: 0.5, y: 3.3, w: 9, h: 0.4, fontSize: 15, bold: true, color: "FFFFFF" });
  cover.addText(`Generated ${p.generatedAt}`, { x: 0.5, y: 4.9, w: 9, h: 0.3, fontSize: 10, color: "9FB6D4" });

  // ---- headline slide -------------------------------------------------------
  const kpi = pptx.addSlide();
  chrome(kpi, "At a glance");
  p.headline.slice(0, 6).forEach((h, i) => {
    const x = 0.35 + (i % 3) * 3.15;
    const yy = 1.0 + Math.floor(i / 3) * 2.0;
    kpi.addShape(pptx.ShapeType.roundRect, { x, y: yy, w: 2.95, h: 1.75, fill: { color: "F5F7FA" }, line: { color: "E1E5EA", width: 0.75 }, rectRadius: 0.08 });
    kpi.addText(h.value, { x: x + 0.2, y: yy + 0.18, w: 2.55, h: 0.65, fontSize: 30, bold: true, color: NAVY, margin: 0, fit: "shrink" });
    kpi.addText(h.label, { x: x + 0.2, y: yy + 0.9, w: 2.55, h: 0.35, fontSize: 12, bold: true, color: INK_HEX, margin: 0, fit: "shrink" });
    if (h.hint) kpi.addText(h.hint, { x: x + 0.2, y: yy + 1.25, w: 2.55, h: 0.3, fontSize: 9, color: GREY, margin: 0, fit: "shrink" });
  });

  // ---- charts: native PowerPoint charts, so they stay editable --------------
  const hex = (c?: string) => (c ?? DEFAULT_BAR).replace("#", "").toUpperCase();
  const charts = (p.charts ?? []).filter((c) => c.points.length);
  for (const c of charts.filter((x) => x.kind === "line")) {
    const slide = pptx.addSlide();
    chrome(slide, c.title);
    slide.addChart(pptx.ChartType.line, [{ name: c.title, labels: c.points.map((x) => x.label), values: c.points.map((x) => x.value) }], {
      x: 0.35, y: 0.9, w: 9.3, h: 4.25, chartColors: [hex()], lineSize: 2, lineDataSymbol: "circle", lineDataSymbolSize: 4,
      showLegend: false, catAxisLabelFontSize: 9, valAxisLabelFontSize: 9, catAxisLabelColor: GREY, valAxisLabelColor: GREY,
      ...(c.unit === "%" ? { valAxisMinVal: 0, valAxisMaxVal: 100, valAxisLabelFormatCode: '0"%"' } : {}),
      valGridLine: { color: "E6E8EC", size: 0.5 }, catGridLine: { style: "none" },
    });
  }
  const barCharts = charts.filter((x) => x.kind === "bars");
  for (let i = 0; i < barCharts.length; i += 2) {
    const slide = pptx.addSlide();
    chrome(slide, barCharts.length > 2 ? `Breakdowns (${i / 2 + 1}/${Math.ceil(barCharts.length / 2)})` : "Breakdowns");
    [barCharts[i], barCharts[i + 1]].forEach((c, k) => {
      if (!c) return;
      // Horizontal bar charts draw the first category at the bottom — reverse so the list reads top-down like the page.
      const shown = [...topBars(c.points).shown].reverse();
      const colors = shown.map((x) => hex(x.color));
      slide.addChart(pptx.ChartType.bar, [{ name: c.title, labels: shown.map((x) => x.label), values: shown.map((x) => x.value) }], {
        x: 0.35 + k * 4.75, y: 0.9, w: 4.55, h: 4.25, barDir: "bar", barGapWidthPct: 55,
        // One colour per bar (status/category colours from the page); a single colour colours the series.
        chartColors: new Set(colors).size > 1 ? colors : [colors[0] ?? hex()],
        showTitle: true, title: c.title, titleFontSize: 12, titleColor: INK_HEX, showLegend: false,
        showValue: true, dataLabelFontSize: 9, dataLabelColor: INK_HEX, ...(c.unit === "%" ? { dataLabelFormatCode: '0"%"', valAxisMaxVal: 100 } : {}),
        catAxisLabelFontSize: 9, catAxisLabelColor: INK_HEX,
        valAxisHidden: true, valAxisMinVal: 0, valGridLine: { style: "none" },
      });
    });
  }

  // ---- one slide per section, paging long tables ---------------------------
  const ROWS_PER_SLIDE = 11;
  for (const s of p.sections) {
    const head = s.rows[0];
    if (!head?.length) continue;
    const numeric = numericColumns(s.rows);
    const fontSize = head.length >= 7 ? 9 : 10;
    // Rough text width in inches (Calibri ≈ 0.52 em per character) → column widths that fit their content.
    const colW = fitColumns(s.rows, (t, header) => t.length * fontSize * (header ? 0.58 : 0.52) / 72, 9.3, 0.25);
    const bodyRows = s.rows.slice(1);
    const pages = Math.max(1, Math.ceil(bodyRows.length / ROWS_PER_SLIDE));
    for (let pg = 0; pg < pages; pg++) {
      const slide = pptx.addSlide();
      chrome(slide, pages > 1 ? `${s.title} (${pg + 1}/${pages})` : s.title);
      const chunk = bodyRows.slice(pg * ROWS_PER_SLIDE, (pg + 1) * ROWS_PER_SLIDE);
      const align = (ci: number) => (numeric[ci] ? "right" : "left") as "left" | "right";
      slide.addTable(
        [
          head.map((c, ci) => ({ text: c, options: { bold: true, color: "FFFFFF", fill: { color: NAVY }, align: align(ci) } })),
          ...chunk.map((r, ri) => {
            const total = isTotalRow(r);
            return r.map((c, ci) => ({
              text: String(c ?? ""),
              options: {
                align: align(ci), bold: total,
                fill: { color: total ? "E8EDF4" : ri % 2 ? "F7F8FA" : "FFFFFF" },
              },
            }));
          }),
        ],
        {
          x: 0.35, y: 0.9, w: 9.3, colW, fontSize, color: INK_HEX, valign: "middle", rowH: 0.32,
          border: { type: "solid", color: "E1E5EA", pt: 0.5 }, margin: [0.03, 0.08, 0.03, 0.08],
        }
      );
      if (s.note && pg === pages - 1) {
        slide.addText(s.note, { x: 0.35, y: 4.95, w: 9.3, h: 0.3, fontSize: 8.5, color: GREY, margin: 0 });
      }
    }
  }

  // pptxgenjs hands back a generic application/zip blob; re-wrap it with the
  // real Office MIME so the OS and browser recognise the file on download.
  const out = (await pptx.write({ outputType: "blob" })) as Blob;
  return new Blob([out], {
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
}

/** Chunked so a large logo can't blow the argument limit of String.fromCharCode. */
function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked on the next tick — revoking synchronously cancels the download in
  // some browsers before it has started.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
