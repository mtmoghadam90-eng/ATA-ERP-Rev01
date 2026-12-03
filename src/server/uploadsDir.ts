import path from "path";
import fs from "fs";

/**
 * Where uploaded files live, and the one place that maps a `/uploads/...` URL
 * back to a path on disk.
 *
 * Both halves have to agree or the guard is worthless: `/api/upload` writes
 * here, and the satisfaction-letter zip reads back out of here. A second
 * `path.join(process.cwd(), "uploads")` written next to the reader would be
 * correct right up until one of them moved.
 */
export const UPLOADS_DIR = path.join(process.cwd(), "uploads");
const UPLOAD_URL = /^\/uploads\/(?:[a-zA-Z0-9_-]+\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export function isUploadUrl(value: unknown): value is string {
  return typeof value === "string" && value.length <= 500 && value.trim() === value && UPLOAD_URL.test(value);
}

const UPLOAD_DRAFT_MS = 2 * 60 * 60 * 1000;
const metadataPath = (filePath: string) => `${filePath}.upload-info.json`;

export async function saveUploadInfo(filePath: string, ownerId: string, name: string): Promise<void> {
  await fs.promises.writeFile(metadataPath(filePath), JSON.stringify({ ownerId, name, createdAt: Date.now() }), {
    flag: "wx", mode: 0o600,
  });
}

export async function readUploadInfo(filePath: string): Promise<{ ownerId?: string; name?: string }> {
  try {
    const info = JSON.parse(await fs.promises.readFile(metadataPath(filePath), "utf8"));
    return {
      ownerId: typeof info.createdAt === "number" && Date.now() - info.createdAt < UPLOAD_DRAFT_MS
        ? info.ownerId : undefined,
      name: typeof info.name === "string" ? info.name : undefined,
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

export function ensureUploadsDir(): void {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}

/**
 * Resolves a stored `/uploads/...` URL to a real file, or null.
 *
 * Null covers every reason the file cannot be served: a URL that is not an
 * upload at all (a data: URI, an external link, a `?printModule=` route), one
 * that escapes the uploads directory, and one that simply is not there any
 * more. The caller skips it rather than failing the whole download — a zip of
 * forty letters must not be lost to one deleted file.
 *
 * The containment check is done on the *resolved* path, so `..` segments and
 * URL-encoded ones cannot walk out of the directory: `/uploads/../../.env`
 * resolves outside UPLOADS_DIR and is rejected here even though it looks like
 * an uploads path.
 */
export function resolveUploadPath(url: string | null | undefined): string | null {
  if (!isUploadUrl(url) || url.endsWith(".upload-info.json")) return null;
  const relative = url.slice("/uploads/".length);
  try {
    const root = fs.realpathSync(UPLOADS_DIR);
    const resolved = fs.realpathSync(path.join(root, relative));
    if (resolved !== path.join(root, relative) || !fs.statSync(resolved).isFile()) return null;
    return resolved;
  } catch {
    return null;
  }
}
