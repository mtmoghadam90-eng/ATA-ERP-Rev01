import fs from "node:fs";
import type express from "express";
import { resolveUploadPath } from "../uploadsDir";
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

async function sendUpload(
  res: express.Response, filePath: string, options: { logo?: boolean; name?: string } = {},
): Promise<void> {
  const file = await fs.promises.open(filePath, "r");
  const header = Buffer.alloc(12);
  let mime: string | null;
  try {
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    mime = rasterMime(header.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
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
