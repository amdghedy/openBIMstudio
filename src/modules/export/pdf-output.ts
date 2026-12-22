/**
 * PDF output finishing (Batch 8 Wave 1, audit 70/72) — the shared
 * last mile every sheet PDF passes through, whichever pipeline drew
 * it (single-sheet, Publish All, batch plotter, CAD layouts):
 *
 * 1. Bookmarks/outline: one entry per sheet (number + name) in a
 *    combined PDF, built with pdf-lib's low-level objects.
 * 2. Print setup application: colour conversion (greyscale /
 *    black-and-white) rewrites the vector colour operators in each
 *    page's content stream; fit-to-paper / zoom prepends a transform
 *    and resizes the page. Both are applied to the real operators,
 *    never just labelled.
 * 3. Delivery: one combined file, or separate PDFs in one ZIP
 *    (zip-store) with token-expanded, de-duplicated file names.
 *
 * Named limitation: raster images embedded in a sheet (titleblock
 * logo, placed photos) keep their colours under greyscale/B&W —
 * vector ink converts, image XObjects do not.
 */
import {
  PDFArray, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream,
  PDFRef, decodePDFRawStream,
} from "pdf-lib";
import type { PrintSettingsDef } from "../projects/types";
import {
  convertContentStreamColours, printPageTransform,
} from "../sheets/print-setup";
import { zipStore, type ZipFile } from "./zip-store";

export const MM_TO_PT = 72 / 25.4;

export interface PdfBookmark {
  /** 0-based page index the entry jumps to. */
  pageIndex: number;
  title: string;
}

/**
 * Add a document outline (bookmarks) to a finished PDF: one flat
 * entry per bookmark, in order, each jumping to its page top.
 * Replaces any outline already present. No-op for an empty list.
 */
export function addPdfBookmarks(doc: PDFDocument, bookmarks: PdfBookmark[]): void {
  const entries = bookmarks.filter(
    (b) => b.pageIndex >= 0 && b.pageIndex < doc.getPageCount() && b.title.trim(),
  );
  if (!entries.length) return;
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef();
  const itemRefs = entries.map(() => ctx.nextRef());
  entries.forEach((entry, i) => {
    const page = doc.getPage(entry.pageIndex);
    const item = ctx.obj({
      Title: PDFHexString.fromText(entry.title.trim()),
      Parent: outlinesRef,
      Dest: [
        page.ref, PDFName.of("XYZ"),
        PDFNumber.of(0), PDFNumber.of(page.getHeight()), null,
      ],
    });
    if (i > 0) item.set(PDFName.of("Prev"), itemRefs[i - 1]);
    if (i < entries.length - 1) item.set(PDFName.of("Next"), itemRefs[i + 1]);
    ctx.assign(itemRefs[i], item);
  });
  ctx.assign(outlinesRef, ctx.obj({
    Type: PDFName.of("Outlines"),
    First: itemRefs[0],
    Last: itemRefs[itemRefs.length - 1],
    Count: PDFNumber.of(entries.length),
  }));
  doc.catalog.set(PDFName.of("Outlines"), outlinesRef);
  doc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
}

/** Read one content-stream object's text (fresh or reloaded PDF). */
function contentStreamText(doc: PDFDocument, obj: unknown): string | null {
  const o = obj as {
    getContentsString?: () => string;
    getContents?: () => Uint8Array;
  };
  if (typeof o?.getContentsString === "function") return o.getContentsString();
  if (obj instanceof PDFRawStream) {
    return new TextDecoder("latin1").decode(decodePDFRawStream(obj).decode());
  }
  if (typeof o?.getContents === "function") {
    return new TextDecoder("latin1").decode(o.getContents());
  }
  void doc;
  return null;
}

/**
 * Apply print setup to every page of a generated PDF.
 * `pageSheetMm[i]` is the size page i was drawn at (its sheet paper);
 * pages beyond the list use their current size. Colour conversion and
 * the fit/zoom transform compose: conversion rewrites operators in
 * place, the transform wraps the whole page content.
 */
export function applyPrintSettingsToPdf(
  doc: PDFDocument,
  settings: PrintSettingsDef,
  pageSheetMm: Array<{ w: number; h: number }> = [],
): void {
  const ctx = doc.context;
  const convert = settings.colourMode !== "colour";
  doc.getPages().forEach((page, i) => {
    const sheetMm = pageSheetMm[i] ?? {
      w: page.getWidth() / MM_TO_PT, h: page.getHeight() / MM_TO_PT,
    };
    const tf = printPageTransform(settings, sheetMm);
    const transform = tf.scale !== 1 || tf.txMm !== 0 || tf.tyMm !== 0;
    if (!convert && !transform) return;

    let contents = page.node.Contents();
    if (!contents) return;
    if (!(contents instanceof PDFArray)) {
      // Single stream: normalise to an array so we can wrap/replace.
      const arr = PDFArray.withContext(ctx);
      arr.push(contents as unknown as PDFRef);
      page.node.set(PDFName.of("Contents"), arr);
      contents = arr;
    }
    if (convert) {
      for (let s = 0; s < contents.size(); s++) {
        const text = contentStreamText(doc, contents.lookup(s));
        if (text === null) continue;
        const converted = convertContentStreamColours(text, settings.colourMode);
        if (converted !== text) {
          contents.set(s, ctx.register(ctx.flateStream(converted)));
        }
      }
    }
    if (transform) {
      const a = tf.scale.toFixed(6);
      const tx = (tf.txMm * MM_TO_PT).toFixed(3);
      const ty = (tf.tyMm * MM_TO_PT).toFixed(3);
      contents.insert(0, ctx.register(ctx.flateStream(`q ${a} 0 0 ${a} ${tx} ${ty} cm\n`)));
      contents.push(ctx.register(ctx.flateStream("\nQ\n")));
      page.setSize(tf.pageWmm * MM_TO_PT, tf.pageHmm * MM_TO_PT);
    }
  });
}

// ── Delivery ────────────────────────────────────────────────────────────

function downloadBytes(bytes: Uint8Array, filename: string, type: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  downloadBytes(bytes, filename, "application/pdf");
}

/** Separate PDFs delivered as one ZIP (never a burst of downloads). */
export function downloadPdfZip(files: ZipFile[], zipFilename: string): void {
  if (!files.length) throw new Error("Nothing to download: no PDF files were generated.");
  downloadBytes(zipStore(files), zipFilename, "application/zip");
}
