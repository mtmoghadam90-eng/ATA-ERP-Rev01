import type { ChatContentPart, PrepareFileFallback } from "./provider";
import fs from "node:fs/promises";
import path from "node:path";
import * as XLSX from "xlsx";
import sharp from "sharp";
import { accessibleUpload } from "../uploadAccess";
import type { AuthUser } from "../../auth";
import { assistantAttachmentProblem, MAX_ASSISTANT_ATTACHMENT_BATCH_BYTES } from "../../../utils/assistantAttachments";

/**
 * A customer's own documents, in something a model can read.
 *
 * An enquiry arrives as a PDF, a photographed datasheet or a spreadsheet of tag
 * numbers, and none of that is text a chat endpoint accepts. Each file is
 * turned into either extracted text or — for a picture — an image part, and
 * anything that is neither says so out loud. A file quietly ignored is worse
 * than one that was never attached: the answer looks considered and is missing
 * half the question.
 *
 * The proforma advisor reads existing files through the ERP's access checks.
 * Files attached to workspace messages are read from the request in memory.
 */

/** Per file, so one enormous datasheet cannot become the whole prompt. */
const MAX_CHARS_PER_FILE = 20_000;
/** Across every file on one question. Tokens are money. */
const MAX_CHARS_TOTAL = 60_000;
/** A picture is sent whole; beyond this it is refused rather than truncated. */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export interface ReadableAttachment {
  name: string;
  /** Extracted text, when the file had any. */
  text?: string;
  /** A data URI, when the file is a picture the model may look at. */
  imageDataUrl?: string;
  /** Limit on what could be read, in Persian, for the user to act on. */
  problem?: string;
}

export interface AssistantInputFile {
  name: string;
  buffer: Buffer;
}

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const TEXT_TYPES = new Set([".txt", ".md", ".csv", ".json", ".xml", ".htm", ".html"]);
const SHEET_TYPES = new Set([".xlsx", ".xls", ".xlsm"]);

function clip(text: string, limit: number): string {
  const clean = String(text ?? "").trim();
  return clean.length > limit
    ? clean.slice(0, limit) + "\n… (ادامه‌ی این فایل به دلیل طول زیاد آورده نشد)"
    : clean;
}

/** Every sheet as CSV, which is the shape a model reads most reliably. */
function readWorkbook(buffer: Buffer): string {
  const wb = XLSX.read(buffer, { type: "buffer" });
  return wb.SheetNames
    .map((name) => `--- ${name} ---\n${XLSX.utils.sheet_to_csv(wb.Sheets[name])}`)
    .join("\n\n");
}

/**
 * PDF text, or null when there is none to have.
 *
 * A scanned enquiry is a picture of a page with no text layer, and «nothing
 * readable» is the honest outcome — the alternative is a confident answer to a
 * question nobody read.
 */
interface PdfTextPage {
  pageNumber: number;
  getTextContent(): Promise<{ items: { str: string; width: number; transform: number[] }[] }>;
}

async function renderPdfPage(page: PdfTextPage): Promise<string> {
  const { items } = await page.getTextContent();
  const rows: { y: number; cells: typeof items }[] = [];
  for (const item of items.filter(item => item.str.trim()).sort((a, b) => b.transform[5] - a.transform[5])) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - item.transform[5]) <= 2) row.cells.push(item);
    else rows.push({ y: item.transform[5], cells: [item] });
  }
  if (!rows.length) return "";
  const lines = rows.map(({ cells }) => {
    let right = 0;
    return cells.sort((a, b) => a.transform[4] - b.transform[4]).map((cell, index) => {
      const gap = cell.transform[4] - right;
      right = cell.transform[4] + cell.width;
      const height = Math.abs(cell.transform[3]);
      return (index === 0 || gap < 1 ? "" : gap > Math.max(12, height * 1.5) ? " | " : " ") + cell.str;
    }).join("").trimEnd();
  });
  return `[صفحه ${page.pageNumber}]\n${lines.join("\n")}`;
}

async function readPdf(buffer: Buffer, preserveLayout: boolean): Promise<string | null> {
  try {
    /*
     * Required at call time, not imported at the top.
     *
     * `pdf-parse` reads a test file bundled inside itself when it believes it is
     * the entry point, which is not something to run while bundling or on
     * startup. Reaching it this way also keeps it out of the esbuild graph.
     */
    const { createRequire } = await import("node:module");
    const requireFrom = createRequire(process.cwd() + "/package.json");
    const pdfParse = requireFrom("pdf-parse") as (b: Uint8Array, options?: {
      max: number; pagerender: (page: PdfTextPage) => Promise<string>;
    }) => Promise<{ text?: string; numpages: number }>;
    const maxPages = 60;
    let pagesWithText = 0;
    const parsed = await pdfParse(new Uint8Array(buffer), preserveLayout ? {
      max: maxPages,
      pagerender: async page => {
        const text = await renderPdfPage(page);
        if (!text) return `[صفحه ${page.pageNumber} — متن قابل استخراج نیست]`;
        pagesWithText++;
        return text;
      },
    } : undefined);
    const text = String(parsed?.text ?? "").trim();
    if (!text || (preserveLayout && !pagesWithText)) return null;
    return preserveLayout && parsed.numpages > maxPages
      ? text + `\n… (استخراج متن به ${maxPages} صفحهٔ اول محدود شد)` : text;
  } catch (err) {
    console.error("[assistant] could not read a pdf", err);
    return null;
  }
}

/** Legacy proforma clients can still point to an existing authorized upload. */
export async function loadAssistantUploads(urls: string[], user: AuthUser) {
  const files: AssistantInputFile[] = [];
  const problems: ReadableAttachment[] = [];
  let remaining = MAX_ASSISTANT_ATTACHMENT_BATCH_BYTES;
  for (const url of urls.slice(0, 10)) {
    const authorized = await accessibleUpload(url, user);
    if (!authorized) {
      problems.push({ name: "فایل پیوست", problem: "فایل یافت نشد یا اجازه دسترسی به آن را ندارید." });
      continue;
    }
    const name = authorized.name || path.basename(authorized.filePath);
    try {
      const size = (await fs.stat(authorized.filePath)).size;
      const problem = assistantAttachmentProblem({ name, size });
      if (problem || size > remaining) {
        problems.push({ name, problem: problem || "سقف حجم مجموع پیوست‌ها تکمیل شد." });
        continue;
      }
      const buffer = await fs.readFile(authorized.filePath);
      remaining -= buffer.length;
      files.push({ name, buffer });
    } catch {
      problems.push({ name, problem: "این فایل خوانده نشد." });
    }
  }
  return { files, problems };
}

async function readBufferedAttachment(
  { name, buffer }: AssistantInputFile, ext: string, budget: number, preservePdfLayout = false,
): Promise<ReadableAttachment> {
  if (IMAGE_TYPES[ext]) {
    if (buffer.byteLength > MAX_IMAGE_BYTES) {
      return { name, problem: "این تصویر برای ارسال بزرگ است." };
    }
    return {
      name,
      imageDataUrl: `data:${IMAGE_TYPES[ext]};base64,${buffer.toString("base64")}`,
    };
  }

  if (ext === ".pdf") {
    const text = await readPdf(buffer, preservePdfLayout);
    return text
      ? { name, text: clip(text, Math.min(MAX_CHARS_PER_FILE, budget)) }
      : {
          name,
          problem: "این PDF متن قابل استخراج ندارد (احتمالاً اسکن است)."
            + " تصویر صفحه را بفرستید یا متن را در پیام بنویسید.",
        };
  }

  if (SHEET_TYPES.has(ext)) {
    try {
      return { name, text: clip(readWorkbook(buffer), Math.min(MAX_CHARS_PER_FILE, budget)) };
    } catch {
      return { name, problem: "این فایل اکسل خوانده نشد." };
    }
  }

  if (TEXT_TYPES.has(ext)) {
    return { name, text: clip(buffer.toString("utf8"), Math.min(MAX_CHARS_PER_FILE, budget)) };
  }

  return {
    name,
    problem: `فایل با پسوند ${ext || "نامشخص"} خوانده نمی‌شود.`
      + " PDF، تصویر، اکسل یا متن بفرستید.",
  };
}

async function readWithTextBudget<T extends { name: string }>(
  files: readonly T[], readFile: (file: T, budget: number) => Promise<ReadableAttachment>,
): Promise<ReadableAttachment[]> {
  const out: ReadableAttachment[] = [];
  let budget = MAX_CHARS_TOTAL;

  for (const file of files) {
    if (budget <= 0) { out.push({ name: file.name, problem: 'سقف متن قابل پردازش تکمیل شد.' }); continue; }
    const read = await readFile(file, budget);
    if (read.text) budget -= read.text.length;
    out.push(read);
  }
  return out;
}

export function readWorkspaceAttachments(files: readonly AssistantInputFile[], textOnly = false): Promise<ReadableAttachment[]> {
  return readWithTextBudget(files, async (file, budget) => {
    const ext = path.extname(file.name).toLowerCase();
    if (!IMAGE_TYPES[ext]) return readBufferedAttachment(file, ext, budget, true);
    if (textOnly) return { name: file.name, problem: "متن تصویر قابل استخراج نبود. تصویر واضحِ بخش مرتبط را جداگانه بفرستید." };
    try {
      // Match the existing ERP upload's resolution limit before encoding for vision.
      const pipeline = sharp(file.buffer, { limitInputPixels: 50_000_000 })
        .rotate().resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true });
      const png = ext === ".png";
      const image = await (png ? pipeline.png({ compressionLevel: 8 }) : pipeline.jpeg({ quality: 80 })).toBuffer();
      return readBufferedAttachment({ name: file.name, buffer: image }, png ? ".png" : ".jpg", budget);
    } catch {
      return { name: file.name, problem: "این تصویر قابل خواندن نیست." };
    }
  });
}

const documentMime: Record<string, string> = {
  ".pdf": "application/pdf",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
  ".csv": "text/csv", ".txt": "text/plain", ".md": "text/markdown",
  ".json": "application/json", ".xml": "application/xml", ".htm": "text/html", ".html": "text/html",
};

function extractedParts(question: string, files: readonly ReadableAttachment[]): ChatContentPart[] {
  const parts: ChatContentPart[] = [{ type: "text", text: question }];
  for (const file of files) {
    if (file.text || file.problem) parts.push({
      type: "text",
      text: JSON.stringify({ filename: file.name, extractedText: file.text, ...(file.problem ? { unreadableSections: file.problem } : {}) }),
    });
    if (file.imageDataUrl) {
      parts.push({ type: "text", text: `تصویر پیوست ${file.name}` });
      parts.push({ type: "image_url", image_url: { url: file.imageDataUrl } });
    }
  }
  return parts;
}

export function prepareDocumentParts(
  question: string, originals: readonly AssistantInputFile[], activeDocuments: readonly ReadableAttachment[] = [],
) {
  const documentParts = extractedParts(question, originals.length ? [] : activeDocuments);
  for (const { name, buffer } of originals) {
    const ext = path.extname(name).toLowerCase();
    const imageMime = IMAGE_TYPES[ext];
    const data = buffer.toString("base64");
    if (imageMime) {
      documentParts.push({ type: "text", text: `تصویر پیوست ${name}` });
      documentParts.push({ type: "image_url", image_url: { url: `data:${imageMime};base64,${data}` } });
    } else {
      documentParts.push({
        type: "input_file", filename: name,
        file_data: `data:${documentMime[ext] || "application/octet-stream"};base64,${data}`,
      });
    }
  }
  let extracted: Promise<readonly ReadableAttachment[]> | undefined;
  const readExtracted = () => extracted ??= originals.length
    ? readWorkspaceAttachments(originals) : Promise.resolve(activeDocuments);
  let retried = false;
  const attachmentStatus: { name: string; read: boolean; problem?: string }[] = originals.length
    ? originals.map(({ name }) => ({ name, read: true }))
    : activeDocuments.map(({ name, text, imageDataUrl, problem }) => ({ name, read: !!(text || imageDataUrl), problem }));
  const recover: PrepareFileFallback = async reason => {
    if (!originals.length || retried) return false;
    retried = true;
    const files = await readExtracted();
    // A partial replacement could omit a required item from the draft. After
    // a timeout, retry only when every file can become a smaller text input.
    files.forEach((file, index) => {
      if (!file.text && !file.imageDataUrl) {
        attachmentStatus[index].read = false;
        attachmentStatus[index].problem = file.problem || "متن قابل استخراج نیست.";
      }
    });
    if (files.some(file => !file.text && (reason === "timeout" || !file.imageDataUrl))) return false;
    if (reason === "timeout") {
      const originalSize = originals.reduce((total, file) => total + file.buffer.length * 4 / 3, 0);
      const textSize = files.reduce((total, file) => total + Buffer.byteLength(file.text ?? ""), 0);
      if (textSize >= originalSize) return false;
    }
    documentParts.splice(0, documentParts.length, ...extractedParts(question, files));
    return true;
  };
  return { documentParts, attachmentStatus, readExtracted, recover };
}
