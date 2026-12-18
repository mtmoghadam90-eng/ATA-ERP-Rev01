import { projectHandoff } from "../services/assistant/projectHandoff";
import express from "express";
import { isAdvisorRowKey } from "../../utils/proformaAdvisorScope";
import { RouteDeps, sendError } from "./types";
import { AuthUser, checkKeyAccess, hasPermission } from "../auth";
import {
  askAssistant, clearApiKey, loadApiKey, loadAssistantConfig, maskKey,
  saveApiKey, testAssistant,
} from "../services/assistant/assistantService";
import { assistantTools } from "../services/assistant/tools";
import {
  actionCatalogue, cancelProposal, confirmProposal, mayUseAssistantActions,
} from "../services/assistant/actions";
import { getTodayShamsi } from "../../dateUtils";
import { askAdvisor, indexAdvisorDocument } from "../services/assistant/advisor";
import { advisorFileFingerprint, removeAdvisorOriginal, saveAdvisorOriginal, uniqueAdvisorFileName } from "../services/assistant/advisorLibrary";
import { advisorId, emptyAdvisorSession, openAdvisorSession, type AdvisorSessionState } from "../services/assistant/proformaAdvisorSession";
import { readProformaProjectContext } from "../services/assistant/proformaProjectContext";
import { draftWorkflowRule } from "../services/assistant/workflowDraft";
import { durationReportPage } from "../services/assistant/durationReports";
import { registerConversationRoutes } from "./assistantConversations";
import { authenticatedAccessCurrent } from "../services/userService";
import { readAssistantFiles } from "./assistantFiles";
import { authenticateBeforeBody, refuseBody } from "../requestBodies";
import { testWorkspaceReadiness } from "../services/assistant/workspaceReadiness";

/**
 * The AI workspace.
 *
 * Two permission levels. Asking it something needs `assistant`, which is its
 * own flag precisely so it can be withheld from somebody who has the dashboard
 * — it can read every figure in the company that its user is allowed to see,
 * and that is not the same decision as "may open the front page". Configuring
 * it needs `settings`, like every other system-wide switch.
 *
 * **The API key never leaves this process.** The config endpoint answers with a
 * masked hint, and a save that omits the key keeps the stored one.
 */

/**
 * Read strictly: an absent flag denies.
 *
 * `hasPermission` treats a missing key as granted, which is right for the
 * modules that predate the permission list — but a feature that can read the
 * whole company's finances must not switch itself on for every account written
 * before it existed. A system administrator always has it.
 */
export function canUseAssistant(user: AuthUser | null | undefined): boolean {
  return hasPermission(user, "assistant");
}

export function registerAssistantRoutes(app: express.Express, deps: RouteDeps): void {
  const stillAuthorized = async (user: AuthUser, res: express.Response) => {
    if (await authenticatedAccessCurrent(user)) return true;
    res.status(403).json({ success: false, error: "اعتبار نشست یا دسترسی کاربر تغییر کرده است." });
    return false;
  };
  const requireAssistant = async (req: express.Request, res: express.Response) => {
    const user = await deps.requireAuth(req, res);
    if (!user) return null;
    if (!canUseAssistant(user)) {
      res.status(403).json({ success: false, error: "دسترسی به دستیار هوش مصنوعی برای شما فعال نیست." });
      return null;
    }
    return user;
  };

  const requireSettings = async (req: express.Request, res: express.Response) => {
    const user = await deps.requireAuth(req, res);
    if (!user) return null;
    if (!hasPermission(user, "settings")) {
      res.status(403).json({ success: false, error: "شما اجازه دسترسی به این بخش را ندارید." });
      return null;
    }
    return user;
  };

  /** Whether the panel should be drawn at all, and why not when it should not. */
  app.get("/api/assistant/status", async (req, res) => {
    const user = await deps.requireAuth(req, res);
    if (!user) return;
    try {
      const config = await loadAssistantConfig();
      res.json({
        success: true,
        allowed: canUseAssistant(user),
        enabled: config.enabled,
        configured: !!(await loadApiKey()),
        actionsAllowed: config.allowActions && mayUseAssistantActions(user),
      });
    } catch (err) {
      sendError(res, err, "GET /api/assistant/status");
    }
  });

  registerConversationRoutes(app, requireAssistant);

  app.post("/api/assistant/chat", async (req, res) => {
    const user = await requireAssistant(req, res);
    if (!user) return;
    try {
      const body = (req.body ?? {}) as { messages?: unknown; reportId?: unknown };
      const raw = Array.isArray(body.messages) ? body.messages : [];
      const history = raw.slice(-20)
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry) => entry as { role?: unknown; content?: unknown })
        .filter((entry) => entry.role === "user" || entry.role === "assistant")
        .map((entry) => ({
          role: entry.role as "user" | "assistant",
          content: String(entry.content ?? "").slice(0, 8000),
        }))
        .filter((entry) => entry.content.trim() !== "");

      if (history.length === 0) {
        res.status(400).json({ success: false, error: "پیامی برای دستیار فرستاده نشد." });
        return;
      }

      const reportId = typeof body.reportId === 'string' && /^[a-f0-9-]{36}$/i.test(body.reportId) ? body.reportId : undefined;
      const answer = await askAssistant(history, user, reportId);
      if (await stillAuthorized(user, res)) res.json({ success: true, ...answer });
    } catch (err) {
      sendError(res, err, "POST /api/assistant/chat");
    }
  });

  app.get("/api/assistant/duration-reports/:id", async (req, res) => {
    const user = await requireAssistant(req, res);
    if (!user) return;
    try {
      const { view } = req.query;
      const page = Number(req.query.page);
      const result = await durationReportPage(
        req.params.id, user, view === 'included' || view === 'excluded' || view === 'incomplete' ? view : 'all',
        Number.isSafeInteger(page) && page > 0 ? page : 1,
      );
      res.setHeader('Cache-Control', 'private, no-store');
      if (!await stillAuthorized(user, res)) return;
      if ('error' in result) {
        res.status(result.status).json({ success: false, error: result.error });
        return;
      }
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "GET /api/assistant/duration-reports/:id");
    }
  });

  /**
   * The product adviser behind the proforma form.
   *
   * Reads a customer's enquiry and its files and proposes items in the shape a
   * proforma line takes. It only ever *reads* — a suggestion becomes a line
   * when the user presses the button on its card, in the form, before anything
   * is saved. Nothing here writes to the catalogue.
   */
  app.get("/api/assistant/handoff/:id", async (req, res) => {
    try {
      res.setHeader("Cache-Control", "private, no-store");
      const user = await authenticateBeforeBody(req, res, requireAssistant);
      if (!user) return;
      const result = await projectHandoff(req.params.id, user);
      if (!result) { res.status(403).json({ error: "پروندهٔ پروژه در دسترس نیست." }); return; }
      if (await stillAuthorized(user, res)) res.json({ success: true, ...result });
    } catch (err) { sendError(res, err, "GET project handoff"); }
  });

  const advisorSessionView = (reset: boolean): express.RequestHandler => async (req, res) => {
    try {
      res.setHeader("Cache-Control", "private, no-store");
      const user = await authenticateBeforeBody(req, res, requireAssistant);
      if (!user) return;
      const session = await openAdvisorSession(req.query.projectId, req.query.quoteId, req.query.draftId, user);
      if (!session) { res.status(403).json({ success: false, error: "گفتگوی این پیش‌فاکتور در دسترس نیست." }); return; }
      if (!(await stillAuthorized(user, res))) return;
      if (reset && !(await session.write(emptyAdvisorSession))) {
        res.status(409).json({ success: false, error: "گفتگو هم‌زمان تغییر کرد؛ دوباره آن را باز کنید." }); return;
      }
      const state = reset ? emptyAdvisorSession : session.state;
      if (reset) await Promise.allSettled(session.state.documents.map(file => removeAdvisorOriginal(file.originalId)));
      res.json({ success: true, turns: state.turns, documents: state.documents.map(file => file.name) });
    } catch (error) { sendError(res, error, "product advisor session"); }
  };
  app.get("/api/assistant/product-advisor/session", advisorSessionView(false));
  app.delete("/api/assistant/product-advisor/session", advisorSessionView(true));

  app.post("/api/assistant/product-advisor/files", async (req, res) => {
    let release: (() => void) | null = null;
    let originalId: string | undefined;
    let saved = false;
    try {
      res.setHeader("Cache-Control", "private, no-store");
      const user = await authenticateBeforeBody(req, res, requireAssistant);
      if (!user) return;
      const { projectId, quoteId, draftId } = req.query;
      const session = await openAdvisorSession(projectId, quoteId, draftId, user);
      if (!session) { refuseBody(req, res, 403, "گفتگوی این پیش‌فاکتور در دسترس نیست."); return; }
      const input = await readAssistantFiles(req, res, "library");
      if (!input) return;
      release = input.release;
      const file = input.attachments[0];
      if (!file) { res.status(400).json({ error: "فایل را انتخاب کنید." }); return; }
      if (!(await stillAuthorized(user, res))) return;
      const fingerprint = advisorFileFingerprint(file);
      const existing = session.state.documents.find(document => document.fingerprint === fingerprint);
      if (existing) {
        res.json({ success: true, document: { name: existing.name, read: !!existing.text, problem: existing.problem },
          documents: session.state.documents.map(document => document.name) });
        return;
      }
      const name = uniqueAdvisorFileName(file.name, session.state.documents);
      const document = await indexAdvisorDocument({ ...file, name }, user, typeof projectId === "string" ? projectId : undefined);
      if (!(await stillAuthorized(user, res))) return;
      originalId = await saveAdvisorOriginal(file);
      const documents = [...session.state.documents, { ...document, originalId, fingerprint }];
      if (!(await session.write({ ...session.state, documents }))) {
        res.status(409).json({ error: "گفتگو هم‌زمان تغییر کرد. فایل را دوباره بفرستید." }); return;
      }
      saved = true;
      res.json({ success: true, document: { name: document.name, read: !!document.text, problem: document.problem },
        documents: documents.map(file => file.name) });
    } catch (error) {
      sendError(res, error, "product advisor file");
    } finally {
      if (!saved && originalId) await removeAdvisorOriginal(originalId).catch(() => {});
      release?.();
    }
  });

  app.post("/api/assistant/product-advisor", async (req, res) => {
    let release: (() => void) | null = null;
    try {
      res.setHeader("Cache-Control", "private, no-store");
      const user = await authenticateBeforeBody(req, res, requireAssistant);
      if (!user) return;
      const denied = checkKeyAccess(user, "erp_products", "read");
      if (denied) { refuseBody(req, res, 403, denied); return; }
      const files = await readAssistantFiles(req, res, true);
      if (!files) return;
      release = files.release;
      const body = (req.body ?? {}) as { messages?: unknown; attachments?: unknown; documentId?: unknown; projectId?: unknown; quoteId?: unknown; draftId?: unknown; form?: unknown; targetKey?: unknown };
      let raw: unknown = body.messages;
      let documentId: unknown = body.documentId;
      let projectId: unknown = body.projectId;
      let quoteId: unknown = body.quoteId;
      let draftId: unknown = body.draftId;
      let form = body.form;
      let targetKey: unknown = body.targetKey;
      if (req.is("multipart/form-data")) {
        try {
          const parsed = JSON.parse(String(raw ?? ""));
          raw = Array.isArray(parsed) ? parsed : parsed?.messages;
          documentId = parsed?.documentId;
          projectId = parsed?.projectId;
          quoteId = parsed?.quoteId;
          draftId = parsed?.draftId;
          form = parsed?.form;
          targetKey = parsed?.targetKey;
        }
        catch { res.status(400).json({ success: false, error: "پیام بررسی درخواست معتبر نیست." }); return; }
      }
      const entries = Array.isArray(raw) ? raw.slice(-20) : [];
      const history = entries
        .filter(entry => entry && typeof entry === "object")
        .map((entry) => entry as { role?: unknown; content?: unknown })
        .filter((entry) => entry.role === "user" || entry.role === "assistant")
        .map((entry) => ({
          role: entry.role as "user" | "assistant",
          content: String(entry.content ?? "").slice(0, 8000),
        }))
        .filter((entry) => entry.content.trim() !== "");

      if (history.length === 0) {
        res.status(400).json({ success: false, error: "درخواستی برای بررسی فرستاده نشد." });
        return;
      }

      const attachments = (Array.isArray(body.attachments) ? body.attachments : [])
        .map((url) => String(url ?? ""))
        .filter((url) => url.startsWith("/uploads/"))
        .slice(0, 10);

      if ((projectId !== undefined && !advisorId(projectId)) || (quoteId !== undefined && !advisorId(quoteId))) {
        res.status(400).json({ success: false, error: "شناسهٔ پروژه یا پیش‌فاکتور نامعتبر است." }); return;
      }
      const scoped = projectId !== undefined || quoteId !== undefined || draftId !== undefined;
      const session = scoped ? await openAdvisorSession(projectId, quoteId, draftId, user) : undefined;
      if (scoped && !session) {
        res.status(403).json({ success: false, error: "گفتگوی این پروژه یا پیش‌فاکتور در دسترس نیست." }); return;
      }
      const project = typeof projectId === "string" ? await readProformaProjectContext(projectId, user) : undefined;
      if (project && "error" in project) {
        res.status(403).json({ success: false, error: project.error }); return;
      }
      const last = history.at(-1);
      if (!last || last.role !== "user") {
        res.status(400).json({ success: false, error: "پیام آخر باید پرسش کاربر باشد." }); return;
      }
      const actualHistory = session ? [...session.state.turns, last].slice(-19) : history;
      if (!(await stillAuthorized(user, res))) return;
      let retained = session?.state.documents ?? [];
      let projectFiles = session?.state.projectFiles;
      const rowKey = isAdvisorRowKey(targetKey) ? targetKey : undefined;
      const answer = await askAdvisor(actualHistory, req.is("multipart/form-data") ? [] : attachments,
        user, files.attachments, session ? undefined : documentId,
        session ? {
          form: typeof form === "string" ? form.slice(0, 32000) : undefined,
          projectId: typeof projectId === "string" ? projectId : undefined,
          project: project && !("error" in project) ? project : undefined,
          targetKey: rowKey, documents: session.state.documents, turns: session.state.turns,
          cachedProjectFiles: projectFiles, retain: (documents, cached) => { retained = documents; projectFiles = cached; },
        } : undefined);
      if (!(await stillAuthorized(user, res))) return;
      let savedNewFiles = false;
      if (session && (answer.ok || retained !== session.state.documents || projectFiles !== session.state.projectFiles)) {
        const state: AdvisorSessionState = {
          turns: answer.ok ? [...session.state.turns, last, {
            role: "assistant", content: (answer.reply ?? "پاسخ بدون متن.").slice(0, 8000),
            items: answer.items?.map(({ unitCost: _cost, priceRial: _price, ...item }) => item),
            margin: answer.margin, targetKey: rowKey, attachments: answer.attachments,
          }] : session.state.turns,
          documents: retained,
          projectFiles,
        };
        if (!(await session.write(state))) {
          res.status(409).json({ success: false, error: "گفتگو هم‌زمان تغییر کرد؛ آن را بازخوانی کنید." }); return;
        }
        savedNewFiles = retained.length > session.state.documents.length;
      }
      res.json({ success: true, ...answer, targetKey: rowKey,
        ...(session ? { documentMemory: undefined, savedNewFiles, savedDocuments: retained.map(file => file.name) } : {}) });
    } catch (err) {
      sendError(res, err, "POST /api/assistant/product-advisor");
    } finally { release?.(); }
  });

  /**
   * A workflow rule, drafted from a sentence.
   *
   * It reads nothing but the trigger catalogue and the company's message
   * templates, and it **writes nothing**: the answer fills the rule editor and
   * the person presses the same save button as always. Gated twice — the
   * assistant flag here, the `settings` permission inside the service — because
   * drafting a rule for somebody who cannot save one is a form they cannot use.
   */
  app.post("/api/assistant/workflow-draft", async (req, res) => {
    const user = await requireAssistant(req, res);
    if (!user) return;
    try {
      const body = (req.body ?? {}) as { description?: unknown };
      const answer = await draftWorkflowRule(String(body.description ?? ""), user);
      if (await stillAuthorized(user, res)) res.json({ success: true, ...answer });
    } catch (err) {
      sendError(res, err, "POST /api/assistant/workflow-draft");
    }
  });

  /* -------------------------------- actions ------------------------------- */

  /**
   * Confirming is where a write finally happens.
   *
   * Everything that decides whether it may happen is asked again here, against
   * the stored proposal: the assistant permission, the settings switch, the
   * module's own write permission, whose proposal it is, and whether it has
   * gone stale. The browser sends an id and nothing else — the payload it would
   * otherwise be able to edit never left the server.
   */
  app.post("/api/assistant/actions/:id/confirm", async (req, res) => {
    const user = await requireAssistant(req, res);
    if (!user) return;
    try {
      const config = await loadAssistantConfig();
      const result = await confirmProposal(
        req.params.id, { user, todayJalali: getTodayShamsi() }, config.allowActions,
      );
      if ("error" in result) {
        res.status(400).json({ success: false, error: result.error });
        return;
      }
      res.json({ success: true, proposal: result });
    } catch (err) {
      sendError(res, err, "POST /api/assistant/actions/:id/confirm");
    }
  });

  app.post("/api/assistant/actions/:id/cancel", async (req, res) => {
    const user = await requireAssistant(req, res);
    if (!user) return;
    try {
      const result = await cancelProposal(req.params.id, user);
      if ("error" in result) {
        res.status(404).json({ success: false, error: result.error });
        return;
      }
      res.json({ success: true, proposal: result });
    } catch (err) {
      sendError(res, err, "POST /api/assistant/actions/:id/cancel");
    }
  });

  /* ------------------------------- settings ------------------------------ */

  app.get("/api/assistant/config", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const config = await loadAssistantConfig();
      res.json({
        success: true,
        config,
        apiKeyHint: maskKey(await loadApiKey()),
        // Listed so whoever writes the house instructions can see what the
        // assistant is actually able to look at.
        tools: assistantTools().map((tool) => ({
          name: tool.definition.name,
          description: tool.definition.description,
        })),
        // What switching «ثبت با تایید» on actually permits, so the decision is
        // made against a list rather than against a checkbox label.
        actions: actionCatalogue(),
      });
    } catch (err) {
      sendError(res, err, "GET /api/assistant/config");
    }
  });

  /**
   * The key only. Everything else lives in the settings document and is saved
   * with the rest of the settings — one screen, one save button.
   */
  app.put("/api/assistant/key", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const body = (req.body ?? {}) as { apiKey?: unknown; clear?: unknown };
      if (body.clear === true) {
        await clearApiKey();
      } else {
        await saveApiKey(typeof body.apiKey === "string" ? body.apiKey : null);
      }
      res.json({ success: true, apiKeyHint: maskKey(await loadApiKey()) });
    } catch (err) {
      sendError(res, err, "PUT /api/assistant/key");
    }
  });

  app.post("/api/assistant/test", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    try {
      const result = await testAssistant(user);
      if (await stillAuthorized(user, res)) res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "POST /api/assistant/test");
    }
  });

  app.post("/api/assistant/workspace-readiness", async (req, res) => {
    const user = await requireSettings(req, res);
    if (!user) return;
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const result = await testWorkspaceReadiness(user);
      if (await stillAuthorized(user, res)) res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err, "POST /api/assistant/workspace-readiness");
    }
  });
}
