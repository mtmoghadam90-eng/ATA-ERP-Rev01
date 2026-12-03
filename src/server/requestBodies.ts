import express, { type Request, type Response, type RequestHandler } from "express";
import type { AuthUser } from "./auth";

const MiB = 1024 * 1024;
const MAX_REJECTION_DRAIN_BYTES = 64 * 1024;
const REJECTION_DRAIN_MS = 500;
const PUBLIC_ACTIONS = new Set(["/api/login", "/api/change-password", "/api/logout"]);
const LARGE_ACTIONS = new Set([
  "POST /api/customers/import",
  "POST /api/ad-campaigns/import",
  "PUT /api/settings",
]);

export type AuthenticateRequest = (req: Request, res: Response) => Promise<AuthUser | null>;

export function createRequestSlots(capacity: number): () => (() => void) | null {
  let active = 0;
  return () => {
    if (active >= capacity) return null;
    active++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      active--;
    };
  };
}

export function refuseBody(req: Request, res: Response, status: number, error: string): void {
  if (res.headersSent || res.destroyed) return;
  if (!req.complete) res.set("Connection", "close");
  if (status === 429) res.set("Retry-After", "2");
  res.status(status).json({ success: false, error });
}

function discardSmallRejectedBody(req: Request): Promise<void> {
  if (req.complete || req.destroyed) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      req.off("end", done);
      req.off("close", done);
      resolve();
    };
    const timer = setTimeout(done, REJECTION_DRAIN_MS);
    timer.unref();
    req.once("end", done);
    req.once("close", done);
    req.resume();
  });
}

export async function authenticateBeforeBody(
  req: Request, res: Response, authenticate: AuthenticateRequest,
): Promise<AuthUser | null> {
  // A rejected sender must leave the connection instead of continuing to send
  // unread data. Keep the normal connection behavior for accepted requests.
  const closeOnRefusal = !req.complete && !res.hasHeader("Connection");
  if (closeOnRefusal) res.set("Connection", "close");
  const user = await authenticate(req, res);
  if (!user || res.destroyed || req.aborted) return null;
  if (closeOnRefusal) res.removeHeader("Connection");
  return user;
}

export function readRequestBody(
  req: Request, res: Response, parser: RequestHandler,
  options: { timeoutMs: number; wireLimit?: number },
): Promise<boolean> {
  if (req.aborted || res.destroyed) return Promise.resolve(false);
  return new Promise((resolve, reject) => {
    let interrupted = false;
    let received = 0;
    const stop = (status: number, message: string) => {
      if (interrupted) return;
      interrupted = true;
      req.off("data", countBytes);
      refuseBody(req, res, status, message);
    };
    const wireLimit = options.wireLimit;
    const countBytes = (chunk: Buffer) => {
      received += chunk.length;
      if (wireLimit !== undefined && received > wireLimit) stop(413, "حجم درخواست بیش از حد مجاز است.");
    };
    if (wireLimit !== undefined) req.on("data", countBytes);
    const timer = setTimeout(() => stop(408, "زمان ارسال درخواست به پایان رسید. دوباره تلاش کنید."), options.timeoutMs);
    timer.unref();
    const done: express.NextFunction = (err?: unknown) => {
      clearTimeout(timer);
      req.off("data", countBytes);
      if (interrupted || res.destroyed || req.aborted) resolve(false);
      else if (err) reject(err);
      else resolve(true);
    };
    try {
      parser(req, res, done);
    } catch (err) {
      done(err);
    }
  });
}

function jsonTier(bytes: number, capacity: number, timeoutMs: number, label: string) {
  return {
    bytes,
    takeSlot: createRequestSlots(capacity),
    parse: express.json({ limit: bytes, inflate: false }),
    timeoutMs,
    label,
  };
}

export function registerJsonIntake(app: express.Express, authenticate: AuthenticateRequest): void {
  const publicJson = jsonTier(8 * 1024, 12, 10_000, "۸ کیلوبایت");
  const json = jsonTier(8 * MiB, 8, 30_000, "۸ مگابایت");
  // Imports and the legacy full settings document can still use the old limit.
  const largeJson = jsonTier(50 * MiB, 1, 60_000, "۵۰ مگابایت");

  app.use(async (req, res, next) => {
    const path = req.path.toLowerCase().replace(/\/$/, "");
    if (!path.startsWith("/api/") || ["GET", "HEAD", "OPTIONS"].includes(req.method) || !req.is("application/json")) {
      next();
      return;
    }
    const isPublic = req.method === "POST" && PUBLIC_ACTIONS.has(path);
    const tier = isPublic ? publicJson : LARGE_ACTIONS.has(`${req.method} ${path}`) ? largeJson : json;
    const release = tier.takeSlot();
    if (!release) {
      refuseBody(req, res, 429, "درخواست‌های هم‌زمان زیاد است. کمی صبر کنید و دوباره تلاش کنید.");
      return;
    }
    res.once("finish", release);
    res.once("close", release);
    try {
      if (!isPublic && !await authenticateBeforeBody(req, res, authenticate)) return;
      const length = Number(req.headers["content-length"]);
      if (length > tier.bytes) {
        // A small, already framed request can be discarded within a fixed
        // budget. Closing while it is still arriving can reset the connection
        // on Windows before the client receives the 413.
        if (length <= MAX_REJECTION_DRAIN_BYTES) await discardSmallRejectedBody(req);
        refuseBody(req, res, 413, `حجم درخواست نباید بیشتر از ${tier.label} باشد.`);
        return;
      }
      if (await readRequestBody(req, res, tier.parse, tier)) next();
    } catch (err) {
      const error = err as { type?: string; status?: number };
      if (error.status === 413) {
        refuseBody(req, res, 413, `حجم درخواست نباید بیشتر از ${tier.label} باشد.`);
      } else if (error.status === 415) {
        refuseBody(req, res, 415, "قالب یا فشرده‌سازی بدنهٔ درخواست پشتیبانی نمی‌شود.");
      } else if (error.status === 400) {
        refuseBody(req, res, 400, "بدنهٔ JSON درخواست نامعتبر است.");
      } else {
        next(err);
      }
    }
  });
}
