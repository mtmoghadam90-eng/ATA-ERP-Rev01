import { logAction } from "../services/auditService";
import { addProjectItemOption } from "../services/projectItemOptions";
import { isProjectItemOption, PROJECT_ITEM_OPTION_FIELDS } from "../../utils/projectItemOptions";
import express from "express";
import archiver from "archiver";
import { parseListQuery } from "../listing";
import { resolveUploadPath } from "../uploadsDir";
import { RouteDeps, sendError } from "./types";
import { AuthUser, hasPermission } from "../auth";
import { nextProjectCode } from "../documentNumberSpecs";
import {
  PROJECT_FILTERABLE, PROJECT_SORTABLE, ProjectInput,
  countProjectReferences, createProject, deleteProject, getProject,
  listProjects, listProjectStatuses, projectSummary, updateProject,
} from "../services/projectService";
import { DOCUMENT_FOLDERS, listProjectDocuments } from "../services/projectDocuments";
import { findMissingExchangeRates, summarizeProjectFinance } from "../services/projectFinance";
import { listSatisfactionLetters } from "../services/satisfactionLetters";
import { getTodayShamsi } from "../../dateUtils";

/** A zip entry name that cannot climb out of its folder or break the archive. */
function safeEntryName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, "-").replace(/^\.+/, "").trim();
  return cleaned.slice(0, 150) || "letter";
}

/**
 * Projects REST API. Follows the customers pattern: paginated reads, a picked
 * body, module permission here and record-level visibility in the service.
 *
 * Projects add nested grids — requested items and milestones — which are sent
 * with the parent and written in the same transaction.
 */

const WRITABLE: (keyof ProjectInput)[] = [
  "code", "name", "customerId", "status", "lossReason", "lossNotes", "cancellationNotes", "description",
  "estimatedValueRial", "probabilityPercent", "marketingChannel", "adCampaignId", "leadQuality",
  "referrerName", "referrerCustomerId", "commissionBasis", "commissionRate",
  "communicationMethod", "customerInquiryNumber",
  "salesExpert", "financialContact", "technicalContact", "endUser",
  "ownerUserId", "endUserCustomerId", "financialContactId", "technicalContactId",
  "attachments", "manualDocuments", "milestoneRules", "customValues",
  "creationDate", "opportunityDate", "expectedCloseDate",
  "winningDate", "agreedDeliveryDate", "closingDate",
  "items", "milestones", "intakeHistory",
  "messagingContactId", "messagingChannel", "suppressAutoMessages",
  /*
   * The manual stage and its lock, but **not** `stage` itself — that is
   * derived, and a client that could set it could tell the grid a project
   * is somewhere its records say it is not.
   */
  "manualStage", "manualStageLocked",
];

function pickInput(body: unknown, user?: AuthUser): ProjectInput {
  const src = (body ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of WRITABLE) {
    if (key in src) out[key] = src[key];
  }
  // What the referrer is paid is decided by whoever holds «معرف‌ها و پورسانت»,
  // not by every account that can edit a project.
  if (!hasPermission(user ?? null, "referrerCommissions")) {
    delete out.commissionBasis;
    delete out.commissionRate;
  }
  return out as ProjectInput;
}

export function registerProjectRoutes(app: express.Express, deps: RouteDeps): void {
  const KEY = "erp_projects";

  app.post("/api/projects/item-options", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    const { kind, value } = req.body ?? {};
    if (!isProjectItemOption(kind)) {
      res.status(400).json({ success: false, error: "فقط دسته کالا یا نوع تجهیز را می‌توان از فرم پروژه افزود." });
      return;
    }
    try {
      const added = await addProjectItemOption(kind, value);
      if (added.created) {
        await logAction({
          action: "UPDATE", module: "پروژه‌ها", entityId: "settings",
          description: `افزودن ${PROJECT_ITEM_OPTION_FIELDS[kind].label} «${added.value}» از فرم پروژه`,
        }, user, getTodayShamsi()).catch(err => console.error("Could not audit project item option", err));
      }
      res.status(added.created ? 201 : 200).json({ success: true, value: added.value });
    } catch (err) {
      sendError(res, err, "POST /api/projects/item-options");
    }
  });

  app.get("/api/projects", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const q = parseListQuery(req.query as Record<string, unknown>, PROJECT_SORTABLE, PROJECT_FILTERABLE);
      // Shamsi range bounds are separate from the equality filters.
      const result = await listProjects(q, user, {
        dateFrom: req.query.dateFrom,
        dateTo: req.query.dateTo,
        customField: req.query.customField,
        // «هنوز پیش‌فاکتور صادر نشده» — see `quotationWhere`; an unrecognised
        // value adds no clause rather than narrowing the grid.
        quotation: req.query.quotation,
        // «حداقل یک دسته‌بندی باز» — see `openCategoryWhere`.
        openCategory: req.query.openCategory,
        // The derived figures are the grid's columns, but a picker listing
        // projects does not need them and they cost three extra queries.
        withSummary: req.query.withSummary !== "false",
      });
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "GET /api/projects");
    }
  });

  /**
   * Financial position per project: sold, received, remaining, settled.
   *
   * Takes the same list query as /api/projects, so the financial view pages
   * through the same result the grid does rather than pulling every project.
   */
  app.get("/api/projects/finance", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const q = parseListQuery(req.query as Record<string, unknown>, PROJECT_SORTABLE, PROJECT_FILTERABLE);
      // The derived delivery figures are irrelevant here and cost three queries.
      const page = await listProjects(q, user, {
        dateFrom: req.query.dateFrom,
        dateTo: req.query.dateTo,
        customField: req.query.customField,
        quotation: req.query.quotation,
        openCategory: req.query.openCategory,
        withSummary: false,
      });

      const finance = await summarizeProjectFinance(page.rows.map((row) => String(row.id)));
      res.json({
        success: true,
        ...page,
        rows: page.rows.map((row) => finance.get(String(row.id)) ?? row),
      });
    } catch (err) {
      sendError(res, err, "GET /api/projects/finance");
    }
  });

  /**
   * Documents whose exchange rate is missing, which makes a rial total
   * unknowable rather than merely smaller.
   */
  app.get("/api/projects/finance/missing-rates", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      res.json({ success: true, ...(await findMissingExchangeRates()) });
    } catch (err) {
      sendError(res, err, "GET /api/projects/finance/missing-rates");
    }
  });

  /**
   * Customer satisfaction letters across projects.
   *
   * Registered ahead of `/api/projects/:id`, which would otherwise match
   * "satisfaction-letters" as an id and answer 404.
   */
  app.get("/api/projects/satisfaction-letters", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const result = await listSatisfactionLetters(user, req.query);
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "GET /api/projects/satisfaction-letters");
    }
  });

  /**
   * The filtered letters as one zip, built from the same query the table ran.
   *
   * The filters are re-applied here rather than the client sending a list of
   * files: a client-supplied path list would be a way to ask this endpoint for
   * any file on disk. Everything zipped is something this user's own filter
   * just returned.
   */
  app.get("/api/projects/satisfaction-letters/zip", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const { rows } = await listSatisfactionLetters(user, req.query);

      // Resolve every file before a byte of zip is sent: once the response has
      // started there is no way to answer with an error the browser will show,
      // and an empty download is indistinguishable from a broken one.
      const entries: { path: string; name: string }[] = [];
      // Two letters can genuinely share a name — the same scan filed on two
      // projects, or one project holding two "رضایت‌نامه.pdf". A zip permits
      // duplicate entries, but unpacking one silently overwrites the other, so
      // the second occurrence is numbered instead.
      const used = new Set<string>();
      for (const row of rows) {
        const folder = `${row.code}-${row.name}`.replace(/[\\/:*?"<>|]/g, "-").slice(0, 120);
        for (const letter of row.letters) {
          const resolved = resolveUploadPath(letter.url);
          if (!resolved) continue;

          const base = `${folder}/${safeEntryName(letter.name)}`;
          let name = base;
          for (let n = 2; used.has(name); n++) {
            const dot = base.lastIndexOf(".");
            name = dot > base.lastIndexOf("/")
              ? `${base.slice(0, dot)} (${n})${base.slice(dot)}`
              : `${base} (${n})`;
          }
          used.add(name);
          entries.push({ path: resolved, name });
        }
      }

      if (entries.length === 0) {
        res.status(404).json({ success: false, error: "هیچ فایل قابل دانلودی در این فهرست نیست." });
        return;
      }

      const archive = archiver("zip", { zlib: { level: 9 } });
      // A failure mid-stream cannot become a JSON error — the headers are long
      // gone — so it is logged and the connection dropped, which is what a
      // browser reads as a failed download.
      archive.on("error", (err) => {
        console.error("satisfaction-letter zip failed:", err);
        res.destroy();
      });

      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="satisfaction-letters.zip"; filename*=UTF-8''${encodeURIComponent("رضایت‌نامه‌ها.zip")}`,
      );
      archive.pipe(res);
      for (const entry of entries) archive.file(entry.path, { name: entry.name });
      await archive.finalize();
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendError(res, err, "GET /api/projects/satisfaction-letters/zip");
    }
  });

  /** Status counts and value totals, aggregated in SQL for the dashboard. */
  app.get("/api/projects/summary", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      res.json({ success: true, summary: await projectSummary(user) });
    } catch (err) {
      sendError(res, err, "GET /api/projects/summary");
    }
  });

  /**
   * Ids and statuses only, for the client that watches a project being won.
   * Registered before /:id so the literal path is not read as an id.
   */
  app.get("/api/projects/statuses", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      res.json({ success: true, projects: await listProjectStatuses(user) });
    } catch (err) {
      sendError(res, err, "GET /api/projects/statuses");
    }
  });

  app.get("/api/projects/:id", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const project = await getProject(req.params.id, user);
      if (!project) {
        res.status(404).json({ success: false, error: "پروژه یافت نشد." });
        return;
      }
      res.json({ success: true, project });
    } catch (err) {
      sendError(res, err, "GET /api/projects/:id");
    }
  });

  /**
   * The financial position of one project.
   *
   * `/api/projects/finance` answers the same question for a page of the grid,
   * but a caller that has just written a receipt needs the position of *that*
   * project and cannot assume it is on the page in hand — which is exactly the
   * mistake the migration exists to stop repeating. Visibility is checked
   * against the project first, because the finance summariser takes ids and
   * applies none.
   */
  app.get("/api/projects/:id/finance", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      const project = await getProject(req.params.id, user);
      if (!project) {
        res.status(404).json({ success: false, error: "پروژه یافت نشد." });
        return;
      }
      const finance = (await summarizeProjectFinance([req.params.id])).get(req.params.id);
      if (!finance) {
        res.status(404).json({ success: false, error: "پروژه یافت نشد." });
        return;
      }
      res.json({ success: true, finance });
    } catch (err) {
      sendError(res, err, "GET /api/projects/:id/finance");
    }
  });

  /**
   * Every document attached to the project, grouped by folder. Fetched when the
   * documents tab is opened, not with the project — it touches seven tables.
   */
  app.get("/api/projects/:id/documents", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      // Visibility is checked against the project itself, since the documents
      // belong to it.
      const project = await getProject(req.params.id, user);
      if (!project) {
        res.status(404).json({ success: false, error: "پروژه یافت نشد." });
        return;
      }
      res.json({
        success: true,
        folders: DOCUMENT_FOLDERS,
        documents: await listProjectDocuments(req.params.id, user),
      });
    } catch (err) {
      sendError(res, err, "GET /api/projects/:id/documents");
    }
  });

  app.get("/api/projects/:id/references", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "read");
    if (!user) return;
    try {
      res.json({ success: true, references: await countProjectReferences(req.params.id) });
    } catch (err) {
      sendError(res, err, "GET /api/projects/:id/references");
    }
  });

  app.post("/api/projects", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const input = pickInput(req.body, user);
      if (!input.name || !String(input.name).trim()) {
        res.status(400).json({ success: false, error: "نام پروژه الزامی است." });
        return;
      }
      if (!input.customerId) {
        res.status(400).json({ success: false, error: "انتخاب مشتری الزامی است." });
        return;
      }
      if (!input.creationDate) {
        res.status(400).json({ success: false, error: "تاریخ ایجاد پروژه الزامی است." });
        return;
      }

      // Blank means "make one up" — see documentNumberSpecs.ts, which is the
      // single home of this series now that the website's price requests raise
      // projects too.
      if (!input.code || !String(input.code).trim()) {
        input.code = await nextProjectCode(input.customerId);
      }

      const project = await createProject(input, user, getTodayShamsi());
      res.status(201).json({ success: true, project });
    } catch (err) {
      sendError(res, err, "POST /api/projects");
    }
  });

  app.put("/api/projects/:id", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const project = await updateProject(req.params.id, pickInput(req.body, user), user, getTodayShamsi());
      if (!project) {
        res.status(403).json({ success: false, error: "شما اجازه تغییر این پروژه را ندارید." });
        return;
      }
      // The save is legal and one field of it is not — a different answer from
      // "you may not touch this project", and it says which field and why.
      if ("refusal" in project) {
        res.status(400).json({ success: false, error: project.refusal });
        return;
      }
      res.json({ success: true, project });
    } catch (err) {
      sendError(res, err, "PUT /api/projects/:id");
    }
  });

  app.delete("/api/projects/:id", async (req, res) => {
    const user = await deps.requireKeyAccess(req, res, KEY, "write");
    if (!user) return;
    try {
      const outcome = await deleteProject(req.params.id, user, getTodayShamsi());
      if (outcome === "forbidden") {
        res.status(403).json({ success: false, error: "شما اجازه حذف این پروژه را ندارید." });
        return;
      }
      if (outcome === "in-use") {
        res.status(409).json({
          success: false,
          code: "IN_USE",
          error: "این پروژه اسناد وابسته دارد (پیش‌فاکتور، سفارش، تراکنش، خدمات یا صورتجلسه) و قابل حذف نیست.",
          references: await countProjectReferences(req.params.id),
        });
        return;
      }
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, "DELETE /api/projects/:id");
    }
  });
}
