import { getDb } from "../db";
import { loadSettings } from "../settings";
import { renderTemplate } from "../../utils/messaging";
import { staffAddresseeOf, staffPrefixFor } from "../../utils/honorific";
import {
  StaffAddressee, StaffChannel, StaffNotificationKind, StaffSkipReason, StaffNotifySettings,
  normalizeMobile, planStaffChannel, staffChannelChoice, staffRecipientRefusal,
  staffNotifyRefusal, staffTemplateFor,
} from "../../utils/staffNotifications";
import { channelIsActive, queueMessage, type QueueMessageInput } from "./messaging/messageService";

/**
 * Texting a colleague the work that has just been handed to them.
 *
 * Two events, both of which mean «a person gave this to you by name»: a task
 * assigned to somebody, and a referral raised for them in a project's feed. A
 * sales follow-up is not one of them and neither are the category notices —
 * `staffNotifyRefusal` is the rule and says why for each.
 *
 * Sent through `queueMessage`, which is the only way anything leaves this
 * application: the same outbox, the same quiet hours (a task assigned at
 * midnight arrives at eight, rather than waking somebody or being dropped), the
 * same dry-run switch to try it without spending anything, and the same
 * retries. There is no second sending path here and there must not be one.
 *
 * **Every caller is inside `afterCommit`.** A gateway that is down, a provider
 * row nobody has filled in, a number that turns out not to be a number — none
 * of those may fail the save that assigned the work. The task exists, the board
 * shows it, and the text is the part that can be missing.
 */

export interface StaffNotificationInput {
  kind: StaffNotificationKind;
  assigneeUserId: string | null | undefined;
  /** Whoever handed it over; null when an automation did and nobody acted. */
  actorUserId: string | null | undefined;
  actorName?: string | null;
  /** The task's title, or the message that named somebody. */
  title: string;
  taskKind?: string | null;
  dueDate?: string | null;
  priority?: string | null;
  projectId?: string | null;
  projectCode?: string | null;
  projectName?: string | null;
  /** `task` or `referral`, and its id — so the outbox row says what it was about. */
  entityType: string;
  entityId: string;
}

export interface StaffNotificationOutcome {
  queued: boolean;
  skipped?: StaffSkipReason;
  /** Which medium carried it, so a caller and the tests can see the fallback. */
  channel?: StaffChannel;
  /** True when WhatsApp was chosen and SMS carried it instead. */
  fellBack?: boolean;
}

/**
 * Queues one staff notification, or explains why it did not.
 *
 * Reports the reason rather than throwing: «this person has no mobile on their
 * account» is an ordinary answer and is fixed on the users screen, not a fault
 * in the save that triggered it.
 */
export async function notifyStaff(
  input: StaffNotificationInput,
): Promise<StaffNotificationOutcome> {
  const settings = await loadSettings() as {
    messaging?: { staffSms?: StaffNotifySettings };
    companyInfo?: { name?: string };
  } | undefined;
  const staff = settings?.messaging?.staffSms;

  /*
   * The refusals that need no account, before the account is read.
   *
   * The follow-up exclusion in particular: `completeFollowUp` raises a chase
   * several times a day per salesperson, and every one would otherwise cost a
   * user lookup for a message that is never sent.
   */
  const refusal = staffNotifyRefusal(
    {
      kind: input.kind,
      assigneeUserId: input.assigneeUserId,
      actorUserId: input.actorUserId,
      taskKind: input.taskKind,
    },
    staff,
  );
  if (refusal) return { queued: false, skipped: refusal };

  return queueStaffMessage({
    userId: input.assigneeUserId,
    body: (assignee) => renderTemplate(staffTemplateFor(input.kind, staff), {
      assigneeName: assignee.fullName ?? "",
      assigneePrefix: staffPrefixFor(assignee.gender),
      assigneeAddressee: staffAddresseeOf(assignee.gender, assignee.fullName),
      actorName: input.actorName ?? "یک همکار",
      title: input.title ?? "",
      dueDate: input.dueDate ?? "—",
      priority: input.priority ?? "",
      projectCode: input.projectCode ?? "",
      projectName: input.projectName ?? "",
      companyName: settings?.companyInfo?.name ?? "",
    }),
    projectId: input.projectId ?? null,
    entityType: input.entityType,
    entityId: input.entityId,
    createdByUserId: input.actorUserId ?? null,
    createdByName: input.actorName ?? null,
  }, staff);
}

type StaffQueueInput = Pick<QueueMessageInput,
  "projectId" | "entityType" | "entityId" | "workflowRuleId" | "workflowRuleName" | "createdByUserId" | "createdByName"
> & {
  userId: string | null | undefined;
  body: string | ((recipient: StaffAddressee) => string);
};

/** Queue a staff message using the active user's saved mobile and staff quiet hours. */
export async function queueStaffMessage(
  { userId, body, ...metadata }: StaffQueueInput,
  settings?: StaffNotifySettings,
): Promise<StaffNotificationOutcome> {
  if (!userId) return { queued: false, skipped: "NO_RECIPIENT" };
  const assignee = await getDb().user.findUnique({
    where: { id: userId },
    /*
     * `gender` is here for the honorific and nowhere else. It is deliberately
     * out of `DIRECTORY_SELECT` — a colleague's gender is not something every
     * account may enumerate through the assignment pickers, the same rule
     * `mobile` beside it follows — so this projection asks for it by name.
     */
    select: { id: true, fullName: true, isActive: true, mobile: true, gender: true },
  });
  const recipientRefusal = staffRecipientRefusal(assignee);
  if (recipientRefusal) return { queued: false, skipped: recipientRefusal };

  const recipient = normalizeMobile(assignee?.mobile);
  /*
   * `staffRecipientRefusal` already refused anything this cannot fold, so a
   * null here would mean the two rules disagree rather than that the number is
   * bad — guarded so that disagreement is a silent skip and never a crash
   * inside the save that assigned the work.
   */
  if (!recipient) return { queued: false, skipped: "BAD_MOBILE" };

  /*
   * Which medium, and whether anything at all.
   *
   * The provider row is read **only when the choice is not SMS**, because that
   * is the default and this runs on every task anybody assigns; asking a
   * question whose answer cannot change the outcome is a query per save for
   * nothing. `channelIsActive` is the worker's own reading of that flag, so
   * «is this channel on» has one answer rather than two.
   *
   * And it is asked of **the chosen channel** rather than of WhatsApp by name:
   * written the other way, a company that picked Telegram would have had its
   * handover notices decided by whether a WhatsApp line it does not use
   * happened to be switched on — silently, and in the direction that sends
   * nothing.
   */
  const choice = staffChannelChoice(settings);
  const plan = planStaffChannel(
    settings,
    choice === "SMS" ? false : await channelIsActive(choice),
  );
  if (!plan.channel) return { queued: false, skipped: plan.skipped ?? "DISABLED" };

  /*
   * One address for both. `whatsappJid` folds «09121234567» exactly as the SMS
   * gateway wants it, so the normalised number is what each of them is handed —
   * there is no second address book and nothing per-channel to keep in step.
   */
  await queueMessage({
    ...metadata,
    channel: plan.channel,
    recipient,
    recipientName: assignee?.fullName ?? null,
    body: typeof body === "string" ? body : body(assignee),
    /*
     * Exempt from the two company-wide holds — `isCustomerFacing` is the rule
     * and says why. A **quiet day** («جمعه و تعطیل رسمی نباید به مشتری پیام
     * زد») is a courtesy to somebody outside the company, while a colleague
     * handed a job on a Friday they are working needs to hear that morning
     * rather than on Saturday; and a **dry run** is for trying a rule out
     * without writing to a customer, so a handover still arrives rather than
     * evaporating for as long as somebody leaves the switch on.
     *
     * The quiet **hours** are not one of those holds and still apply, so a task
     * assigned at 03:00 waits until the window opens.
     */
    audience: "STAFF",
  });

  return { queued: true, channel: plan.channel, fellBack: plan.fellBack };
}
