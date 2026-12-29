import type { WorkflowRule } from "../types";
import { TASK_PRIORITIES } from "./moduleStatuses";
import { FINANCIAL_FOLLOW_UP_KIND, TASK_KINDS, type TaskKind } from "./salesFollowUp";
import {
  ENRICHED_PAYLOAD_VARIABLES, NOTIFICATION_RECIPIENTS, RESPONSIBLE_MODULES, SCHEDULE_MODEL_FIELDS,
  isNotificationRecipient,
  WORKFLOW_ACTION_TYPES, WORKFLOW_OPERATORS,
  TRIGGER_ENTITY, TriggerField,
  WORKFLOW_ASSIGNEE_TOKENS, WORKFLOW_TRIGGERS, isAssigneeToken, isResponsibleModule,
  templateVariablesFor, triggerFields,
} from "./workflowTriggers";
import { ALL_CHANNELS, ALL_MESSAGE_VARIABLES, isChannel } from "./messaging";
import { SCHEDULE_SUBJECTS, supportsDeadlineMessenger } from "./workflowSchedule";
import { STAFF_CHANNELS, isStaffChannel } from "./staffNotifications";
import { conditionValueList } from "./workflowConditions";

/**
 * Describing a workflow rule in Persian and getting the form filled in.
 *
 * Building one by hand means knowing which of twenty-four triggers reports the
 * event you mean, which of that trigger's fields the engine actually emits, and
 * which values that field can hold — and getting any of those wrong produces a
 * rule that saves cleanly, prints correctly on its card and **never fires**.
 * That is this module's whole reason for existing, and it is the same failure
 * the trigger catalogue was written to end: a rule that never fires looks
 * exactly like one waiting for its event.
 *
 * Two decisions hold it up.
 *
 * **It drafts into the form; it does not write the rule.** The assistant's
 * ordinary action path — propose, store the payload server-side, confirm — is
 * for records a person reads once. A workflow rule is *configuration that fires
 * for ever*, and the form is the only thing that explains it: which trigger,
 * which condition, who it lands on, how long they have. So the draft lands in
 * the editor the person already knows, they correct it, and the **existing**
 * save button is the only writer. There is no second write path and no second
 * copy of the save-time validation.
 *
 * **The catalogue decides, not the model.** Every trigger, field, value,
 * schedule subject, priority and assignee token is handed to the model in the
 * prompt *and* checked again here on the way back. Anything not in the
 * catalogue is dropped and reported in Persian rather than passed through — the
 * same rule the product adviser follows about ids: a model is if anything more
 * likely than a person to write «تأیید شده» into a column that has never held
 * it, because it is a plausible thing to write.
 */

/* ------------------------------ the catalogue ----------------------------- */

/**
 * How a field's permitted values are written into the prompt.
 *
 * The **hint** is the half that was missing, and its absence cost a real rule.
 * A list of values is not a definition: «مرحله پروژه: جدید | در حال مذاکره | …»
 * tells a reader what may be written and nothing about what any of it *means*,
 * so «۳ روز پس از ایجاد پروژه، اگر استعلام قیمت ثبت نشده باشد» — which is
 * exactly `stage = جدید` — was refused as inexpressible. The catalogue is the
 * authority here as everywhere, so the meaning belongs in the catalogue beside
 * the values rather than in a sentence written into this prompt.
 */
function describeField(field: TriggerField): string {
  const values = field.options?.length
    ? field.options.join(" | ")
    : "«هر مقدار» (عدد یا متن آزاد)";
  const line = `    ${field.value} — ${field.label}: ${values}`;
  return field.hint ? `${line}\n      ↳ ${field.hint}` : line;
}

/**
 * The whole of what a rule may say, as text for the prompt.
 *
 * Written from the catalogue on every request rather than kept as a string: a
 * trigger added to `workflowTriggers.ts` and not to a hand-written prompt is
 * a trigger the assistant would never propose, which is the drift in its
 * quietest form.
 */
export function workflowCatalogue(templates: readonly { id: string; name: string }[]): string {
  const triggers = Object.entries(WORKFLOW_TRIGGERS)
    .map(([id, spec]) => {
      const fields = spec.fields.map(describeField).join("\n");
      return `  ${id} — ${spec.label}\n${fields || "    (بدون شرط)"}`;
    })
    .join("\n");

  const subjects = Object.entries(SCHEDULE_SUBJECTS)
    .map(([id, s]) => `  ${id} — ${s.label}`)
    .join("\n");

  const scheduleFields = Object.entries(SCHEDULE_MODEL_FIELDS)
    .map(([model, fields]) => `  ${model}:\n${fields.map(describeField).join("\n")}`)
    .join("\n");

  const assignees = WORKFLOW_ASSIGNEE_TOKENS
    .map((t) => `  ${t.value} — ${t.label}`)
    .join("\n");

  /*
   * The variables a **customer message** may use. Deliberately kept apart from
   * the ones a task title may use: `messageVariables` is merged into the
   * payload only for `send_message`, so offering «{addressee}» for a task title
   * would print those nine characters onto somebody's card.
   */
  const variables = ALL_MESSAGE_VARIABLES
    .map((v) => `  {${v.key}} — ${v.label}`)
    .join("\n");

  /*
   * And the ones every rule's own text may use, derived rather than typed.
   *
   * This was six names written into the prompt by hand — {proformaNumber},
   * {projectName}, {projectCode}, {poNumber}, {newStatus}, {newOutcome} — which
   * named none of the fields the newer triggers carry: a rule on a completed
   * milestone could not put {milestoneTitle} in its title because nothing ever
   * told the model the key existed. The trigger's own fields are listed under
   * each trigger above, so this is the part that is true whatever was chosen.
   */
  const payloadVariables = ENRICHED_PAYLOAD_VARIABLES
    .map((v) => `  {${v.key}} — ${v.label}`)
    .join("\n");

  const modules = RESPONSIBLE_MODULES
    .map((m) => `  ${m.id} — ${m.name}`)
    .join("\n");

  const templateList = templates.length
    ? templates.map((t) => `  ${t.id} — ${t.name}`).join("\n")
    : "  (هیچ قالبی ساخته نشده است — پس اقدام ارسال پیام قابل استفاده نیست)";

  return [
    "## رویدادها (triggerType) و شرط‌هایی که هرکدام می‌پذیرند",
    triggers,
    "",
    "## اگر triggerType برابر time_elapsed باشد، schedule لازم است",
    "  schedule.subject یکی از این‌هاست:",
    subjects,
    "  schedule.days: عدد صحیح نامنفی — schedule.direction: after یا before",
    // A repeat only became safe once the reminder could retire itself: without
    // `closeWhenResolved` the loop ends only at a counter, which is a guess.
    "  schedule.repeatEveryDays: عدد صحیح نامنفی — ۰ یا نیامده یعنی فقط یک بار؛",
    "    عددی بزرگ‌تر یعنی تا وقتی شرط برقرار است هر این تعداد روز دوباره اجرا شود.",
    "    برای «تا وقتی جواب ندادند پیگیری کن» لازم است و باید همراه با",
    "    closeWhenResolved: true باشد، وگرنه یادآوری بعد از حل شدن مشکل هم می‌ماند.",
    "  schedule.maxOccurrences: عدد صحیح نامنفی — ۰ یا نیامده یعنی بی‌نهایت.",
    "  شرط‌های یک قانون زمان‌بندی‌شده روی خودِ رکورد سنجیده می‌شوند:",
    scheduleFields,
    "",
    "## اپراتورهای شرط",
    /*
     * Built from the catalogue, or the first operator added to the union is one
     * the assistant is never told about — the same fault the trigger list had.
     */
    `  ${WORKFLOW_OPERATORS.map((o) => `${o.value} (${o.label})`).join(" | ")}`,
    "  شرط‌های یک قانون با «و» ترکیب می‌شوند، نه «یا». پس «اگر وضعیت الف یا ب بود»",
    "  را هرگز با دو شرط equals ننویس (هیچ‌وقت اجرا نمی‌شود) و هرگز به دو قانون",
    "  جداگانه نشکن: با یک شرط in بنویس و مقادیر را با «،» جدا کن — مثلاً",
    '  {"field":"status","operator":"in","value":"جدید، در حال مذاکره"}.',
    "",
    "## اقدام‌ها (actions[].type)",
    "  create_task — ساخت وظیفه. taskConfig: titleTemplate, descTemplate,",
    "    assignedTo, priority, dueDaysOffset, taskKind, skipIfOpenSameKind, closeWhenResolved,",
    "    escalateAfterOccurrences, escalatePriority, escalateAssignedTo",
    "  send_message — ارسال پیام به مشتری. messageConfig:",
    "    templateId — شناسهٔ یکی از قالب‌های فهرست پایین، اگر یکی از آن‌ها دقیقاً",
    "      همان چیزی است که کاربر می‌خواهد بگوید.",
    "    newTemplate — اگر هیچ‌کدام مناسب نیست، به‌جای templateId این را بنویس:",
    "      {\"name\":\"یک نام کوتاه فارسی\",\"body\":\"متن پیام\"} و متن را از",
    "      همان جمله‌ای بساز که کاربر خواسته. هر دو را با هم نفرست.",
    `    channel (${ALL_CHANNELS.join(" | ")} یا نیامده = ترجیح پروژه), delayDays, sendAtTime`,
    "    delayDays: عدد صحیح نامنفی — «۲ روز بعد» برای یک پیام یعنی همین، نه dueDaysOffset",
    "      (آن مال وظیفه است).",
    "  send_notification — اعلان داخلی. notificationConfig:",
    "    titleTemplate, descTemplate, module, recipient",
    `    recipient: ${NOTIFICATION_RECIPIENTS.filter((r) => r.value !== "USER").map((r) => r.value).join(" | ")}`,
    "      (نیامده = MODULE_RESPONSIBLE). RECORD_ASSIGNEE یعنی مسئول/ارجاع‌شوندهٔ همان وظیفه یا ارجاع،",
    "      RECORD_REQUESTER ایجادکننده/ارجاع‌دهنده — برای سررسید وظیفه (task_due) و مهلت ارجاع (referral_due).",
    "      «۱ روز قبل از سررسید به خودش خبر بده» = task_due + before + 1 + taskOpen = true + RECORD_ASSIGNEE.",
    "      برای یادآوری سررسید به پرسنل، با RECORD_ASSIGNEE یا RECORD_REQUESTER از delivery استفاده کن.",
    "      delivery: ERP (پیش‌فرض)، MESSENGER (فقط پیام‌رسان) یا BOTH (هر دو).",
    `      برای MESSENGER یا BOTH، staffChannel یکی از ${STAFF_CHANNELS.join(" | ")} باشد.`,
    "",
    "## مقادیر مجاز notificationConfig.module (شناسه ماژول، نه نام فارسی)",
    modules,
    "",
    "## مقادیر مجاز taskConfig",
    `  priority: ${TASK_PRIORITIES.join(" | ")}`,
    `  taskKind: ${TASK_KINDS.join(" | ")}`,
    "  dueDaysOffset: عدد صحیح نامنفی — چند روز بعد از اجرای قانون سررسید شود",
    "  skipIfOpenSameKind: true | false",
    // The reminder retires itself when the record stops matching. Worth the
    // model knowing about, because a rule that chases something is exactly
    // the rule that should not leave its own reminder behind.
    "  closeWhenResolved: true | false — برای یادآوری‌ها true، برای کاری که به‌هرحال باید انجام شود false",
    "  escalateAfterOccurrences: عدد صحیح نامنفی — فقط برای قانون تکرارشونده معنی دارد.",
    "    ۰ یا نیامده یعنی بدون تشدید. از تکرار بعد از این عدد به بعد اعمال می‌شود.",
    `  escalatePriority: ${TASK_PRIORITIES.join(" | ")} — اولویت پس از تشدید`,
    "  escalateAssignedTo: مسئول پس از تشدید، از همان فهرست assignedTo",
    "  assignedTo یکی از این نشانه‌ها یا نام کامل یک کاربر:",
    assignees,
    "",
    "## متغیرهای متن وظیفه و اعلان (titleTemplate / descTemplate)",
    /*
     * «همیشه در دسترس» was the lie this list told, and it cost a real rule:
     * every one of these is resolved from an id, so a trigger whose payload
     * carries none of them can never fill it in — the screen offered
     * {proformaNumber} on a project rule and the renderer printed the token.
     * The sanitiser drops what the chosen trigger cannot reach; saying so here
     * is what stops the model proposing it in the first place.
     */
    "  این‌ها فقط وقتی پر می‌شوند که رویداد انتخاب‌شده به آن رکورد برسد —",
    "  مثلاً {proformaNumber} فقط روی رویدادهای پیش‌فاکتور، نه روی رویدادهای پروژه:",
    payloadVariables,
    "  به‌علاوهٔ فیلدهای همان رویدادی که انتخاب کرده‌ای (فهرست‌شده در بالا) —",
    "  مثلاً {milestoneTitle} برای project_milestone_completed.",
    "  متغیری که در این دو فهرست نباشد، عیناً با همان آکولادها روی کارت وظیفه",
    "  چاپ می‌شود؛ پس چیزی ننویس که مطمئن نیستی.",
    "",
    "## متغیرهای متن پیامِ مشتری (فقط برای send_message)",
    variables,
    "",
    "## قالب‌های پیام موجود (برای send_message)",
    templateList,
  ].join("\n");
}

/** The instructions, with the catalogue under them. */
export function buildWorkflowDraftPrompt(
  templates: readonly { id: string; name: string }[],
): string {
  return [
    "تو دستیار پیکربندی «قوانین گردش‌کار» یک سیستم ERP فارسی هستی.",
    "کاربر به زبان خودش می‌گوید چه اتوماسیونی می‌خواهد و تو آن را به یک قانون",
    "تبدیل می‌کنی.",
    "",
    "قواعدی که هرگز نباید بشکنی:",
    "۱) فقط و فقط از رویدادها، فیلدها و مقادیر فهرست زیر استفاده کن. اگر مقداری",
    "   در فهرست نیست، آن را ننویس — قانونی که مقدار ناموجود دارد ذخیره می‌شود،",
    "   درست به نظر می‌رسد و هرگز اجرا نمی‌شود.",
    "۲) «وضعیت ثبت‌شده پیش‌فاکتور» (proforma_status_change) فقط «پیش‌نویس» و",
    "   «ارسال شده» را دارد؛ «برنده»، «باخته» و «لغو شده» وضعیت نهایی‌اند و به",
    "   proforma_outcome_change تعلق دارند. این دو را با هم اشتباه نگیر.",
    "۳) اگر خواسته‌ی کاربر با هیچ رویدادی در فهرست قابل بیان نیست، به‌جای انتخاب",
    "   نزدیک‌ترین گزینه، فیلد refusal را پر کن و بگو چه چیزی کم است.",
    // The other half of rule ۳, and the reason it is written out: refusing is
    // right for a request the system cannot express and wrong for one it can.
    // «فلان کار هنوز انجام نشده» has no event by construction — nothing
    // happened — and is answered by the *state* the record is in, which the
    // hints under each field spell out.
    "۳-الف) ولی پیش از refusal، حتماً یک بار دنبال فیلدِ «وضعیت/مرحله» بگرد.",
    "   «هنوز فلان کار انجام نشده» رویداد ندارد — چون هیچ اتفاقی نیفتاده — و",
    "   تقریباً همیشه با time_elapsed به‌علاوهٔ شرط روی همان فیلدِ محاسبه‌شده",
    "   گفته می‌شود. توضیح زیر هر فیلد (↳) می‌گوید هر مقدار یعنی چه؛ آن را بخوان.",
    "   مثال: «۳ روز از ایجاد پروژه گذشت و استعلام قیمتی ثبت نشد» یعنی",
    "   time_elapsed + subject=project_creation + days=3 + شرط stage برابر «جدید».",
    "   فقط وقتی refusal بده که حتی با این فیلدها هم نتوان خواسته را گفت.",
    // The sanitiser downgrades one raised elsewhere, but a rule the model never
    // writes is a warning the person never has to read.
    "برای وظیفهٔ پیگیری پیش‌پرداخت، وصول مطالبات یا تسویه، action.type=create_task و taskKind=FINANCIAL_FOLLOW_UP است.",
    "با «بعد از برنده‌شدن پیش‌فاکتور»، از proforma_outcome_change و شرط newOutcome equals تأیید شده (برنده) استفاده کن. نیمه برنده را فقط در صورت درخواست کاربر اضافه کن.",
    "با «بعد از تحویل، تسویه را پیگیری کن» از project_delivery_completed استفاده کن. این رویداد رسیدن همهٔ اقلام برنده به مشتری است و شرط وضعیت محموله لازم ندارد.",
    "در پیگیری مالی، اگر مسئول دیگری تعیین نشده assignedTo=MODULE_RESPONSIBLE_transactions است. skipIfOpenSameKind=true و closeWhenResolved=false.",
    "ثبت نتیجه، اقدام بعدی و سابقهٔ مالی بخشی از همین نوع وظیفه است. برای آن اقدام جداگانه یا ثبت تراکنش نساز.",
    "۳-ب) taskKind برابر SALES_FOLLOW_UP فقط وقتی مجاز است که خودِ رویداد یا",
    "   subject زمان‌بندی، یک پیش‌فاکتور را نام ببرد (proforma_*). پیگیری فروشی",
    "   که به پیش‌فاکتور وصل نباشد، ساخته می‌شود و از هیچ صفحه‌ای بسته نمی‌شود.",
    "   برای بقیهٔ رویدادها taskKind را GENERAL بگذار.",
    "۴) برای «چند روز بعد از یک تاریخ» دو راه هست و هر دو درست‌اند: یا رویدادِ",
    "   همان لحظه به‌علاوهٔ تأخیرِ خودِ اقدام (dueDaysOffset برای وظیفه،",
    "   delayDays برای پیام)، یا time_elapsed. اگر رویدادی برای آن لحظه وجود",
    "   دارد آن را ترجیح بده، چون وظیفه از همان ابتدا روی تخته دیده می‌شود.",
    // The reported fault, written as a rule because it is the one the model is
    // most likely to reproduce: the sentence a person says («یک هفته بعد از
    // ارسال، نتیجه را بپرس») names the event and never the state.
    "۴-الف) پیامی که از مشتری چیزی می‌پرسد، باید شرطِ «هنوز همان وضعیت برقرار",
    "   است» داشته باشد — نه فقط شرطِ رویدادی که قبلاً افتاده. شرط‌های یک قانون",
    "   زمان‌بندی‌شده در لحظهٔ اجرا روی رکورد سنجیده می‌شوند، پس این کار شدنی است",
    "   و نکردنش یعنی پیام برای کسی می‌رود که وضعیتش عوض شده.",
    "   مثال: «یک هفته پس از ارسال پیش‌فاکتور، نتیجهٔ بررسی را بپرس» بدون شرط،",
    "   برای مشتری‌ای هم می‌رود که همان هفته سفارشش را قطعی کرده. درستش:",
    "   time_elapsed + proforma_sent + ۷ روز + شرط‌های settled=false،",
    "   followUpState=OPEN، superseded=false و chaseCount کمتر از ۱.",
    "۴-ب) برای «چند روز بعد» وقتی وضعیت ممکن است در این فاصله عوض شود،",
    "   time_elapsed را ترجیح بده نه delayDays: delayDays پیام را همان لحظه در",
    "   صف می‌گذارد و دیگر هیچ شرطی دوباره سنجیده نمی‌شود.",
    "۵) فقط JSON برگردان، بدون توضیح و بدون بلوک کد.",
    "",
    "شکل خروجی:",
    '{"name":"...","triggerType":"...","schedule":{"subject":"...","days":2,',
    '"direction":"after"},"conditions":[{"field":"...","operator":"equals",',
    '"value":"..."}],"actions":[{"type":"create_task","taskConfig":{...}}],',
    '"summary":"یک جمله فارسی که می‌گوید این قانون کِی و چه کار می‌کند",',
    '"refusal":null}',
    "",
    workflowCatalogue(templates),
  ].join("\n");
}

/* ------------------------------ the sanitiser ----------------------------- */

/*
 * The catalogue's own list, not a sixth typing of it.
 *
 * Written out here it silently downgraded anything it did not know to
 * «equals» — so the first operator added to the union would have been one the
 * assistant could never produce, and the rule it drafted would have read
 * correctly on its card while asking a narrower question than the sentence it
 * came from.
 */
const OPERATORS = WORKFLOW_OPERATORS.map((o) => o.value) as readonly string[];
/*
 * The ids come from the catalogue, not from a fourth copy of the list: the
 * settings screen's dropdown and its rule card each kept their own and one of
 * them drifted the moment a third action type arrived, so every message rule
 * read on the card as a notification to a module owner.
 */
const ACTION_TYPES = WORKFLOW_ACTION_TYPES.map((a) => a.value);

export interface DraftContext {
  /** Template ids that actually exist — a `send_message` needs one of them. */
  templateIds: readonly string[];
  /** The rule's name when the model gives none: the user's own sentence. */
  fallbackName: string;
}

/**
 * A message the rule wants to send that no stored template says.
 *
 * The wording is the most valuable half of a sentence like «در صورت باختن یک
 * پروژه به مشتری پیام بده که متأسفیم …», and before this it was thrown away:
 * `send_message` needs a `templateId`, the model cannot invent one that exists,
 * so the whole action was dropped with a warning and the person got a rule that
 * did nothing. That is the «feature that does nothing» shape, reached from the
 * one screen meant to prevent it.
 *
 * It is deliberately **not** written into the rule as `bodyTemplate`. Templates
 * are edited in one place so that changing the wording changes every rule that
 * uses it, and a second editable copy on the rule is exactly how the two come
 * to disagree — the reason `template?.body` beats `config.bodyTemplate` in the
 * engine. So the draft *proposes*, the settings screen opens its existing
 * «ساخت قالب جدید» form with these boxes already filled in, and
 * `messagingApi.createTemplate` stays the only writer of a template.
 */
export interface DraftTemplateProposal {
  /** Which action in the drafted rule it belongs to. */
  actionIndex: number;
  name: string;
  /** Only an email has one; blank for the other two channels. */
  subject: string;
  body: string;
}

export interface DraftResult {
  rule: WorkflowRule | null;
  /** One Persian sentence per thing dropped or corrected. */
  warnings: string[];
  /** Set when nothing usable came back. `rule` is null. */
  refusal: string | null;
  /** The model's own one-line description, when it gave one. */
  summary: string;
  /**
   * The wording for a message action that named no stored template. One at a
   * time: the editor draws a single template form, and two proposals racing for
   * it would type into each other — a second is reported as a warning instead.
   */
  templateDraft: DraftTemplateProposal | null;
}

const text = (value: unknown, max = 400): string =>
  String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** A non-negative whole number, or the fallback. Never negative, never NaN. */
function wholeNumber(value: unknown, fallback: number): number {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * The `{tokens}` in a template that nothing will fill in.
 *
 * **The pattern is `replaceTemplateVars`'s own**, deliberately: that function
 * matches one or two braces and prints anything it cannot resolve *exactly as
 * written*, so a token this check reads differently from the renderer is a
 * check that passes while `{مسئول}` reaches a colleague's task card verbatim.
 * `test:rules` holds the two patterns against each other for that reason.
 */
const TEMPLATE_TOKEN = /\{{1,2}([^{}]+)\}{1,2}/g;

function unknownTokens(template: string, allowed: ReadonlySet<string>): string[] {
  const found: string[] = [];
  for (const match of String(template ?? "").matchAll(TEMPLATE_TOKEN)) {
    const key = match[1].trim();
    if (key && !allowed.has(key) && !found.includes(key)) found.push(key);
  }
  return found;
}

/**
 * The fields a condition may name, which depend on the trigger — and for a
 * scheduled rule on the *record* its date belongs to, not on the trigger.
 */
function fieldsFor(triggerType: string, subject: string | null): readonly TriggerField[] {
  if (triggerType !== "time_elapsed") return triggerFields(triggerType);
  const model = subject ? SCHEDULE_SUBJECTS[subject]?.model : null;
  return (model && SCHEDULE_MODEL_FIELDS[model]) || [];
}

/**
 * Turns whatever the model answered into a rule this application can run, or
 * into a refusal.
 *
 * Pure and clock-free: ids are placeholders the caller re-stamps, so the same
 * input always produces the same output and `test:rules` can hold it.
 */
export function sanitizeDraftedRule(raw: unknown, ctx: DraftContext): DraftResult {
  const warnings: string[] = [];
  const answer = (raw ?? {}) as Record<string, unknown>;
  const summary = text(answer.summary, 300);

  const refusal = text(answer.refusal, 300);
  if (refusal) return { rule: null, warnings, refusal, summary, templateDraft: null };

  /*
   * The trigger is the one thing with no sensible default: a rule pointed at an
   * event this application does not emit is a rule that never runs, and quietly
   * substituting a nearby one would be the very fault this module exists to
   * avoid.
   */
  const triggerType = text(answer.triggerType, 60);
  if (!(triggerType in WORKFLOW_TRIGGERS)) {
    return {
      rule: null,
      warnings,
      refusal: `رویداد «${triggerType || "نامشخص"}» در این سیستم وجود ندارد. لطفاً خواسته‌تان را کمی دقیق‌تر بنویسید.`,
      summary,
      templateDraft: null,
    };
  }

  let schedule: WorkflowRule["schedule"];
  if (triggerType === "time_elapsed") {
    const rawSchedule = (answer.schedule ?? {}) as Record<string, unknown>;
    const subject = text(rawSchedule.subject, 60);
    if (!SCHEDULE_SUBJECTS[subject]) {
      return {
        rule: null,
        warnings,
        refusal: `تاریخی که قانون باید از آن بشمارد («${subject || "نامشخص"}») شناخته نشد.`,
        summary,
        templateDraft: null,
      };
    }
    const direction = rawSchedule.direction === "before" ? "before" : "after";
    /*
     * The repeat is clamped rather than refused: an absurd number is a rule
     * that fires too often, which a person sees on the form and corrects, while
     * refusing the whole draft over it would throw away a rule that is
     * otherwise right. Zero — the value a model omits — is the old behaviour.
     */
    schedule = {
      subject,
      days: wholeNumber(rawSchedule.days, 0),
      direction,
      repeatEveryDays: wholeNumber(rawSchedule.repeatEveryDays, 0),
      maxOccurrences: wholeNumber(rawSchedule.maxOccurrences, 0),
    };
  }

  /* ------------------------------- conditions ----------------------------- */

  const allowed = fieldsFor(triggerType, schedule?.subject ?? null);
  const conditions: WorkflowRule["conditions"] = [];

  for (const entry of (Array.isArray(answer.conditions) ? answer.conditions : []).slice(0, 8)) {
    const cond = (entry ?? {}) as Record<string, unknown>;
    const field = text(cond.field, 60);
    const spec = allowed.find((f) => f.value === field);
    if (!spec) {
      warnings.push(`شرط روی «${field || "بدون نام"}» حذف شد: این رویداد چنین فیلدی ندارد.`);
      continue;
    }

    const operator = OPERATORS.includes(String(cond.operator))
      ? (cond.operator as WorkflowRule["conditions"][number]["operator"])
      : "equals";

    let value = text(cond.value, 200);
    /*
     * A field with a fixed list is exactly where an invented value hides: the
     * rule saves and matches nothing, for ever, with no error anywhere.
     *
     * «یکی از این‌ها باشد» names a *list*, so it is checked entry by entry and
     * the good ones are **kept**: a model that writes «جدید، در حال مذاکره،
     * مذاکره» has one value wrong and two right, and dropping the whole
     * condition over the third would throw away the rule that was asked for.
     * A list with nothing left standing is dropped, since an empty `in` matches
     * no record at all.
     */
    if (spec.options?.length) {
      if (operator === "in") {
        const asked = conditionValueList(value);
        const good = asked.filter((v) => spec.options!.includes(v));
        const bad = asked.filter((v) => !spec.options!.includes(v));
        if (bad.length > 0) {
          warnings.push(
            `از شرط «${spec.label}» مقدار${bad.length > 1 ? "های" : ""} «${bad.join("، ")}» حذف شد: `
            + `جزو مقادیر مجاز آن نیست (${spec.options.join("، ")}).`,
          );
        }
        if (good.length === 0) {
          warnings.push(`شرط «${spec.label}» حذف شد: هیچ‌کدام از مقادیرش معتبر نبود.`);
          continue;
        }
        value = good.join("، ");
      } else if (!spec.options.includes(value)) {
        warnings.push(
          `شرط «${spec.label}» حذف شد: مقدار «${value}» جزو مقادیر مجاز آن نیست (${spec.options.join("، ")}).`,
        );
        continue;
      }
    }
    if (!value) {
      warnings.push(`شرط «${spec.label}» حذف شد: مقداری برای مقایسه تعیین نشده بود.`);
      continue;
    }

    conditions.push({ field, operator, value });
  }

  /* -------------------------------- actions ------------------------------- */

  const scheduleModel = schedule?.subject
    ? SCHEDULE_SUBJECTS[schedule.subject]?.model ?? null
    : null;

  /*
   * What a title or description may name. The trigger's own fields plus the
   * keys `enrichPayload` guarantees — anything else is printed verbatim by the
   * renderer, which is a task card reading «تمدید {milestoneTitle}».
   */
  const templateKeys = new Set(
    templateVariablesFor(triggerType, scheduleModel).map((v) => v.key),
  );

  /*
   * And what a **customer message** may name, which is a wider set and a
   * separate one: `send_message` merges `messageVariables` under the payload
   * before rendering, so {addressee} and {companyName} resolve there and print
   * as nine literal characters on a task card. Kept apart for that reason.
   */
  const messageKeys = new Set([
    ...templateKeys,
    ...ALL_MESSAGE_VARIABLES.map((v) => v.key),
  ]);

  /** The one message wording this draft still needs a template for. */
  let templateDraft: DraftTemplateProposal | null = null;

  /*
   * Whether this rule's payload names a quotation, which decides whether a
   * `SALES_FOLLOW_UP` is even possible.
   *
   * A chase raised against anything else is a genuine trap rather than an
   * untidiness: `completeFollowUp` refuses a task whose `relatedToType` is not
   * «proforma» and the ordinary tick refuses a follow-up, so such a task can be
   * closed from **no screen in the application** — it sits on a board for ever.
   */
  const namesProforma = triggerType === "time_elapsed"
    ? scheduleModel === "proforma"
    : TRIGGER_ENTITY[triggerType as keyof typeof TRIGGER_ENTITY]?.entityType === "proforma";

  const actions: WorkflowRule["actions"] = [];

  for (const entry of (Array.isArray(answer.actions) ? answer.actions : []).slice(0, 5)) {
    const action = (entry ?? {}) as Record<string, unknown>;
    const type = text(action.type, 40);
    if (!(ACTION_TYPES as readonly string[]).includes(type)) {
      warnings.push(`اقدام «${type || "بدون نوع"}» حذف شد: چنین اقدامی وجود ندارد.`);
      continue;
    }

    const id = `act-${actions.length + 1}`;

    if (type === "create_task") {
      const config = (action.taskConfig ?? {}) as Record<string, unknown>;
      const titleTemplate = text(config.titleTemplate, 200);
      if (!titleTemplate) {
        warnings.push("اقدام ساخت وظیفه حذف شد: عنوان وظیفه خالی بود.");
        continue;
      }

      const priority = (TASK_PRIORITIES as readonly string[]).includes(String(config.priority))
        ? (config.priority as "پایین" | "متوسط" | "بالا" | "فوری")
        : "متوسط";

      const requestedFinancial = config.taskKind === FINANCIAL_FOLLOW_UP_KIND;
      const assignedTo = text(config.assignedTo, 120)
        || (requestedFinancial ? "MODULE_RESPONSIBLE_transactions" : "");
      if (!assignedTo) {
        warnings.push("مسئول وظیفه تعیین نشد؛ پیش از ذخیره آن را انتخاب کنید.");
      } else if (!isAssigneeToken(assignedTo)) {
        // A person's own name is legitimate — the engine looks it up in the
        // directory — so it is passed through with a note rather than dropped.
        warnings.push(`مسئول وظیفه به‌صورت نام («${assignedTo}») تعیین شد؛ بررسی کنید چنین کاربری وجود دارد.`);
      }

      let taskKind = (TASK_KINDS as readonly string[]).includes(String(config.taskKind))
        ? (config.taskKind as TaskKind)
        : "GENERAL";
      /*
       * Downgraded rather than refused: the rest of the rule is usually right
       * and «یک وظیفه بساز» is still what the person asked for. What must not
       * happen is the chase itself, which nothing could ever close.
       */
      if (taskKind === "SALES_FOLLOW_UP" && !namesProforma) {
        taskKind = "GENERAL";
        warnings.push(
          "نوع وظیفه به «عمومی» تغییر کرد: «پیگیری فروش» فقط روی رویدادی معنی دارد که "
          + "خودش یک پیش‌فاکتور را نام می‌برد، وگرنه وظیفه ساخته می‌شود و از هیچ صفحه‌ای "
          + "قابل بستن نیست.",
        );
      }

      const descTemplate = text(config.descTemplate, 1000);
      for (const token of unknownTokens(`${titleTemplate} ${descTemplate}`, templateKeys)) {
        warnings.push(
          `متغیر «{${token}}» در متن وظیفه شناخته نشد و عیناً روی کارت چاپ می‌شود؛ آن را اصلاح کنید.`,
        );
      }

      actions.push({
        id,
        type: "create_task",
        taskConfig: {
          titleTemplate,
          descTemplate,
          assignedTo,
          priority,
          dueDaysOffset: wholeNumber(config.dueDaysOffset, 0),
          taskKind,
          skipIfOpenSameKind: requestedFinancial || config.skipIfOpenSameKind === true,
          closeWhenResolved: !requestedFinancial && config.closeWhenResolved === true,
          escalateAfterOccurrences: wholeNumber(config.escalateAfterOccurrences, 0),
          /*
           * The priority is checked against the list, exactly as the ordinary
           * one is — an invented value here would save cleanly and escalate to
           * a word the board cannot order. Absent is «no change», which is why
           * it falls to undefined rather than to «متوسط».
           */
          escalatePriority: (TASK_PRIORITIES as readonly string[]).includes(String(config.escalatePriority))
            ? (config.escalatePriority as "پایین" | "متوسط" | "بالا" | "فوری")
            : undefined,
          escalateAssignedTo: text(config.escalateAssignedTo, 120) || undefined,
        },
      });
      continue;
    }

    if (type === "send_message") {
      const config = (action.messageConfig ?? {}) as Record<string, unknown>;
      const templateId = text(config.templateId, 60);
      const stored = ctx.templateIds.includes(templateId);

      /*
       * What the message should say, when no stored template says it.
       *
       * The model is told to answer `newTemplate` instead of inventing a
       * `templateId`, because an id it makes up is one that does not exist and
       * the action used to be dropped whole — taking the wording with it, which
       * is the half of the sentence worth keeping. It is kept here as a
       * *proposal* rather than being written into the rule: see
       * `DraftTemplateProposal`.
       */
      const draft = (config.newTemplate ?? {}) as Record<string, unknown>;
      const body = text(draft.body, 1000);

      if (!stored && !body) {
        warnings.push(
          "اقدام ارسال پیام حذف شد: نه قالبی انتخاب شد و نه متنی برای پیام نوشته شد.",
        );
        continue;
      }

      /*
       * `isChannel`, never a list written out here.
       *
       * This was a local `["SMS", "BALE", "EMAIL"]` — the fourth hand-typed copy
       * of the channel list, and the one that decided what the assistant was
       * *allowed* to propose. With WhatsApp absent from it, a drafted rule naming
       * that channel had it silently dropped and the message went out as an SMS:
       * wording written for a free line, charged by the character. `ALL_CHANNELS`
       * is the list and `isChannel` the predicate over it, so the catalogue
       * decides here exactly as it does everywhere else.
       */
      const channel = isChannel(config.channel) ? config.channel : undefined;

      /*
       * A token nothing fills in reaches the customer verbatim — `{مشتری}` in
       * an SMS, which is worse than the same mistake on a task card because it
       * leaves the building. Checked against the *message* variables plus the
       * rule's own payload keys, which is exactly the union `send_message`
       * merges before rendering.
       */
      if (!stored) {
        for (const token of unknownTokens(body, messageKeys)) {
          warnings.push(
            `متغیر «{${token}}» در متن پیام شناخته نشد و عیناً برای مشتری فرستاده می‌شود؛ آن را اصلاح کنید.`,
          );
        }
      }

      actions.push({
        id,
        type: "send_message",
        messageConfig: {
          // Empty when the wording is still a proposal: the save handler
          // refuses a message action with neither a template nor a body, so the
          // person cannot accidentally ship a rule that says nothing.
          ...(stored ? { templateId } : {}),
          ...(channel ? { channel } : {}),
          delayDays: wholeNumber(config.delayDays, 0),
          ...(/^\d{1,2}:\d{2}$/.test(String(config.sendAtTime ?? ""))
            ? { sendAtTime: String(config.sendAtTime) }
            : {}),
        },
      });

      if (!stored) {
        const proposal = {
          actionIndex: actions.length - 1,
          name: text(draft.name, 120) || text(answer.name, 120) || ctx.fallbackName.slice(0, 120),
          subject: channel === "EMAIL" ? text(draft.subject, 200) : "",
          body,
        };
        if (templateDraft) {
          // One form, one proposal. A second is named rather than silently
          // losing its wording.
          warnings.push(
            `متن پیشنهادی «${proposal.name}» ثبت نشد: در هر قانون فقط یک قالب تازه می‌توان ساخت.`,
          );
        } else {
          templateDraft = proposal;
          warnings.push(
            "برای این پیام قالبی موجود نبود؛ متن پیشنهادی در فرم «ساخت قالب جدید» آماده است — "
            + "آن را بازبینی و ذخیره کنید تا قانون بتواند ذخیره شود.",
          );
        }
      }
      continue;
    }

    const config = (action.notificationConfig ?? {}) as Record<string, unknown>;
    const titleTemplate = text(config.titleTemplate, 200);
    if (!titleTemplate) {
      warnings.push("اقدام اعلان حذف شد: عنوان اعلان خالی بود.");
      continue;
    }
    const descTemplate = text(config.descTemplate, 1000);
    for (const token of unknownTokens(`${titleTemplate} ${descTemplate}`, templateKeys)) {
      warnings.push(
        `متغیر «{${token}}» در متن اعلان شناخته نشد و عیناً چاپ می‌شود؛ آن را اصلاح کنید.`,
      );
    }

    /*
     * The module is a **key into `settings.moduleResponsibles`**, not a label:
     * one this application does not have finds no responsible and the notice
     * falls back to the administrators — it arrives, on the wrong desk, with
     * nothing saying why. Blanked rather than guessed, so the form's own select
     * shows it needs answering.
     */
    const module = text(config.module, 60);
    const keptModule = isResponsibleModule(module) ? module : "";
    if (module && !keptModule) {
      warnings.push(
        `ماژول «${module}» شناخته نشد و خالی گذاشته شد؛ پیش از ذخیره، گیرندهٔ اعلان را انتخاب کنید.`,
      );
    }

    // A specific account cannot be named by a model, so USER is not accepted.
    const recipient = isNotificationRecipient(config.recipient) && config.recipient !== "USER"
      ? config.recipient : undefined;
    const delivery = config.delivery === "MESSENGER" || config.delivery === "BOTH" ? config.delivery : undefined;
    const staffChannel = isStaffChannel(config.staffChannel) ? config.staffChannel : undefined;
    const useMessenger = delivery && staffChannel && supportsDeadlineMessenger({ triggerType, schedule }, recipient);
    if (delivery && !useMessenger) {
      warnings.push("ارسال یادآوری از طریق پیام‌رسان به سررسید وظیفه یا ارجاع، گیرندهٔ مشخص و کانال معتبر نیاز دارد. روش دریافت یادآوری را در فرم بررسی کنید.");
    }
    actions.push({
      id,
      type: "send_notification",
      notificationConfig: {
        titleTemplate, descTemplate, module: keptModule,
        ...(recipient ? { recipient } : {}),
        ...(useMessenger ? { delivery, staffChannel } : {}),
      },
    });
  }

  if (actions.length === 0) {
    return {
      rule: null,
      warnings,
      refusal: "هیچ اقدام قابل اجرایی از توضیح شما ساخته نشد. بنویسید پس از وقوع رویداد دقیقاً چه اتفاقی بیفتد.",
      summary,
      templateDraft: null,
    };
  }

  return {
    rule: {
      // Placeholders. The screen stamps real ones, so this stays clock-free.
      id: "new-draft",
      name: text(answer.name, 120) || ctx.fallbackName.slice(0, 120),
      // A rule somebody just asked for is a rule they want; the checkbox is
      // beside it and unticking is one press. Left off, the commonest way this
      // feature fails is a perfect rule that never runs.
      active: true,
      triggerType: triggerType as WorkflowRule["triggerType"],
      ...(schedule ? { schedule } : {}),
      conditions,
      actions,
    },
    warnings,
    refusal: null,
    summary,
    templateDraft,
  };
}
