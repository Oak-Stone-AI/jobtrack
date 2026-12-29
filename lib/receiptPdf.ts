// Builds one PDF with a page per receipt photo, in the browser.
import type { Job, Receipt } from "./types";

/** Draws any image the browser can show (JPEG, PNG, WebP, SVG) onto a canvas and returns JPEG bytes. */
async function toJpeg(src: string, maxSide = 1600): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const img = new Image();
  img.crossOrigin = "anonymous"; // online photos are signed storage links
  img.src = src;
  await img.decode();
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.82));
  const out = { bytes: new Uint8Array(await blob!.arrayBuffer()), w: canvas.width, h: canvas.height };
  canvas.width = canvas.height = 0;
  return out;
}

/** One letter-size page per photo, captioned with the job, store and date. */
export async function receiptPhotosPdf(receipts: Receipt[], jobs: Job[], title: string): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 36; // US letter, half-inch margins
  // Helvetica in pdf-lib only covers basic Latin: swap anything else.
  const safe = (t: string) => t.replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E]/g, "?");
  for (const r of receipts) {
    if (!r.image) continue;
    const page = pdf.addPage([W, H]);
    const job = jobs.find((j) => j.id === r.jobId)?.name ?? "Truck";
    const date = new Date(r.date + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
    page.drawText(safe(`${r.vendor}${r.kind === "return" ? " (return)" : ""}`), { x: M, y: H - M - 14, size: 14, font: bold, color: rgb(0.06, 0.09, 0.16) });
    page.drawText(safe(`${job} - ${date}`), { x: M, y: H - M - 32, size: 11, font, color: rgb(0.39, 0.45, 0.55) });
    try {
      const { bytes, w, h } = await toJpeg(r.image);
      const image = await pdf.embedJpg(bytes);
      const boxW = W - 2 * M, boxH = H - 2 * M - 48;
      const s = Math.min(boxW / w, boxH / h);
      page.drawImage(image, { x: M + (boxW - w * s) / 2, y: M + (boxH - h * s), width: w * s, height: h * s });
    } catch {
      page.drawText("Photo couldn't be loaded.", { x: M, y: H - M - 70, size: 12, font, color: rgb(0.86, 0.15, 0.15) });
    }
  }
  const bytes = await pdf.save();
  return new Blob([bytes as BlobPart], { type: "application/pdf" });
}
