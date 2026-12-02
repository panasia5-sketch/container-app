/**
 * Split a multi-page PDF into one single-page PDF per source page,
 * packaged as a ZIP download.
 */

import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";

export type SplitPagesResult = {
  pageCount: number;
  /** Output basename (no .pdf) → 1-based source page number. */
  files: Array<{ filename: string; page: number }>;
  zipBytes: Uint8Array;
  zipFilename: string;
};

function safeBaseName(originalFilename: string): string {
  const base = originalFilename.replace(/\.pdf$/i, "").trim() || "document";
  return base
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\0-\x1f]+/g, "")
    .replace(/[^\p{L}\p{N}._-]+/gu, "_")
    .replace(/^\.+/, "")
    .slice(0, 80) || "document";
}

function pageFilename(base: string, page: number, digits: number): string {
  const n = String(page).padStart(digits, "0");
  return `${base}-p${n}.pdf`;
}

export async function splitPdfIntoPagesZip(
  pdfBytes: Uint8Array,
  originalFilename = "document.pdf",
): Promise<SplitPagesResult> {
  const source = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pageCount = source.getPageCount();
  if (pageCount <= 0) {
    throw new Error("PDF에 페이지가 없습니다.");
  }

  const base = safeBaseName(originalFilename);
  const digits = Math.max(3, String(pageCount).length);
  const zip = new JSZip();
  const files: Array<{ filename: string; page: number }> = [];

  for (let i = 0; i < pageCount; i++) {
    const out = await PDFDocument.create();
    const [copied] = await out.copyPages(source, [i]);
    out.addPage(copied);
    const bytes = await out.save();
    const filename = pageFilename(base, i + 1, digits);
    files.push({ filename, page: i + 1 });
    zip.file(filename, bytes);
  }

  const zipBytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });

  return {
    pageCount,
    files,
    zipBytes,
    zipFilename: `${base}-pages.zip`,
  };
}
