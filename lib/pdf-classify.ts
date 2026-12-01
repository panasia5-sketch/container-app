/**
 * Split a multi-page PDF by the customer code printed in each page footer.
 *
 * ID format assumptions:
 * - Prefer short customer codes: letter-led alphanumeric 2–8 chars (e.g. SSDK, CMCT4, cpat).
 * - On statement layouts the code is often bottom-right; company name/address sit bottom-left.
 * - Ignore street numbers, city/legal labels, page markers, and date-like tokens.
 * - Detection order: embedded text in the footer strip first; OCR of a rendered footer crop if needed.
 * - Pages with no detectable id are grouped into `unknown.pdf`.
 */

import { tmpdir } from "os";
import { join } from "path";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import Tesseract from "tesseract.js";
import {
  destroyPdfDocument,
  loadPdfDocument,
  type PDFPageProxy,
} from "@/lib/pdfjs-node";
import {
  buildOutputBasename,
  sanitizeFilenameId,
  sanitizeFilenameSuffix,
} from "@/lib/pdf-filename";

export {
  buildOutputBasename,
  sanitizeFilenameId,
  sanitizeFilenameSuffix,
} from "@/lib/pdf-filename";

type TextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
};

/** Bottom fraction of the page height treated as the customer-code footer zone. */
const REGION_BOTTOM_FRACTION = 0.14;
/** Render scale used only for OCR crops. */
const OCR_SCALE = 2.5;

const UNKNOWN_BUCKET = "unknown";

/** Short customer codes used as output filename prefixes (SSDK, CMCT4, cpat, …). */
const SHORT_CODE_RE = /^[A-Za-z][A-Za-z0-9]{1,7}$/;
/** Broader token shape still allowed as a fallback id. */
const ID_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/;
const NOISE_LABEL_RE =
  /^(page|페이지|pg|p|no|번호|customer|cust|고객|id|코드|code|date|날짜|current|invoice|total|balance|amount|due)$/i;
/** Address / legal fragments that must not become the customer code. */
const ADDRESS_NOISE_RE =
  /^(st|street|ave|avenue|rd|road|dr|drive|blvd|boulevard|unit|suite|ste|bldg|building|inc|ltd|llc|corp|co|ontario|quebec|canada|toronto|montreal|mississauga|scarborough|vaughan|kitchener|concord|delta|markham|ottawa|hamilton|sarnia|park|east|west|north|york|hill|king|food|mart|premium|farm|korea|sodam|supplies|fresh|oriental|walmart)$/i;
const DATE_LIKE_RE =
  /^\d{1,4}([./-]\d{1,2}){1,2}$|^\d{8}$|^\d{4}년\d{1,2}월\d{1,2}일$/;
/** Quebec-style business numbers / long digit runs that appear in company names. */
const BUSINESS_OR_ACCOUNT_RE = /^\d{4}-\d{4}$|^\d{7,}$/;
/** Address unit fragments like 105-387A or 114-3525. */
const ADDRESS_UNIT_RE = /^\d{1,5}-\d{1,5}[A-Za-z]?$/;

export type PageClassification = {
  pageIndex: number;
  customerId: string | null;
  method: "text" | "ocr" | "none";
  rawText: string;
};

export type ClassifyResult = {
  classifications: PageClassification[];
  groups: Record<string, number[]>;
  /** Output basename (no .pdf) → source page indexes. */
  outputFiles: Record<string, number[]>;
  unknownPageCount: number;
  zipBytes: Uint8Array;
  zipFilename: string;
  /** Sanitized suffix; when set, files are `{code}` + 10 spaces + `{suffix}.pdf`. */
  filenameSuffix: string;
};

function isTextItem(item: unknown): item is TextItem {
  if (typeof item !== "object" || item === null) return false;
  const candidate = item as Partial<TextItem>;
  return (
    typeof candidate.str === "string" &&
    Array.isArray(candidate.transform) &&
    typeof candidate.width === "number" &&
    typeof candidate.height === "number"
  );
}

function normalizeToken(token: string): string {
  return token.replace(/^[#:：()]+|[#:：()]+$/g, "").trim();
}

function isNoiseToken(token: string): boolean {
  if (!token) return true;
  if (NOISE_LABEL_RE.test(token)) return true;
  if (ADDRESS_NOISE_RE.test(token)) return true;
  if (/^\d{1,3}$/.test(token)) return true;
  if (DATE_LIKE_RE.test(token)) return true;
  if (BUSINESS_OR_ACCOUNT_RE.test(token)) return true;
  if (ADDRESS_UNIT_RE.test(token)) return true;
  // Bare money / decimals from aging columns in the footer.
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(token)) return true;
  if (/^\.\d+$/.test(token)) return true;
  return false;
}

function scoreCustomerToken(token: string): number {
  // Short letter-led codes (SSDK, CMCT4, cpat) are the intended filename prefix.
  if (SHORT_CODE_RE.test(token)) {
    let score = 100 + Math.min(token.length, 8);
    // Statement footers print codes in ALL CAPS; prefer those over title-case
    // address words that also match the short pattern (e.g. Keele vs ZABD).
    if (token === token.toUpperCase() && /[A-Z]/.test(token)) score += 25;
    if (/[0-9]/.test(token)) score += 5;
    if (/^[A-Z][a-z]+$/.test(token)) score -= 40;
    return score;
  }
  let score = Math.min(token.length, 32) / 100;
  if (/\d/.test(token)) score += 0.5;
  if (/[-_.]/.test(token)) score += 0.25;
  // Long digit-heavy tokens are usually account/invoice noise, not codes.
  if (/^\d/.test(token)) score -= 2;
  if (token.length > 10) score -= 1;
  return score;
}

export function pickCustomerIdFromText(raw: string): string | null {
  const tokens = raw
    .replace(/\s+/g, " ")
    .trim()
    .split(/[\s,;|/]+/)
    .map((t) => normalizeToken(t))
    .filter(Boolean);

  const candidates: string[] = [];
  for (const token of tokens) {
    if (!ID_TOKEN_RE.test(token)) continue;
    if (isNoiseToken(token)) continue;
    candidates.push(token);
  }

  if (candidates.length === 0) return null;

  const shortCodes = candidates.filter((t) => SHORT_CODE_RE.test(t));
  const pool = shortCodes.length > 0 ? shortCodes : candidates;
  pool.sort(
    (a, b) => scoreCustomerToken(b) - scoreCustomerToken(a) || a.localeCompare(b),
  );
  return pool[0] ?? null;
}

type PositionedToken = {
  str: string;
  x: number;
  y: number;
};

function collectFooterTokens(
  page: PDFPageProxy,
  items: TextItem[],
): { tokens: PositionedToken[]; raw: string } {
  const viewport = page.getViewport({ scale: 1 });
  // PDF user space origin is bottom-left, so the footer strip is y ∈ [0, maxY].
  const maxY = viewport.height * REGION_BOTTOM_FRACTION;

  const tokens: PositionedToken[] = [];
  for (const item of items) {
    const str = item.str?.trim();
    if (!str) continue;
    // transform[4]=x, transform[5]=y (baseline).
    const x = item.transform[4];
    const y = item.transform[5];
    if (y > maxY) continue;
    tokens.push({ str, x, y });
  }

  // Bottom-most first, then left-to-right for a stable raw dump.
  tokens.sort((a, b) => a.y - b.y || a.x - b.x);
  const raw = tokens.map((t) => t.str).join(" ");
  return { tokens, raw };
}

/**
 * Prefer short customer codes in the footer. On statement PDFs the code sits
 * bottom-right; company name/address sit bottom-left — so among short codes,
 * pick the rightmost (then bottom-most).
 */
export function pickCustomerIdFromTokens(
  tokens: PositionedToken[],
): string | null {
  if (tokens.length === 0) return null;

  const shortHits: { id: string; x: number; y: number }[] = [];
  for (const token of tokens) {
    for (const part of token.str.split(/[\s,;|/]+/)) {
      const normalized = normalizeToken(part);
      if (!SHORT_CODE_RE.test(normalized)) continue;
      if (isNoiseToken(normalized)) continue;
      shortHits.push({ id: normalized, x: token.x, y: token.y });
    }
  }

  if (shortHits.length > 0) {
    shortHits.sort(
      (a, b) =>
        b.x - a.x ||
        a.y - b.y ||
        scoreCustomerToken(b.id) - scoreCustomerToken(a.id) ||
        a.id.localeCompare(b.id),
    );
    return shortHits[0]?.id ?? null;
  }

  // Fallback: bottom-most then leftmost token that yields any acceptable id.
  const ordered = [...tokens].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const token of ordered) {
    const id = pickCustomerIdFromText(token.str);
    if (id) return id;
  }
  return pickCustomerIdFromText(tokens.map((t) => t.str).join(" "));
}

async function extractTextId(
  page: PDFPageProxy,
): Promise<{ id: string | null; raw: string }> {
  const content = await page.getTextContent();
  const items: TextItem[] = [];
  for (const item of content.items) {
    if (isTextItem(item)) items.push(item);
  }
  const { tokens, raw } = collectFooterTokens(page, items);
  if (tokens.length === 0) return { id: null, raw: "" };
  return { id: pickCustomerIdFromTokens(tokens), raw };
}

async function renderFooterCrop(page: PDFPageProxy): Promise<Buffer> {
  const viewport = page.getViewport({ scale: OCR_SCALE });
  const cropW = Math.max(1, Math.floor(viewport.width));
  const cropH = Math.max(1, Math.floor(viewport.height * REGION_BOTTOM_FRACTION));
  const cropX = 0;
  const cropY = Math.floor(viewport.height - cropH);

  const canvas = createCanvas(cropW, cropH);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, cropW, cropH);

  // Translate so the footer crop aligns with the canvas origin.
  context.translate(-cropX, -cropY);

  const renderTask = page.render({
    canvasContext: context as unknown as CanvasRenderingContext2D,
    viewport,
    canvas: canvas as unknown as HTMLCanvasElement,
  });
  await renderTask.promise;

  return canvas.toBuffer("image/png");
}

let ocrWorkerPromise: Promise<Tesseract.Worker> | null = null;

async function getOcrWorker(): Promise<Tesseract.Worker> {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const cachePath = join(tmpdir(), "tesseract-cache");
      const worker = await Tesseract.createWorker("eng", undefined, {
        cachePath,
      });
      await worker.setParameters({
        tessedit_char_whitelist:
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-",
      });
      return worker;
    })();
  }
  return ocrWorkerPromise;
}

async function extractOcrId(
  page: PDFPageProxy,
): Promise<{ id: string | null; raw: string }> {
  const png = await renderFooterCrop(page);
  const worker = await getOcrWorker();
  const result = await worker.recognize(png);
  const raw = result.data.text ?? "";
  return { id: pickCustomerIdFromText(raw), raw: raw.trim() };
}

async function classifyPages(
  data: Uint8Array,
): Promise<PageClassification[]> {
  const pdf = await loadPdfDocument(data);
  const classifications: PageClassification[] = [];

  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = (await pdf.getPage(i)) as unknown as PDFPageProxy;
      const textResult = await extractTextId(page);
      if (textResult.id) {
        classifications.push({
          pageIndex: i - 1,
          customerId: textResult.id,
          method: "text",
          rawText: textResult.raw,
        });
        continue;
      }

      let ocrResult: { id: string | null; raw: string } = {
        id: null,
        raw: textResult.raw,
      };
      try {
        ocrResult = await extractOcrId(page);
      } catch (err) {
        console.warn(`OCR failed for page ${i}:`, err);
      }

      classifications.push({
        pageIndex: i - 1,
        customerId: ocrResult.id,
        method: ocrResult.id ? "ocr" : "none",
        rawText: ocrResult.raw || textResult.raw,
      });
    }
  } finally {
    await destroyPdfDocument(pdf);
  }

  return classifications;
}

async function buildGroupedPdfs(
  sourceBytes: Uint8Array,
  groups: Record<string, number[]>,
): Promise<Record<string, Uint8Array>> {
  const source = await PDFDocument.load(sourceBytes, {
    ignoreEncryption: true,
  });
  const outputs: Record<string, Uint8Array> = {};

  for (const [customerId, pageIndexes] of Object.entries(groups)) {
    const out = await PDFDocument.create();
    const copied = await out.copyPages(source, pageIndexes);
    for (const page of copied) {
      out.addPage(page);
    }
    outputs[customerId] = await out.save();
  }

  return outputs;
}

function groupByCustomerId(
  classifications: PageClassification[],
): Record<string, number[]> {
  const groups: Record<string, number[]> = {};
  for (const c of classifications) {
    const key = c.customerId ? sanitizeFilenameId(c.customerId) : UNKNOWN_BUCKET;
    if (!groups[key]) groups[key] = [];
    groups[key].push(c.pageIndex);
  }
  return groups;
}

export async function classifyAndZipPdf(
  pdfBytes: Uint8Array,
  originalFilename = "document.pdf",
  filenameSuffix = "",
): Promise<ClassifyResult> {
  const safeSuffix = sanitizeFilenameSuffix(filenameSuffix);
  const classifications = await classifyPages(pdfBytes);
  const groups = groupByCustomerId(classifications);
  const pdfs = await buildGroupedPdfs(pdfBytes, groups);

  const outputFiles: Record<string, number[]> = {};
  const zip = new JSZip();
  for (const [customerId, bytes] of Object.entries(pdfs)) {
    const basename = buildOutputBasename(customerId, safeSuffix);
    // Avoid clobbering if two codes somehow sanitize to the same basename.
    let unique = basename;
    let n = 2;
    while (outputFiles[unique]) {
      unique = `${basename}_${n}`;
      n += 1;
    }
    outputFiles[unique] = groups[customerId] ?? [];
    zip.file(`${unique}.pdf`, bytes);
  }

  const zipBytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });

  const base = originalFilename.replace(/\.pdf$/i, "") || "classified";
  const unknownPageCount = groups[UNKNOWN_BUCKET]?.length ?? 0;

  return {
    classifications,
    groups,
    outputFiles,
    unknownPageCount,
    zipBytes,
    zipFilename: `${base}-by-customer.zip`,
    filenameSuffix: safeSuffix,
  };
}

export async function disposePdfClassifyResources(): Promise<void> {
  if (ocrWorkerPromise) {
    const worker = await ocrWorkerPromise;
    await worker.terminate();
    ocrWorkerPromise = null;
  }
}
