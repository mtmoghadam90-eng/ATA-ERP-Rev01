import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { MAX_UPLOAD_BYTES } from "../../../utils/uploadLimits";
import { categoryKey } from "../../../utils/productCategories";
import { UPLOADS_DIR } from "../../uploadsDir";
import type { AssistantInputFile, ReadableAttachment } from "./attachments";

export interface AdvisorDocument extends ReadableAttachment {
  originalId?: string;
  fingerprint?: string;
}

// The dot in this folder keeps it outside the valid /uploads URL namespace.
// Only an authorized advisor session can supply the document reference.
const libraryDir = path.join(UPLOADS_DIR, ".advisor-library");
const originalPath = (id: string | undefined) => id && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)
  ? path.join(libraryDir, id) : undefined;

export function advisorFileFingerprint(file: AssistantInputFile) {
  return createHash("sha256").update(file.name).update("\0").update(file.buffer).digest("hex");
}

export function uniqueAdvisorFileName(name: string, documents: readonly AdvisorDocument[]) {
  const taken = new Set(documents.map(file => file.name));
  if (!taken.has(name)) return name;
  const extension = path.extname(name);
  const stem = name.slice(0, name.length - extension.length);
  let suffix = 2;
  while (taken.has(`${stem} (${suffix})${extension}`)) suffix++;
  return `${stem} (${suffix})${extension}`;
}

export async function saveAdvisorOriginal(file: AssistantInputFile) {
  const id = randomUUID();
  await fs.mkdir(libraryDir, { recursive: true, mode: 0o700 });
  await fs.writeFile(originalPath(id)!, file.buffer, { flag: "wx", mode: 0o600 });
  return id;
}

export async function readAdvisorOriginal(file: AdvisorDocument) {
  const filename = originalPath(file.originalId);
  if (!filename) return null;
  try {
    const stat = await fs.stat(filename);
    if (!stat.isFile() || stat.size > MAX_UPLOAD_BYTES) return null;
    return { name: file.name, buffer: await fs.readFile(filename) };
  } catch {
    return null;
  }
}

export async function removeAdvisorOriginal(id: string | undefined) {
  const filename = originalPath(id);
  if (filename) await fs.rm(filename, { force: true });
}

const termsOf = (query: string) => [...new Set(categoryKey(query).split(/[^\p{L}\p{N}_.-]+/u)
  .filter(word => word.length >= 2 && !["این", "های", "برای", "است", "مانند", "کدام", "چند", "فایل", "مورد"].includes(word)))].slice(0, 25);

function relevance(text: string, terms: string[]) {
  const search = categoryKey(text);
  return terms.reduce((score, term) => score + (search.includes(term) ? 1 : 0), 0);
}

export function advisorDocumentList(files: readonly AdvisorDocument[], page: number, query = "") {
  const terms = termsOf(query);
  const all = files.map((file, index) => {
    const score = relevance(file.name, terms) * 3 + relevance(file.text ?? "", terms);
    return { index: index + 1, name: file.name, score, originalAvailable: !!file.originalId, indexed: !!file.text };
  });
  const ranked = terms.length ? all.filter(file => file.score > 0).sort((a, b) => b.score - a.score || a.index - b.index) : all;
  const start = (page - 1) * 12;
  return { page, total: ranked.length, files: ranked.slice(start, start + 12).map(({ score: _score, ...file }) => file) };
}

/** Give each request a bounded preview and leave full file text available by page. */
export function advisorDocumentPreview(files: readonly AdvisorDocument[], question: string) {
  const terms = termsOf(question);
  return files.map((file, index) => ({
    file, index, score: relevance(file.name, terms) * 3 + relevance(file.text ?? "", terms),
  })).sort((a, b) => b.score - a.score || b.index - a.index).slice(0, 5).map(({ file, index }) => {
    const text = file.text ?? "";
    const lower = text.toLowerCase();
    const hit = terms.map(term => lower.indexOf(term)).find(position => position >= 0);
    const start = Math.max(0, (hit ?? 0) - 320);
    return {
      name: file.name,
      text: text ? JSON.stringify({ index: index + 1, excerpt: text.slice(start, start + 2400),
        more: start > 0 || text.length > start + 2400 }) : undefined,
      problem: file.problem,
    };
  });
}

export function advisorDocumentPage(file: AdvisorDocument, page: number) {
  const offset = (page - 1) * 8000;
  const text = file.text ?? "";
  return { name: file.name, page, text: text.slice(offset, offset + 8000),
    more: text.length > offset + 8000, problem: file.problem, originalAvailable: !!file.originalId };
}

export function advisorHistoryPage(
  turns: readonly { role: string; content: string }[], page: number, query = "",
) {
  const terms = termsOf(query);
  const matches = turns.map(({ role, content }, index) => ({ index: index + 1, role, content, score: relevance(content, terms) }))
    .filter(turn => !terms.length || turn.score > 0)
    .sort((a, b) => b.score - a.score || b.index - a.index);
  const start = (page - 1) * 6;
  return { page, total: matches.length, turns: matches.slice(start, start + 6).map(({ score: _score, content, ...turn }) => ({
    ...turn, text: content.slice(0, 1700), shortened: content.length > 1700,
  })) };
}
