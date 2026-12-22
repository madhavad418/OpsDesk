"use client";

/** Client-side down-sizing for oversized uploads.
 *
 *  A 30 MB BGV scan is a stack of photographs in a PDF wrapper, so the only
 *  thing that shrinks it by an order of magnitude is re-encoding the pixels.
 *  We rasterise here, in the browser, rather than server-side: the 33-file
 *  batches this page is built for would otherwise spend minutes pushing
 *  hundreds of megabytes up an office connection before anything is read.
 *
 *  PDFs are rebuilt page-for-page so one document stays one file — and
 *  therefore one compliance record. Passes get progressively harsher; the
 *  first one under the cap wins. */

// [DPI, JPEG quality]. 110 DPI keeps 10pt body text legible, which is what the
// server-side vision pass needs — lib/pdf-render.ts rasterises at 150.
const PDF_PASSES: [number, number][] = [[110, 0.72], [85, 0.6], [65, 0.5]];
// [scale, JPEG quality] for photos, which are usually far past the cap only
// because phones shoot 12 MP.
const IMAGE_PASSES: [number, number][] = [[1, 0.82], [0.6, 0.7], [0.4, 0.55]];

function canvasJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas export failed"))),
      "image/jpeg",
      quality
    )
  );
}

/** A white-filled canvas. Scans are often transparent-backed and JPEG has no
 *  alpha, so without the fill every page comes out black. */
function paint(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

function jpgName(name: string) {
  return `${name.replace(/\.[^.]+$/, "")}.jpg`;
}

async function shrinkImage(file: File, maxBytes: number): Promise<File | null> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const [scale, quality] of IMAGE_PASSES) {
      const { canvas, ctx } = paint(bitmap.width * scale, bitmap.height * scale);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await canvasJpeg(canvas, quality);
      if (blob.size <= maxBytes) {
        return new File([blob], jpgName(file.name), { type: "image/jpeg" });
      }
    }
  } finally {
    bitmap.close();
  }
  return null;
}

async function shrinkPdf(file: File, maxBytes: number): Promise<File | null> {
  const [pdfjs, { PDFDocument }] = await Promise.all([
    import("pdfjs-dist"),
    import("pdf-lib"),
  ]);
  // The worker ships as a plain file in /public: no bundler asset plumbing to
  // get wrong, and it is only fetched when someone actually drops a big scan.
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const source = new Uint8Array(await file.arrayBuffer());
  for (const [dpi, quality] of PDF_PASSES) {
    // getDocument takes ownership of the buffer it is handed, so each pass
    // needs its own copy.
    const task = pdfjs.getDocument({ data: source.slice(), disableFontFace: true });
    const doc = await task.promise;
    try {
      const out = await PDFDocument.create();
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const viewport = page.getViewport({ scale: dpi / 72 });
        const { canvas, ctx } = paint(viewport.width, viewport.height);
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        const jpeg = await canvasJpeg(canvas, quality);
        const img = await out.embedJpg(await jpeg.arrayBuffer());
        out.addPage([img.width, img.height]).drawImage(img, {
          x: 0, y: 0, width: img.width, height: img.height,
        });
      }
      const bytes = await out.save();
      if (bytes.byteLength <= maxBytes) {
        return new File([bytes as BlobPart], file.name, { type: "application/pdf" });
      }
    } finally {
      await task.destroy();
    }
  }
  return null;
}

/** Returns the file unchanged if it already fits, a re-encoded copy if it can
 *  be made to fit, or null if even the harshest pass is still too big. */
export async function shrinkToFit(file: File, maxBytes: number): Promise<File | null> {
  if (file.size <= maxBytes) return file;
  if (file.type === "application/pdf") return shrinkPdf(file, maxBytes);
  if (file.type.startsWith("image/")) return shrinkImage(file, maxBytes);
  return null;
}

/** Photos are stored in the database, so every upload is resized before it
 *  leaves the phone: longest side PHOTO_MAX_SIDE px, JPEG PHOTO_QUALITY. A
 *  12 MP phone photo (2–4 MB) comes out around 200–400 KB and the name and
 *  time on an Alertmeter screen stay readable. Images already that small,
 *  non-images and anything the browser can't decode are returned unchanged. */
const PHOTO_MAX_SIDE = 1600;
const PHOTO_QUALITY = 0.8;
const PHOTO_SKIP_BYTES = 350 * 1024;
const PHOTO_TYPES = /^image\/(jpeg|png|webp|heic|heif)$/;

export async function shrinkPhoto(file: File): Promise<File> {
  if (!PHOTO_TYPES.test(file.type) || typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap;
  try {
    // Phones store rotation in EXIF; honour it so photos aren't sideways.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file; // e.g. HEIC on a browser that can't read it: let the server decide
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= PHOTO_MAX_SIDE && file.size <= PHOTO_SKIP_BYTES) return file;
    const scale = Math.min(1, PHOTO_MAX_SIDE / longest);
    const { canvas, ctx } = paint(bitmap.width * scale, bitmap.height * scale);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await canvasJpeg(canvas, PHOTO_QUALITY);
    // Never make it bigger (a tiny, already-compressed photo).
    return blob.size < file.size ? new File([blob], jpgName(file.name), { type: "image/jpeg" }) : file;
  } catch {
    return file;
  } finally {
    bitmap.close();
  }
}
