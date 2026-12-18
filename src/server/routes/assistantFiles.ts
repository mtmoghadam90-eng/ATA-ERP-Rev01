import type { Request, Response } from "express";
import multer from "multer";
import { createRequestSlots, readRequestBody, refuseBody } from "../requestBodies";
import { loadAssistantConfig } from "../services/assistant/assistantService";
import type { AssistantInputFile } from "../services/assistant/attachments";
import { assistantUnavailableReason } from "../../utils/assistant";
import { advisorLibraryAttachmentProblem, assistantAttachmentProblem, MAX_ADVISOR_ATTACHMENTS, MAX_ASSISTANT_ATTACHMENTS, MAX_ASSISTANT_ATTACHMENT_BATCH_BYTES, MAX_ASSISTANT_ATTACHMENT_BYTES } from "../../utils/assistantAttachments";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "../../utils/uploadLimits";

const MAX_MULTIPART_BYTES = MAX_ASSISTANT_ATTACHMENT_BATCH_BYTES + 160 * 1024;
const attachmentParser = (maxFiles: number, maxFileBytes = MAX_ASSISTANT_ATTACHMENT_BYTES) => multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: {
    fileSize: maxFileBytes + 1,
    files: maxFiles,
    fields: 1,
    fieldSize: 128 * 1024,
    parts: maxFiles + 2,
  },
}).array("attachments", maxFiles);
const parseAttachments = attachmentParser(MAX_ASSISTANT_ATTACHMENTS);
const parseAdvisorAttachments = attachmentParser(MAX_ADVISOR_ATTACHMENTS);
const parseLibraryAttachment = attachmentParser(1, MAX_UPLOAD_BYTES);

const takeAttachmentSlot = createRequestSlots(2);

/** The caller authenticates before reading and holds the slot until processing ends. */
export async function readAssistantFiles(req: Request, res: Response, advisor: boolean | "library" = false): Promise<{
  attachments: AssistantInputFile[];
  release: (() => void) | null;
} | null> {
  if (!req.is("multipart/form-data")) return { attachments: [], release: null };
  const config = await loadAssistantConfig();
  if (!config.enabled) {
    refuseBody(req, res, 503, assistantUnavailableReason(config, false));
    return null;
  }
  const release = takeAttachmentSlot();
  if (!release) {
    refuseBody(req, res, 429, "درخواست‌های دارای پیوست در حال پردازش‌اند. کمی صبر کنید و دوباره تلاش کنید.");
    return null;
  }
  let handedOff = false;
  try {
    const library = advisor === "library";
    const wireLimit = library ? MAX_UPLOAD_BYTES + 160 * 1024 : MAX_MULTIPART_BYTES;
    if (Number(req.headers["content-length"]) > wireLimit) {
      refuseBody(req, res, 413, "حجم پیوست‌های درخواست بیش از حد مجاز است.");
      return null;
    }
    try {
      const parser = library ? parseLibraryAttachment : advisor ? parseAdvisorAttachments : parseAttachments;
      if (!await readRequestBody(req, res, parser, { timeoutMs: 120_000, wireLimit })) return null;
    } catch (err) {
      const oversized = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE";
      refuseBody(req, res, oversized ? 413 : 400, oversized
        ? `حجم هر پیوست نباید بیشتر از ${library ? MAX_UPLOAD_LABEL : "۱۲ مگابایت"} باشد.`
        : library ? "در هر نوبت بارگذاری یک فایل معتبر ارسال کنید." :
          advisor ? "پیام و حداکثر ۱۰ فایل معتبر ارسال کنید." : "پیام و حداکثر ۳ فایل معتبر ارسال کنید.");
      return null;
    }
    const attachments: AssistantInputFile[] = [];
    for (const file of (req.files as Express.Multer.File[] | undefined) ?? []) {
      const name = file.originalname.slice(-255);
      const problem = (library ? advisorLibraryAttachmentProblem : assistantAttachmentProblem)({ name, size: file.size });
      if (problem) {
        refuseBody(req, res, 400, problem);
        return null;
      }
      attachments.push({ name, buffer: file.buffer });
    }
    handedOff = true;
    return { attachments, release };
  } finally {
    if (!handedOff) release();
  }
}
