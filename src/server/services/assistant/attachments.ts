import type { ChatContentPart } from "./provider";
import fs from "node:fs/promises";
import path from "node:path";
import * as XLSX from "xlsx";
import sharp from "sharp";
import { accessibleUpload } from "../uploadAccess";
import type { AuthUser } from "../../auth";
import { MAX_ASSISTANT_ATTACHMENT_BYTES } from "../../../utils/assistantAttachments";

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
  /** Why nothing could be read, in Persian, for the user to act on. */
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

async function readOne(url: string, budget: number, user: AuthUser): Promise<ReadableAttachment> {
  const authorized = await accessibleUpload(url, user);
  const name = authorized?.name || "فایل پیوست";
  if (!authorized) return { name, problem: "فایل یافت نشد یا اجازه دسترسی به آن را ندارید." };
  const filePath = authorized.filePath;

  let buffer: Buffer;
  try {
    if ((await fs.stat(filePath)).size > MAX_ASSISTANT_ATTACHMENT_BYTES) {
      return { name, problem: "حجم فایل برای تحلیل هوش مصنوعی بیش از ۱۲ مگابایت است." };
    }
    buffer = await fs.readFile(filePath);
  } catch {
    return { name, problem: "این فایل خوانده نشد." };
  }

  return readBufferedAttachment({ name, buffer }, path.extname(filePath).toLowerCase(), budget);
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

async function readWithTextBudget<T>(
  files: readonly T[], readFile: (file: T, budget: number) => Promise<ReadableAttachment>,
): Promise<ReadableAttachment[]> {
  const out: ReadableAttachment[] = [];
  let budget = MAX_CHARS_TOTAL;

  for (const file of files) {
    if (budget <= 0) { out.push({ name: 'فایل پیوست', problem: 'سقف متن قابل پردازش تکمیل شد.' }); continue; }
    const read = await readFile(file, budget);
    if (read.text) budget -= read.text.length;
    out.push(read);
  }
  return out;
}

export function readAttachments(urls: string[], user: AuthUser): Promise<ReadableAttachment[]> {
  return readWithTextBudget(urls.slice(0, 10), (url, budget) => readOne(url, budget, user));
}

export function readWorkspaceAttachments(files: readonly AssistantInputFile[]): Promise<ReadableAttachment[]> {
  return readWithTextBudget(files, async (file, budget) => {
    const ext = path.extname(file.name).toLowerCase();
    if (!IMAGE_TYPES[ext]) return readBufferedAttachment(file, ext, budget, true);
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

export async function prepareDocumentParts(
  question: string, attachmentsInput: readonly AssistantInputFile[], pdfMode: "text" | "native" | "prefer-text",
  activeDocuments: readonly ReadableAttachment[] = [],
) {
  const files = attachmentsInput.length ? await readWorkspaceAttachments(attachmentsInput) : activeDocuments;
  const pdfs = pdfMode === "text" ? [] : attachmentsInput.map((file, index) => {
    if (!/\.pdf$/i.test(file.name)) return null;
    // Intake can send the page text directly. Reserve the full PDF for documents
    // whose text could not be extracted, such as scanned enquiries.
    if (pdfMode === "prefer-text" && files[index]?.text) return null;
    return file.buffer;
  });
  if (pdfs.reduce((n, buffer) => n + (buffer?.length ?? 0), 0) > 12 * 1024 * 1024) {
    return { error: "حجم مجموع PDF برای تحلیل مستقیم بیش از ۱۲ مگابایت است." } as const;
  }
  const attachmentStatus = files.map((file, index) => {
    const read = !!(pdfs[index] || file.text || file.imageDataUrl);
    return { name: file.name, read, problem: read ? undefined : file.problem };
  });
  const documentParts: ChatContentPart[] = [{ type: "text", text: question }];
  for (const [index, file] of files.entries()) {
    if (file.text) documentParts.push({
      type: "text",
      text: JSON.stringify({ filename: file.name, extractedText: file.text }),
    });
    if (file.imageDataUrl) {
      documentParts.push({ type: "text", text: `تصویر پیوست: ${file.name}` });
      documentParts.push({ type: "image_url", image_url: { url: file.imageDataUrl } });
    }
    const pdf = pdfs[index];
    if (pdf) documentParts.push({
      type: "input_file", filename: file.name, file_data: `data:application/pdf;base64,${pdf.toString("base64")}`,
    });
  }
  return { files, attachmentStatus, documentParts };
}
