import type { Prisma } from "@prisma/client";
import { getDb } from "../db";
import { TRIGGER_ENTITY, WorkflowTriggerType } from "../../utils/workflowTriggers";
import { AuthUser } from "../auth";
import { loadSettings } from "../settings";
import { getTodayShamsi, addDaysToShamsi } from "../../dateUtils";
import { notifyModuleResponsible, notifyUser } from "./notificationService";
import { failedMessageBody, failedMessageTitle } from "../../utils/workflowNotice";
import { expandDateFields } from "../dates";
import { matchesConditions } from "../../utils/workflowConditions";
import {
  RESPONSIBLE_MODULES, isMessageOnceScope, isNotificationRecipient, messageOnceKey,
  recordRecipientId,
} from "../../utils/workflowTriggers";
import { escalationFor } from "../../utils/workflowEscalation";
import { isChannel, messageVariableRefusal, renderTemplate } from "../../utils/messaging";
import { messageVariables, queueForCustomer } from "./messaging/messageService";
import { FINANCIAL_FOLLOW_UP_KIND, FINISHED_TASK_STATUSES, normalizeTaskKind } from "../../utils/salesFollowUp";

/**
 * Workflow automation system.
 *
 * Processes workflow rules when specific events occur (triggers).
 * Rules can create tasks, send notifications, or perform other automated actions.
 */

/**
 * The rule shape, from `src/types.ts`.
 *
 * Re-exported rather than redeclared. This file used to carry its own copy, and
 * a copy is how an action type gets added to one and not the other: the editor
 * would offer «ارسال پیام» and the engine would silently skip it, because the
 * engine's own definition said no such action existed.
 */
export type { WorkflowRule } from "../../types";
import type { WorkflowRule } from "../../types";
import { TASK_TODO } from "../../utils/workBoard";
import { PROFORMA_TECHNICAL_TYPE } from "../../utils/moduleStatuses";
import { resolveAssignee as sharedResolveAssignee } from "./assigneeLookup";
import { notifyStaff, queueStaffMessage } from "./staffNotifications";
import { STAFF_SKIP_LABELS } from "../../utils/staffNotifications";
import { deadlineDelivery } from "../../utils/workflowSchedule";
import { afterCommit } from "../afterCommit";
import { createFinanceFollowUp, financeFollowUpKey } from "./financeFollowUp";


/**
 * Turns whatever a rule names an assignee into the pair the task table stores.
 *
 * Every source here is a **display name**, not an id: the rule editor's user
 * list is built with `value={u.fullName}`, `settings.moduleResponsibles` is
 * filled from the same kind of picker, and `project.salesExpert` is a plain
 * text column. The task table keeps `assignedToUserId` and `assignedToName`
 * side by side, so the name is always recorded and the id is attached whenever
 * the name matches a real account.
 *
 * Writing the name straight into `assignedToUserId` — which is what happened
 * before — left the id column holding a Persian name, `assignedToName` empty,
 * and the task therefore absent from the assignee's list.
 *
 * `admin` is matched on username as well, because it is the fallback the rules
 * carry and it is an account name rather than a person's name.
 */
async function resolveAssignee(
  name: string,
): Promise<{ assignedToUserId: string | null; assignedToName: string }> {
  /*
   * Delegated, because this was the same exact-match query written out in four
   * places. An exact comparison is not the same question as «is this that
   * person»: SQL Server's collation treats ی/ي and the half-space as different
   * characters, so one differently-typed name left the task with a name and no
   * id — assigned on the card and belonging to nobody.
   *
   * No fallback here: an automation raising a task for a rule that names
   * somebody who is not on the system has nobody obvious to give it to, and
   * `notifyModuleResponsible` still tells the module's owner it exists.
   */
  return sharedResolveAssignee(name);
}

/**
 * Processes workflow rules for a given trigger.
 *
 * @param triggerType - The type of event (e.g., 'customer_created', 'proforma_outcome_change')
 * @param payload - The event data
 * @param user - The user who triggered the event (for context)
 */
export async function processWorkflowRules(
  triggerType: string,
  payload: any,
  user?: AuthUser,
): Promise<void> {
  const settings = (await loadSettings()) as any;
  const workflows = settings?.workflows || [];
  const activeRules: WorkflowRule[] = workflows.filter(
    (r: WorkflowRule) => r.active && r.triggerType === triggerType
  );

  if (activeRules.length === 0) return;

  const db = getDb();
  const enrichedPayload = await enrichPayload(payload, triggerType, db);

  for (const rule of activeRules) {
    await executeRule(rule, enrichedPayload, user, settings);
  }
}

/** Template replacement, shared by both kinds of trigger. */
function replaceTemplateVars(template: string, data: any): string {
  if (!template) return "";
  return template.replace(/\{{1,2}([^{}]+)\}{1,2}/g, (match, key) => {
    const k = key.trim();
    return data[k] !== undefined ? String(data[k]) : match;
  });
}

/**
 * One rule against one already-enriched payload.
 *
 * Split out of the loop above so a **scheduled** rule can be run the same way:
 * the time-based sweep decides *which* record is due and hands it here, and
 * everything past that point — the conditions, the assignee resolution, the
 * task and the notification — is the one implementation both kinds share. See
 * services/workflowSchedule.ts.
 */
export async function executeRule(
  rule: WorkflowRule,
  enrichedPayload: any,
  user?: AuthUser,
  loadedSettings?: any,
): Promise<void> {
  const db = getDb();
  const settings = loadedSettings ?? ((await loadSettings()) as any);

  {
    /*
     * The conditions, through the one rule that reads them.
     *
     * It used to be written out here and nowhere else, which was fine while
     * firing was the only thing that asked. A rule that closes its own task
     * when the record no longer matches asks the same question from the other
     * end, and two readings of it is how a task comes to be raised by one half
     * and never closed by the other.
     */
    if (!matchesConditions(rule.conditions, enrichedPayload)) return;

    // Execute actions
    for (const action of rule.actions) {
      if (action.type === "create_task" && action.taskConfig) {
        const config = action.taskConfig;
        const taskKind = normalizeTaskKind(config.taskKind);
        const financial = taskKind === FINANCIAL_FOLLOW_UP_KIND;
        if (financial && rule.triggerType === "proforma_outcome_change"
          && (enrichedPayload.proformaType === PROFORMA_TECHNICAL_TYPE
            || !["تأیید شده (برنده)", "نیمه برنده"].includes(enrichedPayload.newOutcome))) continue;

        /*
         * What this firing becomes if it has been ignored long enough.
         *
         * Empty for every rule that does not escalate, and for every firing
         * before the threshold — which is every firing of a rule that does not
         * repeat, since `occurrence` is 1 for ever there. The payload carries
         * the occurrence; an event-driven rule has none and reads as 1.
         */
        const occurrence = Math.max(1, Math.trunc(Number(enrichedPayload.occurrence) || 1));
        const escalation = escalationFor(config, occurrence);

        // Resolve assignee — the escalated one wins where there is one, and it
        // goes through exactly the same token resolution, so «مدیر خرید» can be
        // named as MODULE_RESPONSIBLE_purchaseOrders here as anywhere else.
        let finalAssignedTo = escalation.assignedTo || config.assignedTo
          || (financial ? "MODULE_RESPONSIBLE_transactions" : "admin");
        if (finalAssignedTo.startsWith("MODULE_RESPONSIBLE_")) {
          const mod = finalAssignedTo.replace("MODULE_RESPONSIBLE_", "");
          finalAssignedTo = settings?.moduleResponsibles?.[mod] || (financial ? "" : "admin");
        } else if (finalAssignedTo === "SALES_EXPERT") {
          if (enrichedPayload.projectId) {
            // The project's sales expert — a name held in its own column. This
            // read `ownerUserId`, which is a different thing: the account that
            // owns the record for visibility purposes, not the person selling.
            const proj = await db.project.findUnique({
              where: { id: enrichedPayload.projectId },
              select: { salesExpert: true },
            });
            finalAssignedTo = proj?.salesExpert || enrichedPayload.salesExpert || "admin";
          } else {
            finalAssignedTo = enrichedPayload.salesExpert || "admin";
          }
        }

        // Both date columns, through the one place that maps between the two
        // calendars. Only the Jalali half was written, so every automatic task
        // had a NULL `dueDate` and fell out of every due-date sort and filter.
        const today = getTodayShamsi();
        const dueDate = addDaysToShamsi(today, config.dueDaysOffset || 0);
        const assignee = await resolveAssignee(finalAssignedTo);
        if (financial && !assignee.assignedToUserId) {
          await notifyModuleResponsible(
            "transactions",
            "مسئول پیگیری مالی تعیین نشده است",
            `وظیفهٔ مالی قانون «${rule.name}» ایجاد نشد. یک کاربر فعال را به‌عنوان مسئول قانون تعیین کنید.`,
            user,
            enrichedPayload.projectId,
          );
          continue;
        }

        /*
         * What the task is *about*, which is not always the project.
         *
         * A payload naming a proforma attaches the task to that proforma: a
         * follow-up on «کدام پیش‌فاکتور» is the question the sales desk asks,
         * and a task pointing at the project cannot answer it when the project
         * carries three open quotations. The assignee is still resolved through
         * the project — SALES_EXPERT above — so the task is on the document and
         * on the right person's desk, which are two different questions.
         */
        const related = enrichedPayload.proformaId
          ? {
              relatedToType: "proforma",
              relatedToId: String(enrichedPayload.proformaId),
              relatedToName: enrichedPayload.proformaNumber
                ? String(enrichedPayload.proformaNumber)
                : null,
            }
          : {
              relatedToType: enrichedPayload.projectId ? "project" : null,
              relatedToId: enrichedPayload.projectId || null,
              relatedToName: enrichedPayload.projectName || null,
            };

        /*
         * Don't raise a second one while the first is still open.
         *
         * The trigger fires on every qualifying event — a quotation re-sent, a
         * status nudged back and forth — and without this each firing lands
         * another follow-up on a document somebody is already chasing. Checked
         * here rather than in the caller because the caller is the workflow
         * engine for every rule, and because the answer has to be read at the
         * moment of writing to be worth anything.
         */
        /*
         * What «the same reminder» means, when there is a link and when there
         * is not.
         *
         * The link is the first answer and stays the first answer: two rules
         * chasing one project should not each raise a card. But `related` is
         * null for a record that belongs to no project — a general warehouse
         * purchase order is the reported case — and the old check simply
         * *skipped itself* there, so every firing added another card with
         * nothing saying why. The fallback asks the narrower question this rule
         * can always answer: «have I already raised one on this very record?»
         */
        const sameWork = related.relatedToId
          ? {
              taskKind,
              relatedToType: related.relatedToType,
              relatedToId: related.relatedToId,
            }
          : enrichedPayload.entityId
            ? {
                taskKind,
                workflowRuleId: rule.id ?? null,
                workflowEntityId: String(enrichedPayload.entityId),
              }
            : null;

        if (!financial && config.skipIfOpenSameKind && sameWork) {
          const open = await db.task.findFirst({
            where: {
              ...sameWork,
              status: { notIn: [...FINISHED_TASK_STATUSES] },
            },
            select: {
              id: true, workflowRuleId: true, priority: true,
              assignedToUserId: true, assignedToName: true,
            },
          });
          if (open) {
            /*
             * The escalation applies to the card that is already there, rather
             * than raising a second one.
             *
             * Without this the two switches cancel each other out in silence:
             * escalation exists precisely because the reminder was ignored,
             * which means it is still open, which means `skipIfOpenSameKind`
             * skips the firing that would have escalated it. A rule configured
             * with both would print correctly on its card and never escalate —
             * exactly the shape of failure this engine keeps being repaired for.
             *
             * Escalating in place is also the honest reading of the word: «این
             * دیگر مال مدیر خرید است» is a change to the request that exists,
             * not a new request. And it keeps the board clean, which is the
             * whole reason `skipIfOpenSameKind` was switched on.
             *
             * Only ever a task **this rule** raised: the duplicate check matches
             * by kind and record, so it can perfectly well find a task a person
             * typed, and quietly reassigning somebody's own work would be worse
             * than not escalating at all. Written only when something actually
             * changes, so a sweep that finds nothing to do writes nothing.
             */
            const wants: Record<string, unknown> = {};
            if (escalation.priority && open.priority !== escalation.priority) {
              wants.priority = escalation.priority;
            }
            if (escalation.assignedTo && open.assignedToUserId !== assignee.assignedToUserId) {
              wants.assignedToUserId = assignee.assignedToUserId;
              wants.assignedToName = assignee.assignedToName;
            }
            if (open.workflowRuleId === rule.id && Object.keys(wants).length > 0) {
              await db.task.updateMany({
                where: {
                  id: open.id,
                  workflowRuleId: rule.id,
                  status: { notIn: [...FINISHED_TASK_STATUSES] },
                },
                data: wants,
              });
            }
            continue;
          }
        }

        // Create task
        const data: Prisma.TaskUncheckedCreateInput = {
          title:
            replaceTemplateVars(config.titleTemplate, enrichedPayload) ||
            `وظیفه خودکار: ${rule.name}`,
          description: replaceTemplateVars(config.descTemplate, enrichedPayload) || "",
          ...expandDateFields({ dueDate }, ["dueDate"]),
          priority: escalation.priority || config.priority || "متوسط",
          status: TASK_TODO,
          taskKind,
          assignedToUserId: assignee.assignedToUserId,
          assignedToName: assignee.assignedToName,
          ...related,
          /*
           * Where this task came from, so the rule can close its own
           * reminder when the record stops matching it.
           *
           * Stamped on every rule-raised task, not only where
           * `closeWhenResolved` is on: the flag can be switched on next
           * month, and a task raised before that would otherwise be one the
           * resolver could never find. It is also simply the truth about the
           * row, and «چه چیزی این وظیفه را ساخت» is worth answering.
           *
           * The entity is the record the rule **fired on**, which is not
           * `relatedToType`/`relatedToId` above: those say what the task is
           * about for the person reading it, and for a purchase-order rule
           * that is usually the project.
           */
          workflowRuleId: rule.id ?? null,
          workflowRuleName: rule.name ?? null,
          workflowEntityType: enrichedPayload.entityType ?? related.relatedToType ?? null,
          workflowEntityId: enrichedPayload.entityId ?? related.relatedToId ?? null,
        };
        const key = financial ? await financeFollowUpKey(rule.triggerType, rule.id, enrichedPayload, db) : null;
        if (financial && (!key || !related.relatedToId)) continue;
        const created = key
          ? await createFinanceFollowUp({ ...data, financeFollowUpKey: key }, enrichedPayload.projectId ?? null, user, today, db)
          : await db.task.create({ data });
        if (!created) continue;

        /*
         * And the person it landed on, on their phone.
         *
         * A rule-raised task is exactly as much of somebody's afternoon as one
         * a colleague typed, and it arrives with nobody to mention it. There is
         * no actor — a rule fires because a status moved or a date arrived — so
         * the message says «سیستم» rather than naming anybody.
         *
         * `notifyStaff` refuses a `SALES_FOLLOW_UP` on its own, which is
         * what keeps the standard «پیگیری پیش‌فاکتور» rule silent.
         */
        await notifyStaff({
          kind: "TASK_ASSIGNED",
          assigneeUserId: created.assignedToUserId,
          actorUserId: null,
          actorName: "سیستم",
          title: created.title,
          taskKind: created.taskKind,
          dueDate: created.dueDateJalali,
          priority: created.priority,
          projectId: created.relatedToType === "project" ? created.relatedToId : null,
          entityType: "task",
          entityId: created.id,
        });
      } else if (action.type === "send_message" && action.messageConfig) {
        const config = action.messageConfig;

        /*
         * The template is read here, not in the rule.
         *
         * A rule stores the template's id so that editing the wording in one
         * place changes every rule that uses it — which is the entire reason
         * templates exist. A body written into the rule itself is the fallback
         * for a one-off.
         */
        const template = config.templateId
          ? await db.messageTemplate.findUnique({ where: { id: config.templateId } })
          : null;

        /*
         * The trigger's own values, over the ones any message can use.
         *
         * A rule's payload knows what just happened — the new status, the
         * proforma number — and knows nothing about how the customer is
         * addressed. Without the merge, a template written on the messaging
         * screen and attached to a rule ships «{namePrefix}» to the customer:
         * `renderTemplate` leaves a placeholder standing when no key backs it,
         * which is right, and there was no key. The payload wins where the two
         * overlap, since it is closer to the event. Recipient variables are
         * owned by the addressing step, which knows the actual send channel.
         */
        const bodyTemplate = template?.body || config.bodyTemplate || "";
        const subjectTemplate = template?.subject || config.subjectTemplate || "";
        const templateTexts = [bodyTemplate, subjectTemplate];
        const channel = isChannel(config.channel) ? config.channel : null;
        const values: Record<string, unknown> = await messageVariables(
          enrichedPayload.customerId ?? null,
          enrichedPayload.projectId ?? null,
          /*
           * And the quotation, where the rule fired on one. `enrichPayload`
           * already puts `proformaNumber` on the payload, which the spread
           * below would supply anyway — naming it here is what makes the
           * *preview* and the send agree, since the preview route has only
           * these three ids and no payload to spread.
           */
          enrichedPayload.proformaId ?? null,
          templateTexts,
          { channel },
        );
        // Only what the payload actually has. A plain spread would let a key
        // present-but-empty on the payload blank out the resolved value, and
        // `renderTemplate` substitutes a present key however empty it is.
        for (const [key, value] of Object.entries(enrichedPayload)) {
          if (["addressee", "namePrefix", "contactName", "contactFirstName"].includes(key) && Object.hasOwn(values, key)) continue;
          if (value !== undefined && value !== null && value !== "") values[key] = value;
        }

        const body = renderTemplate(bodyTemplate, values).trim();
        const templateRefusal = messageVariableRefusal(templateTexts, values);

        /*
         * «فقط یک بار» — claimed before the message is queued, because the
         * unique index is the mechanism and an index can only decide at the
         * moment of insert. A row written first and checked afterwards leaves a
         * window in which two firings both send.
         *
         * A scope that cannot be answered — «یک بار برای هر پروژه» on a payload
         * naming no project — is **refused rather than sent**: sending anyway is
         * exactly the duplicate the switch was turned on to prevent, and the
         * module owner is told the way every other unreachable message is.
         */
        let onceRefusal: string | null = null;
        let claimed: string | null = null;
        if (body && !templateRefusal && isMessageOnceScope(config.sendOnce)) {
          /*
           * «یک بار برای هر مشتری» on a payload that names a project and no
           * customer is answerable, and used to be refused.
           *
           * `enrichPayload` resolves a customer *name* from an id and never an
           * id from a project, so a project-backed trigger — a supplier
           * inquiry, a packing list — carries no `customerId`. But
           * `queueForCustomer` reads the project and finds the customer itself,
           * so the message was perfectly deliverable and the scope key was the
           * only thing that could not answer: switching «فقط یک بار» on turned
           * every such rule into a permanent refusal. Read the same column the
           * queue would, before asking for the key.
           */
          let scoped = enrichedPayload;
          if (
            config.sendOnce === "CUSTOMER"
            && !enrichedPayload.customerId
            && enrichedPayload.projectId
          ) {
            const project = await db.project.findUnique({
              where: { id: String(enrichedPayload.projectId) },
              select: { customerId: true },
            });
            if (project?.customerId) {
              scoped = { ...enrichedPayload, customerId: project.customerId };
            }
          }

          const key = messageOnceKey(config.sendOnce, scoped);
          if (!key) {
            onceRefusal = "این قانون «فقط یک بار» است ولی رویدادش "
              + (config.sendOnce === "PROJECT" ? "پروژه‌ای" : "مشتری‌ای")
              + " را نام نمی‌برد، پس پیام ارسال نشد.";
          } else {
            try {
              await db.workflowMessageSend.create({
                data: {
                  ruleId: rule.id,
                  /*
                   * The action as well as the rule: a rule may carry several
                   * message actions, each with its own switch, and one key for
                   * the rule made the first action's claim refuse the second.
                   */
                  actionId: action.id || "",
                  scope: config.sendOnce,
                  scopeId: key,
                },
              });
              claimed = key;
            } catch (err) {
              // P2002: already sent for this scope. Not a fault — the whole
              // point — and deliberately silent, unlike the refusal above.
              if ((err as { code?: string })?.code !== "P2002") throw err;
              onceRefusal = "";
            }
          }
        }

        /*
         * A claim that bought nothing is given back.
         *
         * The row is written before the queue, because the unique index is the
         * mechanism and an index can only decide at the moment of insert. But
         * `queueForCustomer` can then decline — an exempted project, a customer
         * with no address, an opt-out — and the claim would have burned the
         * scope **for ever**: once the project was re-enabled or the number
         * filled in, every later matching event hit P2002 and stayed silent,
         * for a message that was never queued once. So the claim is released
         * unless a row really went into the outbox.
         */
        const releaseClaim = async () => {
          if (!claimed || !isMessageOnceScope(config.sendOnce)) return;
          await db.workflowMessageSend.deleteMany({
            where: {
              ruleId: rule.id,
              actionId: action.id || "",
              scope: config.sendOnce,
              scopeId: claimed,
            },
          });
        };

        const refusal = templateRefusal || onceRefusal;
        if (refusal) {
          /*
           * The record, not only the rule.
           *
           * `enrichPayload` has already resolved the project, the customer and
           * the document from their ids, and this notice used to throw every
           * one of them away — so «پیام خودکار ارسال نشد» named the automation
           * and left the reader to guess which of the day's events it was
           * about. A notice nobody can act on is worse than none.
           */
          await notifyModuleResponsible(
            "messaging",
            failedMessageTitle(rule.name, enrichedPayload),
            failedMessageBody(refusal, enrichedPayload),
            user,
            enrichedPayload.projectId || null,
          );
        }

        if (body && !templateRefusal && onceRefusal === null) {
          /*
           * When it should arrive.
           *
           * `delayDays` moves the day and `sendAtTime` sets the hour on
           * whichever day it lands, so "three days before the expiry, at nine
           * in the morning" is two fields rather than a cron expression. Quiet
           * hours are applied after this by the queue, so a rule that asks for
           * an unsociable hour is held rather than obeyed.
           */
          const when = new Date();
          if (Number(config.delayDays) > 0) {
            when.setDate(when.getDate() + Number(config.delayDays));
          }
          const at = /^(\d{1,2}):(\d{2})$/.exec(String(config.sendAtTime ?? "").trim());
          if (at) when.setHours(Number(at[1]), Number(at[2]), 0, 0);

          const outcome = await queueForCustomer({
            customerId: enrichedPayload.customerId ?? null,
            projectId: enrichedPayload.projectId ?? null,
            channel,
            subject: renderTemplate(subjectTemplate, values) || null,
            body,
            scheduledAt: when,
            templateId: template?.id ?? null,
            workflowRuleId: rule.id,
            workflowRuleName: rule.name,
            entityType: enrichedPayload.entityType ?? null,
            entityId: enrichedPayload.entityId ?? enrichedPayload.id ?? null,
            createdByName: `اتوماسیون: ${rule.name}`,
          });

          /*
           * A rule that cannot reach anybody is worth knowing about.
           *
           * "This customer has no mobile number" or "they opted out" is a fact
           * about the data, and a rule that silently does nothing is the kind
           * of automation people stop trusting. It goes to whoever is
           * responsible for the module rather than to a log nobody reads.
           */
          // `suppressed` is somebody having deliberately exempted this project,
          // which is not news — telling the module owner about it every time
          // would train them to ignore the notices that matter.
          // Nothing was queued, so «once» has not happened yet: see
          // `releaseClaim`. A suppressed project is released too — the exemption
          // is a decision about today, not about every event for ever.
          if (!outcome.queued) await releaseClaim();

          if (!outcome.queued && outcome.reason && !outcome.suppressed) {
            // Named the same way, and this is the half that matters most:
            // «این مشتری شماره موبایل ندارد» is a fact about one customer's
            // record, and without their name there is no screen to go to.
            await notifyModuleResponsible(
              "پیام‌ها",
              failedMessageTitle(rule.name, enrichedPayload),
              failedMessageBody(outcome.reason, enrichedPayload),
              user,
              enrichedPayload.projectId || null,
            );
          }
        }
      } else if (action.type === "send_notification" && action.notificationConfig) {
        const config = action.notificationConfig;

        // Routed through the same helper every other notice uses, which finds
        // the module's responsible and falls back to the admins who asked to
        // hear about it. Resolving the responsible here directly meant that
        // when no account matched the configured name — including the default
        // "سیستم", which is nobody — the notice was dropped without a trace.
        const title = replaceTemplateVars(config.titleTemplate, enrichedPayload) || rule.name;
        const description = replaceTemplateVars(config.descTemplate, enrichedPayload) || "";
        const recipient = isNotificationRecipient(config.recipient)
          ? config.recipient : "MODULE_RESPONSIBLE";

        if (recipient === "MODULE_RESPONSIBLE") {
          await notifyModuleResponsible(
            config.module || "سیستم", title, description, user,
            enrichedPayload.projectId || null,
          );
        } else {
          /*
           * A person rather than a module. A record that names nobody (a task
           * raised by an automation has no creator) and a deactivated account
           * fall back to the system administrators, so the notice is never
           * dropped without a trace.
           */
          const named = recipient === "USER"
            ? String(config.userId ?? "").trim() || null
            : recipient === "SYSTEM_ADMINS"
              ? null
              : recordRecipientId(recipient, enrichedPayload);
          const delivery = deadlineDelivery(rule, config);
          if (delivery !== "ERP") {
            await afterCommit("workflow staff deadline reminder", async () => {
              const outcome = await queueStaffMessage({
                userId: named,
                body: [title, description].filter(Boolean).join("\n"),
                projectId: enrichedPayload.projectId || null,
                entityType: enrichedPayload.entityType,
                entityId: enrichedPayload.entityId,
                workflowRuleId: rule.id,
                workflowRuleName: rule.name,
                createdByName: `اتوماسیون: ${rule.name}`,
              }, { channel: config.staffChannel, fallbackToSms: false });
              if (!outcome.queued && outcome.skipped) {
                await notifyModuleResponsible(
                  "messaging",
                  failedMessageTitle(rule.name, enrichedPayload),
                  failedMessageBody(STAFF_SKIP_LABELS[outcome.skipped], enrichedPayload),
                  user,
                  enrichedPayload.projectId || null,
                );
              }
            });
          }
          if (delivery === "MESSENGER") continue;
          const target = named
            ? await db.user.findFirst({ where: { id: named, isActive: true }, select: { id: true } })
            : null;
          const userIds = target
            ? [target.id]
            : (await db.user.findMany({
                where: { isSystemAdmin: true, isActive: true }, select: { id: true },
              })).map((u: { id: string }) => u.id);
          for (const userId of userIds) {
            await notifyUser({
              userId,
              actorUserId: user?.id ?? null,
              // The module's name, as the inbox groups by it, never its id.
              module: RESPONSIBLE_MODULES.find((m) => m.id === config.module)?.name
                || config.module || "اتوماسیون",
              title,
              description,
              projectId: enrichedPayload.projectId || null,
            });
          }
        }
      }
    }
  }
}

/**
 * Enriches payload with resolved names from IDs.
 */
export async function enrichPayload(payload: any, triggerType: string, db: any = getDb()): Promise<any> {
  const enriched = { ...payload };

  /*
   * Which record this rule is firing on.
   *
   * Written **after** the spread and only when the caller has not said, exactly
   * as the scheduled sweep does with `payloadIdKey` — a proforma payload carries
   * its own `projectId`, and «which project does this belong to» is a different
   * question from «which record fired this». Without it, a rule on a purchase
   * order with no project raised a task carrying no record at all, which
   * `closeWhenResolved` could never retire and `skipIfOpenSameKind` could never
   * see.
   */
  const subject = TRIGGER_ENTITY[triggerType as WorkflowTriggerType];
  if (subject && !enriched.entityId && enriched[subject.idKey]) {
    enriched.entityType = enriched.entityType ?? subject.entityType;
    enriched.entityId = String(enriched[subject.idKey]);
  }

  /*
   * 0. The proforma first, because it names the project.
   *
   * The project and customer blocks below resolve names from ids, so an id this
   * step supplies has to be in the payload before they run. It used to sit
   * fifth, which meant a rule triggered on a proforma had no `projectName` for
   * its title and no project for SALES_EXPERT to read.
   */
  if (enriched.proformaId) {
    const pf = await db.proforma.findUnique({
      where: { id: enriched.proformaId },
      // The project comes down with it so a rule triggered on a proforma can
      // still resolve SALES_EXPERT: the follow-up belongs to the document and
      // its owner belongs to the job, and a payload carrying only the first
      // leaves the assignee falling back to «admin».
      select: { proformaNumber: true, projectId: true, customerId: true, proformaType: true },
    });
    if (pf) {
      enriched.proformaType = pf.proformaType;
      if (!enriched.proformaNumber) enriched.proformaNumber = pf.proformaNumber;
      if (!enriched.projectId && pf.projectId) enriched.projectId = pf.projectId;
      if (!enriched.customerId && pf.customerId) enriched.customerId = pf.customerId;
    }
  }

  // 1. Resolve Project Info
  if (enriched.projectId) {
    const proj = await db.project.findUnique({
      where: { id: enriched.projectId },
      select: { name: true, code: true },
    });
    if (proj) {
      if (!enriched.projectName) enriched.projectName = proj.name;
      if (!enriched.projectCode) enriched.projectCode = proj.code;
    }
  } else if (triggerType === "project_created" || triggerType === "project_status_change") {
    if (!enriched.projectName) enriched.projectName = enriched.name;
    if (!enriched.projectCode) enriched.projectCode = enriched.code;
  }

  // 2. Resolve Customer Info
  if (enriched.customerId) {
    const cust = await db.customer.findUnique({
      where: { id: enriched.customerId },
      select: { companyName: true, firstName: true, lastName: true },
    });
    if (cust) {
      if (!enriched.customerName)
        enriched.customerName =
          cust.companyName || `${cust.firstName || ""} ${cust.lastName || ""}`.trim();
    }
  } else if (triggerType === "customer_created" || triggerType === "customer_updated") {
    if (!enriched.customerName)
      enriched.customerName = enriched.companyName || enriched.name;
  }

  // 3. Resolve Supplier Info
  if (enriched.supplierId) {
    const supp = await db.supplier.findUnique({
      where: { id: enriched.supplierId },
      select: { companyName: true },
    });
    if (supp) {
      if (!enriched.supplierName) enriched.supplierName = supp.companyName;
    }
  } else if (triggerType === "supplier_created") {
    if (!enriched.supplierName) enriched.supplierName = enriched.companyName || enriched.name;
  }

  // 4. Resolve Product Info
  if (enriched.productId) {
    const prod = await db.product.findUnique({
      where: { id: enriched.productId },
      select: { name: true },
    });
    if (prod) {
      if (!enriched.productName) enriched.productName = prod.name;
    }
  } else if (triggerType === "product_created" || triggerType === "product_low_stock") {
    if (!enriched.productName) enriched.productName = enriched.name;
  }

  // 6. Resolve Purchase Order Info
  if (enriched.purchaseOrderId) {
    const po = await db.purchaseOrder.findUnique({
      where: { id: enriched.purchaseOrderId },
      select: { poNumber: true },
    });
    if (po) {
      if (!enriched.poNumber) enriched.poNumber = po.poNumber;
    }
  }

  // 7. Sync status fields
  if (enriched.newStatus === undefined && enriched.status !== undefined) {
    enriched.newStatus = enriched.status;
  }
  if (enriched.status === undefined && enriched.newStatus !== undefined) {
    enriched.status = enriched.newStatus;
  }

  // 8. Sync outcome fields
  if (enriched.newOutcome === undefined && enriched.outcome !== undefined) {
    enriched.newOutcome = enriched.outcome;
  }
  if (enriched.outcome === undefined && enriched.newOutcome !== undefined) {
    enriched.outcome = enriched.newOutcome;
  }

  return enriched;
}
