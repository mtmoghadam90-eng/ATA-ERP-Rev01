import { canSeeCosts, hasPermission } from "../auth";
import { PURCHASE_ORDER_DOCUMENT_FOLDER } from "../../utils/purchaseOrderDocuments";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import type express from "express";
import multer from "multer";
import sharp from "sharp";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "../../utils/uploadLimits";
import { SPEC_IMAGE_FOLDER } from "../../utils/specImages";
import { UPLOADS_DIR, resolveUploadPath, saveUploadInfo } from "../uploadsDir";
import { authenticateBeforeBody, createRequestSlots, readRequestBody, refuseBody, type AuthenticateRequest } from "../requestBodies";
import { accessibleUpload } from "../services/uploadAccess";
import { sendError, type RouteDeps } from "./types";

export function rasterMime(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  const signature = bytes.toString("ascii", 0, 6);
  if (signature === "GIF87a" || signature === "GIF89a") return "image/gif";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.toString("ascii", 4, 12) === "ftypavif" || bytes.toString("ascii", 4, 12) === "ftypavis") return "image/avif";
  if (bytes.toString("ascii", 0, 4) === "II*\0" || bytes.toString("ascii", 0, 4) === "MM\0*") return "image/tiff";
  return null;
}

async function fileRasterMime(filePath: string): Promise<string | null> {
  const file = await fs.promises.open(filePath, "r");
  const header = Buffer.alloc(12);
  try {
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    return rasterMime(header.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
}

async function sendUpload(
  res: express.Response, filePath: string, options: { logo?: boolean; name?: string } = {},
): Promise<void> {
  const mime = await fileRasterMime(filePath);
  if (options.logo && !mime) {
    res.status(404).end();
    return;
  }

  res.set({
    "Cache-Control": "private, no-store",
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (!mime) {
    if (options.name) res.attachment(options.name);
    else res.set("Content-Disposition", "attachment");
  }
  res.type(mime ?? "application/octet-stream");
  res.sendFile(filePath, { cacheControl: false }, (err) => {
    if (!err) return;
    if (res.headersSent) res.destroy();
    else res.status((err as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 500).end();
  });
}

export async function sendBrandLogo(res: express.Response, logo: string | null): Promise<void> {
  const filePath = resolveUploadPath(logo);
  if (!filePath) { res.status(404).end(); return; }
  await sendUpload(res, filePath, { logo: true });
}

const MAX_MULTIPART_BYTES = MAX_UPLOAD_BYTES + 64 * 1024;
const UPLOAD_TOO_LARGE = `حجم فایل نباید بیشتر از ${MAX_UPLOAD_LABEL} باشد.`;

export function registerUploadWrites(app: express.Express, authenticate: AuthenticateRequest): void {
  const takeSlot = createRequestSlots(4);
  app.post("/api/upload", async (req, res) => {
    const release = takeSlot();
    if (!release) {
      refuseBody(req, res, 429, "بارگذاری‌های هم‌زمان زیاد است. کمی صبر کنید و دوباره تلاش کنید.");
      return;
    }
    let tempDir: string | undefined;
    try {
      const user = await authenticateBeforeBody(req, res, authenticate);
      if (!user) return;
      const folder = String(req.query.folder ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
      if (folder === PURCHASE_ORDER_DOCUMENT_FOLDER && (!hasPermission(user, "purchaseOrders") || !canSeeCosts(user))) {
        refuseBody(req, res, 403, "شما دسترسی بارگذاری مدرک سفارش خرید را ندارید.");
        return;
      }
      if (!req.is("multipart/form-data")) {
        refuseBody(req, res, 400, "فایلی بارگذاری نشده است.");
        return;
      }
      if (Number(req.headers["content-length"]) > MAX_MULTIPART_BYTES) {
        refuseBody(req, res, 413, UPLOAD_TOO_LARGE);
        return;
      }

      // Stream the file to a private scratch directory. Buffers kept in JS
      // memory are limited to headers and the small, resized image output.
      tempDir = await fs.promises.mkdtemp(path.join(tmpdir(), "ata-erp-upload-"));
      if (req.aborted || res.destroyed) return;
      const parser = multer({
        storage: multer.diskStorage({ destination: tempDir }),
        defParamCharset: "utf8",
        // Busboy signals the limit on reaching it. Leave one byte so a file
        // of exactly MAX_UPLOAD_BYTES is accepted by both server and client.
        limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 1, fields: 0, parts: 2 },
      }).single("file");
      try {
        if (!await readRequestBody(req, res, parser, { timeoutMs: 120_000, wireLimit: MAX_MULTIPART_BYTES })) return;
      } catch (err) {
        if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
          refuseBody(req, res, 413, UPLOAD_TOO_LARGE);
        } else if ((err as NodeJS.ErrnoException).code && !(err instanceof multer.MulterError)) {
          sendError(res, err, "read upload");
        } else {
          refuseBody(req, res, 400, "در هر درخواست فقط یک فایل معتبر بارگذاری کنید.");
        }
        return;
      }

      const file = req.file;
      if (!file) {
        refuseBody(req, res, 400, "فایلی بارگذاری نشده است.");
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        refuseBody(req, res, 413, UPLOAD_TOO_LARGE);
        return;
      }

      const mime = await fileRasterMime(file.path);
      if (folder === SPEC_IMAGE_FOLDER && !mime) {
        refuseBody(req, res, 415, "برای مشخصات فنی یک فایل تصویری مانند PNG یا JPG انتخاب کنید.");
        return;
      }
      let image: Buffer | undefined;
      let extension = path.extname(file.originalname).toLowerCase();
      if (!/^\.[a-z0-9]{1,16}$/.test(extension)) extension = "";
      if (mime) {
        try {
          const pipeline = sharp(file.path, { limitInputPixels: 50_000_000 })
            .rotate().resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true });
          extension = mime === "image/png" ? ".png" : ".jpg";
          image = await (mime === "image/png"
            ? pipeline.png({ compressionLevel: 8 })
            : pipeline.jpeg({ quality: 80, progressive: true })).toBuffer();
        } catch {
          refuseBody(req, res, 415, "این تصویر قابل پردازش نیست. فایل JPG یا PNG سالم و کوچک‌تر انتخاب کنید.");
          return;
        }
      }
      if (res.destroyed) return;
      const name = `${randomUUID()}${extension}`;
      const relative = folder ? `${folder}/${name}` : name;
      const target = path.join(UPLOADS_DIR, relative);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      if (image) await fs.promises.writeFile(target, image, { flag: "wx" });
      else await fs.promises.copyFile(file.path, target, fs.constants.COPYFILE_EXCL);
      try {
        await saveUploadInfo(target, user.id, file.originalname.slice(0, 255));
      } catch (err) {
        await fs.promises.unlink(target);
        throw err;
      }
      res.json({ success: true, url: `/uploads/${relative}` });
    } catch (err) {
      if (!res.headersSent && !res.destroyed) sendError(res, err, "save upload");
    } finally {
      try {
        if (tempDir) await fs.promises.rm(tempDir, { recursive: true, force: true, maxRetries: 3 });
      } catch (err) {
        console.error("Could not remove upload scratch directory:", err);
      } finally {
        release();
      }
    }
  });
}

export function registerUploadDownloads(app: express.Express, deps: RouteDeps): void {
  app.use("/uploads", async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.status(405).set("Allow", "GET, HEAD").end();
      return;
    }
    try {
      const user = await deps.requireAuth(req, res);
      if (!user) return;
      const upload = await accessibleUpload(`/uploads${req.path}`, user);
      if (!upload) { res.status(404).end(); return; }
      await sendUpload(res, upload.filePath, { name: upload.name });
    } catch (err) {
      sendError(res, err, "download upload");
    }
  });
}
