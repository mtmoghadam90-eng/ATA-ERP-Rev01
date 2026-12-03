// Loads .env before anything reads process.env (PORT, DATABASE_URL, ERP_SQL_*).
import "dotenv/config";
import { startFileLogging } from "./src/server/logFile";
import { checkSchema, reportSchemaState } from "./src/server/schemaCheck";
import express from "express";
import { randomUUID } from "node:crypto";
import path from "path";
import { createServer as createViteServer } from "vite";
import fs from "fs";
import multer from "multer";
import sharp from "sharp";

// Power BI reporting sync (one-way export into SQL Server)
import { syncToSqlServer, testConnection, readConfigFromEnv } from "./src/reporting/sqlSync";
import { buildReportingTables } from "./src/reporting/flatten";
import { readSqlCollections } from "./src/reporting/loadFromSql";
// Server-side authentication and authorization
import {
  signSession, verifySession, checkKeyAccess, hasPermission,
  parseCookies, buildSessionCookie, buildClearCookie, resolveSessionSecret,
  SESSION_COOKIE, AuthUser, AccessMode,
} from "./src/server/auth";
// Relational data access (SQL Server via Prisma). Every list is paginated; the
// document store these replaced, and its /api/data/:key routes, are gone.
import { registerCustomerRoutes } from "./src/server/routes/customers";
import { registerProjectRoutes } from "./src/server/routes/projects";
import { registerProformaRoutes } from "./src/server/routes/proformas";
import { registerCompetitorRoutes } from "./src/server/routes/competitors";
import { registerAdCampaignRoutes } from "./src/server/routes/adCampaigns";
import { registerReferrerCommissionRoutes } from "./src/server/routes/referrerCommissions";
import { registerMeetingRoutes } from "./src/server/routes/meetings";
import { registerStuckWorkRoutes } from "./src/server/routes/stuckWork";
import { registerWebRfqRoutes } from "./src/server/routes/webRfq";
import { WEB_RFQ_TICK_MS, tickWebRfqs } from "./src/server/services/webRfqService";
import { registerFollowUpRoutes } from "./src/server/routes/followUp";
import { registerProductRoutes } from "./src/server/routes/products";
import { registerSupplierRoutes } from "./src/server/routes/suppliers";
import { registerPurchaseOrderRoutes } from "./src/server/routes/purchaseOrders";
import { registerTransactionRoutes } from "./src/server/routes/transactions";
import { registerTaskRoutes } from "./src/server/routes/tasks";
import { registerInquiryRoutes } from "./src/server/routes/inquiries";
import { registerDeliveryRoutes } from "./src/server/routes/deliveries";
import { registerUserRoutes } from "./src/server/routes/users";
import { registerAdminRoutes } from "./src/server/routes/admin";
import { rasterMime, registerUploadDownloads } from "./src/server/routes/uploads";
import { sendError } from "./src/server/routes/types";
import { registerActivityRoutes } from "./src/server/routes/activities";
import { registerNotificationRoutes } from "./src/server/routes/notifications";
import { registerDashboardRoutes } from "./src/server/routes/dashboard";
import { registerMessagingRoutes } from "./src/server/routes/messaging";
import { registerCampaignRoutes } from "./src/server/routes/campaigns";
import { registerAssistantRoutes } from "./src/server/routes/assistant";
import { registerApiTokenRoutes } from "./src/server/routes/apiTokens";
import { authenticateToken } from "./src/server/services/apiTokenService";
import { parseBearer, pathClosedToTokens, scopeAllowsMethod } from "./src/utils/apiTokens";
import { processQueue, replanQueuedMessages } from "./src/server/services/messaging/messageService";
import { pollInbox } from "./src/server/services/messaging/inboxService";
import { ensureWhatsappRestored } from "./src/server/services/messaging/whatsappTransport";
import { ensureTelegramSessionRestored } from "./src/server/services/messaging/telegramTransport";
import { installTelegramCredentials } from "./src/server/services/messaging/telegramCredentials";
import { scrapeRates } from "./src/server/rateSource";
import { ensureRatesFresh } from "./src/server/services/rateRefresh";
import { refreshHolidayCache } from "./src/server/services/holidayService";
import { ensureSettingsPatches } from "./src/server/settings";
import { ensureWorkflowSweepRanToday, runDueWorkflows } from "./src/server/services/workflowSweep";
import { ensureDueRemindersRanToday } from "./src/server/services/dueReminderSweep";
import { ensureHolidayYearNoticeRanToday } from "./src/server/services/holidayYearNotice";
import { isDbConfigured, pingDb, disconnectDb } from "./src/server/db";
import { UPLOADS_DIR, ensureUploadsDir, saveUploadInfo } from "./src/server/uploadsDir";
import { accessibleUpload, requestedUploadUrls } from "./src/server/services/uploadAccess";
import { recalculateCustomerValueNow, refreshPreVatProfitMetricsOnce } from "./src/server/services/customerValueRecalc";
import { authenticateUser, findAuthUser } from "./src/server/services/userService";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "./src/utils/uploadLimits";

/**
 * Where the session-signing secret is kept.
 *
 * It used to live inside database.json, which was also the application's data
 * store; that store is gone, but the secret still has to survive a restart or
 * every open session would be invalidated on every deploy. So it gets a file of
 * its own — a single opaque string, no business data.
 *
 * Setting ERP_SESSION_SECRET in the environment takes precedence and skips the
 * file entirely, which is the better arrangement for a real deployment.
 */
const SECRET_PATH = process.env.ERP_SECRET_PATH
  ? path.resolve(process.env.ERP_SECRET_PATH)
  : path.join(process.cwd(), ".session-secret");

function readStoredSecret(): string | undefined {
  try {
    if (fs.existsSync(SECRET_PATH)) {
      const raw = fs.readFileSync(SECRET_PATH, "utf-8").trim();
      return raw || undefined;
    }
  } catch (err) {
    console.error("Failed to read the session secret:", err);
  }
  return undefined;
}

/** Atomic write, so a crash mid-write cannot leave a truncated secret. */
function writeStoredSecret(secret: string): void {
  const tmpPath = `${SECRET_PATH}.tmp`;
  fs.writeFileSync(tmpPath, secret, "utf-8");
  fs.renameSync(tmpPath, SECRET_PATH);
}

async function startServer() {
  // Before anything else, so a failure during startup is on record too.
  const logFile = startFileLogging();

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  ensureUploadsDir();

  // Parse JSON bodies
  app.use(express.json({ limit: "50mb" }));

  // Multer config for file upload
  const storage = multer.memoryStorage();
  const upload = multer({
    storage: storage,
    limits: {
      // The same figure the browser and the two checks below use.
      fileSize: MAX_UPLOAD_BYTES,
    }
  });

  app.post("/api/upload", upload.single("file"), async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: "فایلی بارگذاری نشده است." });
      }

      const { originalname, buffer } = req.file;
      if (buffer.length > MAX_UPLOAD_BYTES) {
        return res.status(413).json({ success: false, error: `حجم فایل نباید بیشتر از ${MAX_UPLOAD_LABEL} باشد.` });
      }
      const mime = rasterMime(buffer);
      let data = buffer;
      let ext = path.extname(originalname).toLowerCase();
      if (!/^\.[a-z0-9]{1,16}$/.test(ext)) ext = "";
      if (mime) {
        try {
          const pipeline = sharp(buffer).rotate().resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true });
          if (mime === "image/png") {
            ext = ".png";
            data = await pipeline.png({ compressionLevel: 8 }).toBuffer();
          } else {
            ext = ".jpg";
            data = await pipeline.jpeg({ quality: 80, progressive: true }).toBuffer();
          }
        } catch {
          return res.status(415).json({ success: false, error: "این تصویر قابل پردازش نیست. فایل JPG یا PNG سالم انتخاب کنید." });
        }
      }
      const subfolder = String(req.query.folder ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
      const name = `${randomUUID()}${ext}`;
      const relative = subfolder ? `${subfolder}/${name}` : name;
      const targetPath = path.join(UPLOADS_DIR, relative);
      await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.promises.writeFile(targetPath, data, { flag: "wx" });
      try {
        // Keep the original name for downloads; it never participates in a path.
        // The browser sends UTF-8 in the multipart filename; Busboy reads Latin-1 by default.
        const utf8Name = Buffer.from(originalname, "latin1").toString("utf8");
        const filename = utf8Name.includes("\uFFFD") || /[^\x00-\xFF]/.test(originalname) ? originalname : utf8Name;
        await saveUploadInfo(targetPath, user.id, filename.slice(0, 255));
      } catch (err) {
        await fs.promises.unlink(targetPath);
        throw err;
      }
      const fileUrl = `/uploads/${relative}`;
      res.json({ success: true, url: fileUrl });
    } catch (err: any) {
      console.error("Upload error:", err);
      res.status(500).json({ success: false, error: "خطا در بارگذاری فایل در سرور" });
    }
  });

  // Existing rates API
  /**
   * Today's rates, scraped and returned without being stored.
   *
   * Kept for callers that want to look without writing; the screen that
   * refreshes the stored rates uses POST /api/exchange-rates/refresh, which
   * scrapes and saves in the one call.
   */
  app.get("/api/rates", async (req, res) => {
    if (!await requireAuth(req, res)) return;
    const { rates, failedCurrencies } = await scrapeRates();
    res.json({
      success: true,
      rates,
      failedCurrencies,
      timestamp: new Date().toISOString()
    });
  });

  /* ------------------------- authentication ------------------------- */

  const SESSION_SECRET = resolveSessionSecret(readStoredSecret, writeStoredSecret);

  /**
   * Resolves the caller from their session cookie. The user record is re-read on
   * every request so permission changes, deletions and `sessionEpoch` bumps take
   * effect immediately rather than at next login.
   */
  const getAuthUser = async (req: express.Request): Promise<AuthUser | null> => {
    const cookies = parseCookies(req.headers.cookie);
    const payload = verifySession(cookies[SESSION_COOKIE], SESSION_SECRET);
    if (!payload) return null;

    // From SQL, which is where accounts, permissions and sessionEpoch live.
    // This read erp_users out of the document store while login authenticated
    // against SQL: the two agreed only because both were seeded from the same
    // constants, so an account created in the users screen could sign in and
    // then be refused by every request, and a permission change or a
    // deactivation made in the UI had no effect on what anyone could reach.
    const user = await findAuthUser(payload.uid);
    if (!user) return null;
    if ((user.sessionEpoch || 0) !== (payload.epoch || 0)) return null;

    const { sessionEpoch: _epoch, ...safe } = user;
    return safe as AuthUser;
  };

  /**
   * Resolves the caller from an `Authorization: Bearer` API token.
   *
   * The whole third-party story is this branch. A token authenticates as one of
   * the real users, and every route below then applies the same
   * `checkKeyAccess` it applies to a browser — so n8n, or anything else, drives
   * the existing API under an existing account's permissions rather than
   * through a parallel surface with a permission model of its own to keep in
   * step.
   *
   * Two limits belong here rather than in the routes. A read-only token is
   * refused by **method**, because enumerating the write routes would be a list
   * to maintain and the endpoint nobody remembers to add is the one that
   * matters; and a handful of paths are closed to tokens outright — a
   * credential must not be able to mint or revoke credentials, and it must not
   * be able to press the assistant's confirm button, which exists to mean "a
   * person looked at this".
   *
   * Returns `handled: true` when it has already answered, so the cookie path is
   * not tried for a caller who plainly meant to use a token.
   */
  const authFromBearer = async (
    req: express.Request,
    res: express.Response,
  ): Promise<{ handled: boolean; user: AuthUser | null }> => {
    const raw = parseBearer(req.headers.authorization);
    if (!raw) return { handled: false, user: null };

    /*
     * A failure here answers, rather than escaping into Express.
     *
     * An async handler that rejects in Express 4 sends nothing at all, so the
     * integration's socket simply hangs — the worst way for "the database is
     * down" to reach an automation platform, which will sit on it until its own
     * timeout and report nothing useful.
     */
    let identity: Awaited<ReturnType<typeof authenticateToken>>;
    try {
      identity = await authenticateToken(raw);
    } catch (err) {
      console.error("[api] token authentication failed:", err);
      res.status(503).json({
        success: false,
        error: "بررسی توکن ممکن نشد؛ ارتباط با پایگاه داده برقرار نیست.",
      });
      return { handled: true, user: null };
    }

    if ("error" in identity) {
      res.status(401).json({ success: false, error: identity.error, code: "UNAUTHENTICATED" });
      return { handled: true, user: null };
    }

    if (pathClosedToTokens(req.path)) {
      res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        error: "این بخش با توکن API قابل استفاده نیست و باید از داخل برنامه انجام شود.",
      });
      return { handled: true, user: null };
    }

    if (!scopeAllowsMethod(identity.scope, req.method)) {
      res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        error: `توکن «${identity.tokenName}» فقط اجازه‌ی خواندن دارد.`,
      });
      return { handled: true, user: null };
    }

    return { handled: true, user: identity.user };
  };

  /** Rejects unauthenticated callers. */
  const requireAuth = async (
    req: express.Request,
    res: express.Response,
  ): Promise<AuthUser | null> => {
    const bearer = await authFromBearer(req, res);
    const user = bearer.handled ? bearer.user : await getAuthUser(req);
    if (!user) {
      if (bearer.handled) return null;
      res.status(401).json({
        success: false,
        error: "برای دسترسی به این بخش باید وارد سامانه شوید.",
        code: "UNAUTHENTICATED",
      });
      return null;
    }
    // An upload path is not proof of access. Validate it before a write can
    // give an existing private file a second, more broadly visible reference.
    if (!user.isSystemAdmin && req.is("application/json") && !["GET", "HEAD"].includes(req.method)) {
      try {
        for (const url of requestedUploadUrls(req.body)) {
          if (await accessibleUpload(url, user)) continue;
          res.status(403).json({ success: false, error: "شما به یکی از فایل‌های پیوست دسترسی ندارید." });
          return null;
        }
      } catch (err) {
        sendError(res, err, "validate upload references");
        return null;
      }
    }
    return user;
  };

  /** Rejects callers without permission on a collection. */
  const requireKeyAccess = async (
    req: express.Request,
    res: express.Response,
    key: string,
    mode: AccessMode,
  ): Promise<AuthUser | null> => {
    const user = await requireAuth(req, res);
    if (!user) return null;
    const denial = checkKeyAccess(user, key, mode);
    if (denial) {
      res.status(403).json({ success: false, error: denial, code: "FORBIDDEN" });
      return null;
    }
    return user;
  };




  /**
   * Liveness probe for deployment scripts and monitoring.
   * Deliberately unauthenticated and free of any data — it only reports that the
   * process is up and serving, so a health check never needs a session.
   */
  app.get("/api/health", (req, res) => {
    res.json({ ok: true, uptimeSec: Math.round(process.uptime()) });
  });

  /**
   * Database connectivity, for diagnosing a bad DATABASE_URL after deployment.
   * Gated: the error text names the server and database.
   */
  app.get("/api/db-health", async (req, res) => {
    if (!await requireAuth(req, res)) return;
    if (!isDbConfigured()) {
      return res.json({ ok: false, configured: false, error: "DATABASE_URL تنظیم نشده است." });
    }
    const result = await pingDb();
    // Reachable is not the same as correct. A database missing a migration
    // answers every ping happily while one module 500s on everything.
    const schema = await checkSchema();
    res.status(result.ok ? 200 : 503).json({
      configured: true,
      ...result,
      migrations: {
        applied: schema.applied.length,
        expected: schema.expected.length,
        missing: schema.missing,
        ...(schema.error ? { error: schema.error } : {}),
      },
    });
  });

  // Relational endpoints. Registered after the auth helpers exist, since they
  // close over the session secret and the user store.
  /**
   * Replaces the caller's cookie after their own `sessionEpoch` moved.
   *
   * The epoch is bumped to invalidate sessions already issued — the point of a
   * password change. But it invalidates the browser doing the changing too, so
   * without this the user was thrown out mid-operation and told their session
   * had expired, over a change that had already been saved.
   */
  const reissueSession = (res: express.Response, userId: string, epoch: number): void => {
    const token = signSession({ uid: userId, iat: Date.now(), epoch }, SESSION_SECRET);
    res.setHeader("Set-Cookie", buildSessionCookie(token));
  };

  const routeDeps = { requireAuth, requireKeyAccess, reissueSession };
  registerUploadDownloads(app, routeDeps);
  registerAssistantRoutes(app, routeDeps);
  registerApiTokenRoutes(app, routeDeps);
  registerCustomerRoutes(app, routeDeps);
  registerProjectRoutes(app, routeDeps);
  registerProformaRoutes(app, routeDeps);
  registerCompetitorRoutes(app, routeDeps);
  registerAdCampaignRoutes(app, routeDeps);
  registerReferrerCommissionRoutes(app, routeDeps);
  registerMeetingRoutes(app, routeDeps);
  registerStuckWorkRoutes(app, routeDeps);
  registerWebRfqRoutes(app, routeDeps);
  registerFollowUpRoutes(app, routeDeps);
  registerProductRoutes(app, routeDeps);
  registerSupplierRoutes(app, routeDeps);
  registerPurchaseOrderRoutes(app, routeDeps);
  registerTransactionRoutes(app, routeDeps);
  registerTaskRoutes(app, routeDeps);
  registerInquiryRoutes(app, routeDeps);
  registerDeliveryRoutes(app, routeDeps);
  registerUserRoutes(app, routeDeps);
  registerAdminRoutes(app, routeDeps);
  registerActivityRoutes(app, routeDeps);
  registerNotificationRoutes(app, routeDeps);
  registerDashboardRoutes(app, routeDeps);
registerMessagingRoutes(app, routeDeps);
registerCampaignRoutes(app, routeDeps);

  /**
   * Who am I? Lets the client restore its session on reload.
   *
   * Goes through `requireAuth` rather than the cookie alone so an integration
   * can point a token at it and see which account it is acting as — the first
   * thing anybody wiring up n8n needs, and the honest place to find it out.
   */
  app.get("/api/me", async (req, res) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    res.json({ success: true, user });
  });

  /** Ends the session. */
  app.post("/api/logout", (req, res) => {
    res.setHeader("Set-Cookie", buildClearCookie());
    res.json({ success: true });
  });

  /* ------------------ Power BI reporting sync ------------------ */


  /** Verifies the SQL Server connection without writing anything. */
  app.get("/api/report/sql-test", async (req, res) => {
    const u = await requireAuth(req, res);
    if (!u) return;
    if (!hasPermission(u, "settings")) {
      return res.status(403).json({ ok: false, error: "دسترسی به تنظیمات گزارش‌گیری مجاز نیست." });
    }
    const cfg = readConfigFromEnv();
    if (!cfg) {
      return res.status(400).json({
        ok: false,
        error:
          "اتصال SQL Server تنظیم نشده است. متغیرهای ERP_SQL_SERVER و ERP_SQL_DATABASE را در فایل .env مقدار دهید.",
      });
    }
    res.json(await testConnection(cfg));
  });

  /**
   * Runs the day's time-based workflow rules now.
   *
   * The sweep runs itself once a day at the first sign-in; this is the button
   * beside the rule editor, so somebody who has just written a rule can see it
   * work rather than waiting for tomorrow. Firing stays once-per-record either
   * way — see services/workflowSweep.ts.
   */
  app.post("/api/workflows/run-due", async (req, res) => {
    const u = await requireAuth(req, res);
    if (!u) return;
    if (!hasPermission(u, "settings")) {
      return res.status(403).json({ success: false, error: "اجرای قوانین زمان‌بندی‌شده مجاز نیست." });
    }
    try {
      const fired = await runDueWorkflows();
      res.json({ success: true, fired });
    } catch (err) {
      console.error("[api] POST /api/workflows/run-due:", (err as Error)?.message || err);
      res.status(500).json({ success: false, error: "اجرای قوانین زمان‌بندی‌شده با خطا مواجه شد." });
    }
  });

  /** Runs the one-way sync into the SQL Server reporting schema. */
  app.post("/api/report/sql-sync", async (req, res) => {
    const u = await requireAuth(req, res);
    if (!u) return;
    if (!hasPermission(u, "settings")) {
      return res.status(403).json({ ok: false, error: "اجرای همگام‌سازی گزارش‌گیری مجاز نیست." });
    }
    const cfg = readConfigFromEnv();
    if (!cfg) {
      return res.status(400).json({
        ok: false,
        error:
          "اتصال SQL Server تنظیم نشده است. متغیرهای ERP_SQL_SERVER و ERP_SQL_DATABASE را در فایل .env مقدار دهید.",
      });
    }
    try {
      const result = await syncToSqlServer(await readSqlCollections(), cfg);
      res.status(result.ok ? 200 : 500).json(result);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || String(err) });
    }
  });

  /**
   * Preview of what the sync produces — table names and row counts.
   * Handy for checking the model without a database round-trip.
   */
  app.get("/api/report/preview", async (req, res) => {
    const u = await requireAuth(req, res);
    if (!u) return;
    if (!hasPermission(u, "settings")) {
      return res.status(403).json({ ok: false, error: "دسترسی به پیش‌نمایش گزارش‌گیری مجاز نیست." });
    }
    try {
      const datasets = buildReportingTables(await readSqlCollections());
      res.json({
        ok: true,
        tables: datasets.map((d) => ({
          table: d.table,
          rows: d.rows.length,
          columns: d.rows.length > 0 ? Object.keys(d.rows[0]) : [],
        })),
        totalRows: datasets.reduce((a, d) => a + d.rows.length, 0),
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || String(err) });
    }
  });



  // Login attempt trackers for rate-limiting
  const userLoginAttempts = new Map<string, { count: number; lastAttempt: number }>();
  const ipLoginAttempts = new Map<string, { count: number; lastAttempt: number }>();

  // Login API
  app.post("/api/login", async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ success: false, message: "لطفا نام کاربری و رمز ورود را وارد کنید" });
    }
    const ip = req.ip || (req.headers['x-forwarded-for'] as string) || 'unknown';
    const now = Date.now();

    const userKey = `${ip}:${username.toLowerCase()}`;
    const ipKey = ip;

    // Check user-specific block (e.g. 5 failed attempts from this IP for this user)
    const userAttempt = userLoginAttempts.get(userKey);
    if (userAttempt && userAttempt.count >= 5 && now - userAttempt.lastAttempt < 5 * 60 * 1000) {
      const remainingTime = Math.ceil((5 * 60 * 1000 - (now - userAttempt.lastAttempt)) / 1000);
      return res.status(429).json({
        success: false,
        message: `تعداد تلاش‌های ناموفق برای این حساب از سیستم شما بیش از حد مجاز است. لطفا ${remainingTime} ثانیه دیگر دوباره تلاش کنید.`
      });
    }

    // Check IP-specific block (e.g. 20 failed attempts total across any accounts from this IP)
    const ipAttempt = ipLoginAttempts.get(ipKey);
    if (ipAttempt && ipAttempt.count >= 20 && now - ipAttempt.lastAttempt < 10 * 60 * 1000) {
      const remainingTime = Math.ceil((10 * 60 * 1000 - (now - ipAttempt.lastAttempt)) / 1000);
      return res.status(429).json({
        success: false,
        message: `تعداد تلاش‌های ناموفق از شبکه شما بیش از حد مجاز است. لطفا ${remainingTime} ثانیه دیگر دوباره تلاش کنید.`
      });
    }

    try {
      // Authenticate using SQL Server via Prisma
      const authResult = await authenticateUser(username, password);

      if (authResult) {
        // Clear rate-limiting records on success
        userLoginAttempts.delete(userKey);
        ipLoginAttempts.delete(ipKey);

        // Issue the session cookie — this is what authorizes every later request.
        const token = signSession(
          // The epoch comes from authenticateUser, not from the user body: it
          // is deliberately absent there, and reading it off that object signed
          // every token with 0 while the database held the real value — so any
          // account whose epoch had ever been bumped was refused by the very
          // next request and bounced straight back to the login screen.
          { uid: authResult.user.id as string, iat: Date.now(), epoch: authResult.sessionEpoch || 0 },
          SESSION_SECRET,
        );
        res.setHeader("Set-Cookie", buildSessionCookie(token));

        res.json({
          success: true,
          user: authResult.user,
          mustChangePassword: authResult.isDefaultPassword
        });

        /*
         * Somebody has opened the app: if today's currency rates have not been
         * fetched yet, start fetching them.
         *
         * Started, not waited on — the answer has already been sent, and a
         * login must never sit behind two web pages that may be slow. By the
         * time any screen that prices something asks for the rates, this has
         * normally finished; that request waits on the same run rather than
         * beginning a second one. It swallows its own failures.
         */
        void ensureRatesFresh();
        /*
         * And the day's scheduled workflow rules, on the same principle: this
         * server has no cron, so the first person through the door starts the
         * sweep. Not awaited — a follow-up task must never hold up a login.
         */
        void ensureWorkflowSweepRanToday();
        /*
         * And the day's deadline reminders, which are not workflow rules and so
         * cannot ride on that guard: `runDueWorkflows` returns early for a
         * company that has written none, which is most of them, while these
         * reminders are what a due date *means* rather than something somebody
         * set up. Same principle — started, never awaited, swallows its own
         * failures.
         */
        void ensureDueRemindersRanToday();
        /*
         * And, once a day, whether next year's (or this year's) holidays have
         * been loaded — the administrators are told once per year.
         */
        void ensureHolidayYearNoticeRanToday();
      } else {
        // Increment failed attempts
        const currentU = userLoginAttempts.get(userKey) || { count: 0, lastAttempt: 0 };
        userLoginAttempts.set(userKey, {
          count: currentU.count + 1,
          lastAttempt: now
        });

        const currentIP = ipLoginAttempts.get(ipKey) || { count: 0, lastAttempt: 0 };
        ipLoginAttempts.set(ipKey, {
          count: currentIP.count + 1,
          lastAttempt: now
        });

        res.status(401).json({ success: false, message: "نام کاربری یا رمز عبور اشتباه است" });
      }
    } catch (err) {
      console.error("Login error:", err);
      res.status(500).json({ success: false, message: "خطا در ورود به سیستم" });
    }
  });

  // Change Password API (legacy endpoint - redirects to new API)
  app.post("/api/change-password", async (req, res) => {
    const { username, oldPassword, newPassword } = req.body;
    if (!username || !oldPassword || !newPassword) {
      return res.status(400).json({ success: false, message: "اطلاعات ارسالی برای تغییر رمز عبور ناقص است" });
    }

    if (newPassword.length < 4) {
      return res.status(400).json({ success: false, message: "رمز عبور جدید باید حداقل ۴ کاراکتر باشد" });
    }

    if (newPassword === '123') {
      return res.status(400).json({ success: false, message: "نمی‌توانید از رمز عبور ساده و پیش‌فرض استفاده کنید" });
    }

    try {
      // First, authenticate to get the user
      const authResult = await authenticateUser(username, oldPassword);
      if (!authResult) {
        return res.status(401).json({ success: false, message: "رمز عبور فعلی نادرست است" });
      }

      const userId = authResult.user.id as string;

      // Now use the userService to change password
      const { setPassword } = await import("./src/server/services/userService");

      const outcome = await setPassword(userId, newPassword, { id: userId }, oldPassword);

      if (outcome === "not-found") {
        return res.status(404).json({ success: false, message: "کاربر یافت نشد" });
      }
      if (outcome === "wrong-password") {
        return res.status(401).json({ success: false, message: "رمز عبور فعلی نادرست است" });
      }

      // Password changed successfully - re-authenticate to get fresh user data
      const freshAuth = await authenticateUser(username, newPassword);
      if (!freshAuth) {
        // This shouldn't happen but handle gracefully
        return res.status(500).json({ success: false, message: "خطا در تغییر رمز عبور" });
      }

      // Issue a fresh session so the user stays logged in on this device only
      const token = signSession(
        // Setting a password bumps the epoch, so this one matters most: signed
        // with 0, the fresh session was invalid the moment it was issued.
        { uid: userId, iat: Date.now(), epoch: freshAuth.sessionEpoch || 0 },
        SESSION_SECRET,
      );
      res.setHeader("Set-Cookie", buildSessionCookie(token));

      res.json({ success: true, user: freshAuth.user, message: "رمز عبور با موفقیت تغییر یافت" });
    } catch (err) {
      console.error("Change password error:", err);
      res.status(500).json({ success: false, message: "خطا در تغییر رمز عبور" });
    }
  });

  // Vite middleware for development, serving index.html / dist in production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    // Hashed chunks never change under their name, so a browser may keep them
    // for good; index.html must be asked for again every time, or a tab picks
    // up yesterday's names after a deploy. A chunk that no longer exists is a
    // 404 rather than index.html served as JavaScript, so the client's
    // reload-once guard sees a plain failure.
    app.use("/assets", express.static(path.join(distPath, "assets"), { immutable: true, maxAge: "1y" }));
    app.use("/assets", (_req, res) => { res.status(404).end(); });
    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
      },
    }));
    app.get('*', (req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    if (logFile) console.log(`Logging to ${logFile}`);
    // After binding, so a slow or unreachable database delays the report rather
    // than the port.
    void reportSchemaState();
    // One background refresh of cached profit/ranks after the VAT basis fix.
    // The port and the deploy health check do not wait on a population scan.
    void refreshPreVatProfitMetricsOnce().catch((err) => console.error('[profit] pre-VAT refresh failed:', err));
    /*
     * The official calendar, into this process's date helpers.
     *
     * The server counts working days too — `projectSummary` proposes delivery
     * dates — so it needs the same answers the browser has. Not awaited, and it
     * never throws: until it lands the helpers use the fixed solar days, which
     * is what they fall back to anyway.
     */
    void refreshHolidayCache();

    /*
     * The entries a rule refers to by name, into a settings document seeded
     * before they existed.
     *
     * Three follow-up results decide a proforma's commercial outcome, and a
     * database seeded before them simply did not have them in the dropdown —
     * the option could not be chosen, so the feature looked broken. Applied
     * once and recorded by name, so removing one afterwards sticks.
     */
    void ensureSettingsPatches();

    /*
     * The WhatsApp line, back up after a restart.
     *
     * A linked device stays linked across restarts — the credentials are on
     * disk — but the socket does not, so without this the channel comes back
     * «قطع شده» after every deploy and sends nothing until somebody notices and
     * opens the settings screen. It opens **only when a device is already
     * linked**: raising a pairing code nobody is watching is itself traffic
     * WhatsApp counts against the number. Not awaited, and it cannot throw.
     *
     * A relay deployment does nothing here — the socket is not this process's to
     * restore, and opening a second one on the same credentials is how a device
     * gets itself logged out.
     */
    ensureWhatsappRestored();
    /*
     * Where Telegram's `api_id`/`api_hash` are read from — **before** anything
     * can open a session, which is the whole of the ordering rule here. The
     * socket module defaults to the environment because it is the same file the
     * relay runs and the relay has no database; this points it at the messaging
     * provider row instead, so the pair is typed into the settings screen like
     * every other channel's credentials. Left uninstalled, nothing fails: the
     * channel quietly goes on reading an env file nobody has filled in, which is
     * a form that does nothing.
     */
    installTelegramCredentials();
    /*
     * And the Telegram session, on exactly the same terms as WhatsApp's: it
     * opens only when an account is already signed in, does nothing at all under
     * a relay, is not awaited and cannot throw. Without it the channel comes
     * back «قطع شده» after every deploy.
     */
    ensureTelegramSessionRestored();
  });

  /*
   * The rates, on a clock of their own.
   *
   * A sign-in and a read of the rates screen both ask for a refresh, but an
   * afternoon in which nobody does either would leave every document priced at
   * whatever the morning said. The tick is more frequent than the one-hour
   * freshness window on purpose: `ensureRatesFresh` is a no-op until the window
   * is up, so a restart at any point in the day still lands on the schedule
   * rather than starting a new one.
   */
  const RATE_TICK_MS = 10 * 60 * 1000;
  const rateTimer = setInterval(() => { void ensureRatesFresh(); }, RATE_TICK_MS);
  // Nothing here should hold the process open on its own.
  rateTimer.unref?.();
  void ensureRatesFresh();

  /*
   * The customer-value ranking, once a day.
   *
   * Writes already schedule a recalculation, so this is the safety net rather
   * than the mechanism: it catches anything a failed pass dropped, and it moves
   * every customer's recency on — a customer who bought nothing today is a day
   * staler than yesterday, and no write happens to say so.
   */
  /*
   * The message outbox, every minute.
   *
   * Nothing is sent inline — a message is written to the queue and this picks
   * it up — which is what makes scheduling, quiet hours and retries possible at
   * all: each of them is only a `scheduledAt` in the future. A minute is fine
   * for a queue whose whole point is that the message was never urgent enough
   * to block the request that produced it.
   *
   * `processQueue` refuses to overlap with itself, so a slow provider delays
   * the batch rather than letting the next tick send the same rows twice.
   */
  const MESSAGE_TICK_MS = 60 * 1000;
  // Rows queued before the rules last changed (or before the server knew how to
  // re-plan them) are re-derived once at startup, so a deploy alone frees them.
  void replanQueuedMessages().catch((err) => console.error("[messaging] startup re-plan failed:", err));
  const messageTimer = setInterval(() => { void processQueue(); }, MESSAGE_TICK_MS);
  messageTimer.unref?.();

  /*
   * What customers wrote to the Bale bot, every minute.
   *
   * Polled rather than pushed for the same reason as the website's requests:
   * nothing outside this LAN can reach the server. Bale keeps the last 2000
   * updates for 24 hours, so a minute is far inside what is safe, and
   * `pollInbox` does nothing while no bot token is configured.
   */
  const inboxTimer = setInterval(() => {
    void pollInbox().catch((err) => console.error("[inbox] poll failed:", err));
  }, MESSAGE_TICK_MS);
  inboxTimer.unref?.();

  /*
   * The website's price requests, every five minutes.
   *
   * The site is public and this server is on a private LAN, so nothing there
   * can push an enquiry here — the direction is a fact about the network, not
   * a preference, and this is the only shape available. `tickWebRfqs` reads the
   * configuration first and does nothing at all while the feature is off, which
   * is every installation until somebody fills the panel in.
   */
  const webRfqTimer = setInterval(() => { void tickWebRfqs(); }, WEB_RFQ_TICK_MS);
  webRfqTimer.unref?.();

  const VALUE_TICK_MS = 24 * 60 * 60 * 1000;
  const valueTimer = setInterval(
    () => { void recalculateCustomerValueNow(); },
    VALUE_TICK_MS,
  );
  valueTimer.unref?.();
  // Routine restarts do not run a full pass. The one-time pre-VAT correction
  // above is versioned separately; sales schedule later passes as usual.

  // Close the SQL Server pool on shutdown. A deploy restart kills this process
  // while connections are open; releasing them lets the new process bind them
  // immediately instead of waiting for the server to time them out.
  const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down.`);
    clearInterval(rateTimer);
    clearInterval(valueTimer);
    clearInterval(messageTimer);
    clearInterval(inboxTimer);
    clearInterval(webRfqTimer);
    server.close(() => {
      disconnectDb().finally(() => process.exit(0));
    });
    // Do not hang forever on a stuck connection.
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

startServer();
