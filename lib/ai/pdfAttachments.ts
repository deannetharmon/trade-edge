// lib/ai/pdfAttachments.ts
//
// PDF-ATTACH-0001 -- the AI attach buttons take images. A PDF is turned into page images in the browser (pdf.js) and then
// goes down the same image path, so the AI sees exactly what you see. Nothing is uploaded or stored for this step.

import { MAX_CHAT_IMAGE_BYTES } from './chatAttachments';

/** Most pages taken from one PDF. The image limit per question still applies on top. */
export const PDF_MAX_PAGES = 5;
/** Page image width in pixels: sharp enough to read small print, small enough to send. */
const PDF_TARGET_WIDTH = 1400;
const PDF_MAX_SCALE = 2.5;
const PDF_JPEG_QUALITIES = [0.85, 0.7, 0.55];

export interface PdfFileLike {
  name: string;
  type: string;
}

/** A PDF by its type, or by its name when the browser gives no type (a file just saved or exported can have none). */
export function isPdfFile(file: PdfFileLike): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

export interface PdfPagePlan {
  /** Pages that will be turned into images. */
  render: number;
  /** Pages left out because of the page cap or the image limit. */
  skipped: number;
}

/** How many pages to take: never more than the page cap or the image slots still free. */
export function planPdfPages(totalPages: number, freeSlots: number): PdfPagePlan {
  const total = Number.isFinite(totalPages) ? Math.max(0, Math.floor(totalPages)) : 0;
  const render = Math.max(0, Math.min(total, PDF_MAX_PAGES, (Number.isFinite(freeSlots) ? Math.floor(freeSlots) : 0)));
  return { render, skipped: total - render };
}

/** The one-line note when pages were left out; null when all were taken. */
export function pdfPagesNote(fileName: string, plan: PdfPagePlan): string | null {
  if (plan.skipped <= 0) return null;
  const total = plan.render + plan.skipped;
  return `${fileName}: using the first ${plan.render} of ${total} pages.`;
}

export interface RenderedPdfPage {
  base64: string;
  mediaType: 'image/jpeg';
  preview: string;
  name: string;
  size: number;
}

export class PdfReadError extends Error {}

/** Renders up to `freeSlots` pages (and never more than PDF_MAX_PAGES) of a PDF to JPEG images. Browser only. */
export async function renderPdfPages(file: File, freeSlots: number): Promise<{ pages: RenderedPdfPage[]; plan: PdfPagePlan }> {
  if (typeof document === 'undefined') throw new PdfReadError('PDFs can only be read in the browser.');
  // Loaded only when a PDF is chosen, so no other screen pays for it.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.js', import.meta.url).toString();

  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  } catch (cause) {
    const name = cause instanceof Error ? cause.name : '';
    if (name === 'PasswordException') throw new PdfReadError(`${file.name} is password protected. Remove the password and try again.`);
    throw new PdfReadError(`${file.name} could not be read as a PDF.`);
  }

  try {
    const plan = planPdfPages(doc.numPages, freeSlots);
    const pages: RenderedPdfPage[] = [];
    const baseName = file.name.replace(/\.pdf$/i, '');
    for (let n = 1; n <= plan.render; n += 1) {
      const page = await doc.getPage(n);
      const natural = page.getViewport({ scale: 1 });
      const scale = Math.min(PDF_MAX_SCALE, PDF_TARGET_WIDTH / natural.width);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new PdfReadError(`${file.name} could not be drawn in this browser.`);
      ctx.fillStyle = '#ffffff'; // a PDF page has no background of its own; without this it would turn black as a JPEG
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      let dataUrl = '';
      let bytes = Infinity;
      for (const q of PDF_JPEG_QUALITIES) {
        dataUrl = canvas.toDataURL('image/jpeg', q);
        bytes = Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
        if (bytes <= MAX_CHAT_IMAGE_BYTES) break;
      }
      if (bytes > MAX_CHAT_IMAGE_BYTES) throw new PdfReadError(`Page ${n} of ${file.name} is too large to send.`);
      pages.push({ base64: dataUrl.split(',')[1], mediaType: 'image/jpeg', preview: dataUrl, name: `${baseName} p${n}.jpg`, size: bytes });
      page.cleanup();
    }
    return { pages, plan };
  } finally {
    void doc.destroy();
  }
}
