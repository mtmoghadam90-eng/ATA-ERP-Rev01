import { SALE_SELECT, buildCostLookup, grossProfitOf, isSale } from '../customerValueService';
import { getTodayShamsi } from "../../../dateUtils";
import { getDb } from "../../db";
import { AuthUser, canSeeCosts, hasPermission } from "../../auth";
import { parseListQuery } from "../../listing";
import {
  redactCustomerValues, redactProduct, redactProformas, redactPurchaseOrders,
} from "../../costs";
import { projectHistory } from "./projectHistory";
import { listProjects, getProject, visibilityClause as projectVisibility } from "../projectService";
import { listCustomers, getCustomer } from "../customerService";
import { listProformas, getProforma } from "../proformaService";
import { listProducts, lowStockProducts } from "../productService";
import { listPurchaseOrders, getPurchaseOrder } from "../purchaseOrderService";
import { listTransactions } from "../transactionService";
import { listTasks } from "../taskService";
import {
  FOLLOW_UP_SORTABLE, followUpSummary, listFollowUpQueue, projectFollowUpReport,
} from "../followUpService";
import { LANE_FILTERS } from "../../../utils/workBoard";
import {
  ALL_DEMAND_GROUPINGS, ALL_DEMAND_OUTCOMES, ALL_DEMAND_SOURCES,
  demandGroupingOf, demandOutcomeOf, demandSourceOf,
} from "../../../utils/demandAnalysis";
import { listCategoryGroups, REFERRAL_SORTABLE, listReferrals } from "../activityService";
import { dashboardSummary } from "../dashboardService";
import { productDemand } from "../demandService";
import { summarizeProjectFinance } from "../projectFinance";
import { businessHealthCheck, customerOpportunities, processBottlenecks } from "../advisorService";
import { projectLossReport } from "../projectLossReport";
import { MANAGEMENT_METRICS, managementMetrics } from "./managementMetrics";
import { metricDimensionGuide, metricGroups } from "./reportDimensions";
import { DURATION_MEASURES, processDurations, type DurationMeasure, type DurationQuery } from "./processDurations";
import { readRelatedRecords, relatedRecordsDefinition } from "./relatedRecords";
import { purchaseCostReport, PURCHASE_COST_BASES, PURCHASE_COST_COMPONENTS, PURCHASE_COST_DATES } from "./purchaseReports";
import { saveDurationReport } from "./durationReports";
import { dateToJalali, jalaliToDate, normalizeJalali } from "../../dates";
import type { ChatToolDefinition } from "./provider";

/**
 * What the assistant is allowed to look at.
 *
 * Every tool goes through the same service the REST API goes through, so
 * record-level visibility and cost redaction hold exactly as they do on the
 * screens: a user who cannot see a colleague's projects cannot ask the
 * assistant about them either, and one without the `costs` flag gets a
 * assistant that does not know what anything cost.
 *
 * The set is deliberately small and answer-shaped rather than a thin wrapper
 * per table. A model given `run_sql` writes plausible wrong queries; a model
 * given `project_timeline` answers «کجا هولد شده و چند روز» correctly the first
 * time. Where a question needs arithmetic across rows — profit on a project,
 * how long activities take — the arithmetic is here, not in the model.
 */

export interface ToolContext {
  user: AuthUser;
  todayJalali: string;
}

export interface AssistantTool {
  definition: ChatToolDefinition;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

/* ------------------------------- helpers -------------------------------- */

const str = (value: unknown): string => String(value ?? "").trim();
const num = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/** A bounded page. The model does not get to ask for the whole table. */
const listQuery = (args: Record<string, unknown>, sortable: readonly string[]) =>
  parseListQuery(
    {
      search: str(args.search),
      page: num(args.page, 1),
      pageSize: Math.min(50, num(args.pageSize, 20)),
      sort: str(args.sort),
      order: str(args.order),
      ...(args.filters && typeof args.filters === "object" ? args.filters : {}),
    },
    sortable,
    Object.keys((args.filters as Record<string, unknown>) ?? {}),
  );

/** Days between two Jalali dates, or null when either is missing. */
function daysBetween(fromJalali: string | null, toJalali: string | null): number | null {
  if (!fromJalali || !toJalali) return null;
  const a = jalaliToDate(fromJalali);
  const b = jalaliToDate(toJalali);
  if (!a || !b) return null;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

const PAGE_ARGS = {
  search: { type: "string", description: "متن جستجو (اختیاری)" },
  page: { type: "number", description: "شماره صفحه، از ۱" },
  pageSize: { type: "number", description: "تعداد در هر صفحه، حداکثر ۵۰" },
} as const;

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const durationTool = {
  definition: {
    name: "process_durations",
    description:
      "گزارش فاصلهٔ دو رویداد ثبت‌شده در یک پروژه یا سند. برای «میانگین زمان دریافت درخواست تا ارسال پیش‌فاکتور چقدر بوده»"
      + " measure را request_to_proforma_sent بگذار. این گزارش از تاریخ فرصت تا اولین ارسال مالی هر پروژه محاسبه می‌شود."
      + " شاخص‌های قابل‌محاسبه عبارت‌اند از "
      + Object.entries(DURATION_MEASURES).map(([key, label]) => `${key} (${label})`).join("، "),
    parameters: object({
      measure: { type: "string", enum: Object.keys(DURATION_MEASURES) },
      fromDate: { type: "string", description: "شروع بازهٔ تاریخ رویداد مبدأ، شمسی YYYY/MM/DD (اختیاری)" },
      toDate: { type: "string", description: "پایان بازهٔ تاریخ رویداد مبدأ، شمسی YYYY/MM/DD (اختیاری؛ تا امروز)" },
      projectCode: { type: "string", description: "کد ERP یک پروژه در صورت درخواست کاربر (اختیاری)" },
      customerId: { type: "string", description: "شناسهٔ مشتری از search_customers در صورت درخواست کاربر (اختیاری)" },
      excludeOutliers: { type: "boolean", description: "فقط وقتی کاربر خواست موارد پرت یا خارج از روال را کنار بگذارد و سقف مشخص نکرده است." },
      maxDays: { type: "integer", minimum: 0, description: "سقف مدت روز فقط اگر کاربر عدد مشخصی گفته است؛ مدت بیشتر از سقف کنار گذاشته می‌شود." },
      showRows: { type: "boolean", description: "اگر کاربر فهرست، جدول یا ریز رکوردها را خواسته است." },
    }, ["measure"]),
  },
  run: async (args, ctx) => {
    const measure = str(args.measure) as DurationMeasure;
    if (!Object.hasOwn(DURATION_MEASURES, measure)) {
      return { error: "شاخص زمانی انتخاب‌شده پشتیبانی نمی‌شود.", supportedMeasures: DURATION_MEASURES };
    }
    const adjustment = durationAdjustment(args);
    if ('error' in adjustment) return adjustment;
    const query = {
      measure, fromDate: str(args.fromDate), toDate: str(args.toDate),
      projectCode: str(args.projectCode), customerId: str(args.customerId), ...adjustment,
    };
    const data = await processDurations(query, ctx.user, ctx.todayJalali);
    if ('error' in data) return data;
    return { report: saveDurationReport(data, query, ctx.user, ctx.todayJalali, args.showRows === true) };
  },
} satisfies AssistantTool;

export const projectLossReasonsTool = {
  definition: {
    name: "project_loss_reasons",
    description:
      "رتبه‌بندی دلیل‌های ثبت‌شدهٔ باخت پروژه‌ها بر اساس تعداد پروژه، مثل «پرتکرارترین علت باخت پروژه‌ها چه بوده؟». "
      + "همهٔ پروژه‌های باختهٔ قابل‌دسترسی شمرده می‌شوند. هر پروژه یک بار حساب می‌شود. "
      + "پروژه‌های بدون دلیل جداگانه شمرده می‌شوند. فقط در صورت درخواست کاربر فیلتر بگذار. "
      + "در گزارش دارای بازه، پروژه‌های بدون تاریخ ثبت باخت وارد شمارش نمی‌شوند.",
    parameters: object({
      fromDate: { type: "string", description: "شروع بازهٔ تاریخ ثبت باخت، شمسی YYYY/MM/DD (اختیاری)" },
      toDate: { type: "string", description: "پایان بازهٔ تاریخ ثبت باخت، شمسی YYYY/MM/DD (اختیاری)" },
      customerId: { type: "string", description: "شناسهٔ مشتری از search_customers (اختیاری)" },
    }),
  },
  run: async (args, ctx) => {
    const customerId = str(args.customerId);
    if (customerId && !hasPermission(ctx.user, "customers")) return { error: "دسترسی به اطلاعات مشتریان برای این حساب فعال نیست." };
    const customer = customerId ? await getCustomer(customerId, ctx.user) : null;
    if (customerId && !customer) return { error: "مشتری یافت نشد یا در دسترس این حساب نیست." };
    const report = await projectLossReport({
      fromDate: str(args.fromDate), toDate: str(args.toDate), customerId,
    }, ctx.user);
    if ("error" in report) return report;
    return { ...report, customer: customer?.companyName ?? undefined,
      distinctReasons: report.reasons.length, reasons: report.reasons.slice(0, 10) };
  },
} satisfies AssistantTool;

export const purchaseCostTool = {
  definition: {
    name: "purchase_cost_analysis",
    description: "تحلیل اجزای هزینهٔ سفارش خرید خارجی به ریال. برای درصد هزینه نسبت به ارزش کالا، ترکیب بهای تمام‌شده، "
      + "یا مقایسهٔ هزینه بین تأمین‌کنندگان، پروژه‌ها و ارزها استفاده کن. «هزینه ترخیص کالا» یعنی مبلغ ریالی ترخیص ثبت‌شده، component=customs. "
      + "برای مدت ترخیص، process_durations را انتخاب کن. هر نسبت از دادهٔ همان سفارش محاسبه می‌شود.",
    parameters: object({
      component: { type: "string", enum: [...Object.keys(PURCHASE_COST_COMPONENTS), "all"],
        description: Object.entries(PURCHASE_COST_COMPONENTS).map(([key, label]) => `${key}: ${label}`).join("، ")
          + "، all: مقایسهٔ اجزا در یک پاسخ." },
      basis: { type: "string", enum: Object.keys(PURCHASE_COST_BASES),
        description: "مخرج نسبت. goods برای ارزش خود کالا (پیش‌فرض)، landed فقط وقتی مبنا بهای تمام‌شده است." },
      dateBy: { type: "string", enum: Object.keys(PURCHASE_COST_DATES),
        description: "ordered تاریخ ثبت (پیش‌فرض)، cleared تاریخ ترخیص، received تاریخ رسید انبار." },
      fromDate: { type: "string", description: "آغاز بازه شمسی YYYY/MM/DD، اختیاری" },
      toDate: { type: "string", description: "پایان بازه شمسی YYYY/MM/DD، اختیاری" },
      projectCode: { type: "string", description: "کد پروژه، اختیاری" },
      customerId: { type: "string", description: "شناسه مشتری از search_customers، اختیاری" },
      supplierName: { type: "string", description: "نام تأمین‌کننده در صورت درخواست فیلتر، اختیاری" },
      groupBy: { type: "string", enum: ["total", "supplier", "currency", "project"], description: "کل سفارش‌ها یا تفکیک تأمین‌کننده، ارز سفارش یا پروژه." },
      order: { type: "string", enum: ["highest", "lowest"], description: "ترتیب گروه‌ها، پیش‌فرض بیشترین." },
      sortBy: { type: "string", enum: ["share", "amount"], description: "مرتب‌سازی گروه‌ها بر اساس درصد وزنی یا مبلغ، پیش‌فرض درصد." },
      limit: { type: "integer", minimum: 1, maximum: 20 },
    }, ["component"]),
  },
  run: (args, ctx) => purchaseCostReport(args as Parameters<typeof purchaseCostReport>[0], ctx.user, ctx.todayJalali),
} satisfies AssistantTool;

export const managementMetricsTool = {
  definition: {
    name: "management_metrics",
    description: "گزارش مدیریتی محاسبه‌شده در ERP. فیلتر و تفکیک کاربر را حفظ کن و شاخص‌ها را با هم عوض نکن. "
      + Object.entries(MANAGEMENT_METRICS).map(([key, def]) => `${key}: ${def.label} (${def.basis}). تفکیک: ${def.groups.join(", ")}`).join("؛ ")
      + " معانی فیلدها در groupBy توضیح داده شده‌اند. برای مشتریانی که درخواست داده‌اند، requesting_customers مشتری‌ها را یک بار می‌شمارد. برای تعداد خود درخواست‌ها project_registrations را به کار ببر. صنعت، استان، شهر و نوع مشتری از پروندهٔ مشتری مرتبط خوانده می‌شوند.",
    parameters: object({
      metric: { type: "string", enum: Object.keys(MANAGEMENT_METRICS) },
      groupBy: { type: "string", enum: metricGroups, description: "تفکیک سازگار با شاخص. پیش‌فرض total. " + metricDimensionGuide },
      additionalGroups: { type: "array", maxItems: 3, items: { type: "string", enum: metricGroups }, description: "فقط اگر کاربر چند تفکیک جداگانه خواسته باشد. جدول مستقل برای هر فیلد." },
      fromDate: { type: "string", description: "آغاز بازهٔ اصلی شمسی، YYYY/MM/DD، در صورت درخواست" },
      toDate: { type: "string", description: "پایان بازهٔ اصلی شمسی، YYYY/MM/DD، در صورت درخواست" },
      compareFromDate: { type: "string", description: "آغاز بازهٔ مقایسه، صرفاً در صورت درخواست مقایسه" },
      compareToDate: { type: "string", description: "پایان بازهٔ مقایسه، صرفاً در صورت درخواست مقایسه" },
      customerId: { type: "string", description: "شناسهٔ واقعی مشتری از ابزار جستجوی مشتریان" },
      order: { type: "string", enum: ["highest", "lowest"], description: "ترتیب رتبه‌بندی گروه‌ها" },
      limit: { type: "integer", minimum: 1, maximum: 20, description: "تعداد گروه‌های نمایش‌داده‌شده، پیش‌فرض ۱۰" },
    }, ["metric"]),
  },
  run: (args, ctx) => managementMetrics(args, ctx.user),
} satisfies AssistantTool;

export function durationAdjustment(args: Record<string, unknown>): Pick<DurationQuery, 'maxDays' | 'excludeOutliers'> | { error: string } {
  const { maxDays, excludeOutliers } = args;
  if ((maxDays !== undefined && (typeof maxDays !== 'number' || !Number.isSafeInteger(maxDays) || maxDays < 0))
    || (excludeOutliers !== undefined && typeof excludeOutliers !== 'boolean')) {
    return { error: "برای کنارگذاشتن زمان‌های طولانی، سقف را با عدد صحیح نامنفی برحسب روز مشخص کنید." } as const;
  }
  return { maxDays: maxDays as number | undefined, excludeOutliers: excludeOutliers === true };
}

/* --------------------------------- tools --------------------------------- */

export function assistantTools(): AssistantTool[] {
  return [
    projectHistory,
    managementMetricsTool,
    projectLossReasonsTool,
    purchaseCostTool,
    { definition: relatedRecordsDefinition, run: (args, ctx) => readRelatedRecords(args, ctx.user) },
    {
      definition: {
        name: "dashboard_summary",
        description:
          "خلاصه‌ی کل کسب‌وکار: تعداد مشتری، کالا و پروژه، موجودی رو به اتمام،"
          + " سفارش‌های خرید باز، ارزش قراردادهای برنده و در جریان، نرخ برد و"
          + " وضعیت پروژه‌ها."
          /*
           * Spelled out because it was being mistaken for a demand figure and
           * reported as one. `revenueByCategory` is *money already won*, summed
           * per category — so the largest entry is whichever category holds the
           * biggest settled contracts, which is routinely not the one most
           * often asked for. A single sentence in a description is what stands
           * between that number and an answer to a different question.
           */
          + " دو فیلد دسته‌بندی این ابزار «مبلغ» است، نه «تعداد»:"
          + " revenueByCategory یعنی درآمد قراردادهای برنده به تفکیک دسته و"
          + " conversionByCategory یعنی نرخ برد به تفکیک دسته."
          + " برای «چه کالایی بیشتر درخواست شده» یا هر پرسش پرتکرارترین/پرفروش‌ترین"
          + " کالا، این ابزار پاسخ نیست؛ از product_demand استفاده کن.",
        parameters: object({}),
      },
      run: async (_args, ctx) => ["projects", "customers", "products", "proformas", "purchaseOrders"]
        .every((permission) => hasPermission(ctx.user, permission))
        ? dashboardSummary(ctx.user)
        : { error: "برای دریافت خلاصهٔ کل داشبورد، دسترسی ماژول‌های مرتبط لازم است." },
    },

    {
      definition: {
        name: "search_projects",
        description:
          "جستجوی پروژه‌ها (فرصت‌های فروش) با نام، کد یا نام کارفرما."
          + " برای گزارش پرتکرارترین دلایل باخت از project_loss_reasons و برای پروندهٔ کامل از get_project استفاده کن.",
        parameters: object({
          ...PAGE_ARGS,
          status: { type: "string", description: "فیلتر وضعیت، مثلاً «برنده (موفق)»" },
        }),
      },
      run: async (args, ctx) => {
        const q = listQuery(args, ["createdAt", "code", "name", "status"]);
        if (str(args.status)) q.filters.status = str(args.status);
        const result = await listProjects(q, ctx.user, { withSummary: false });
        return {
          ...result,
          rows: result.rows.map(({
            id, code, name, status, lossReason, customer, owner, creationDateJalali, opportunityDateJalali, estimatedValueRial,
          }) => ({ id, code, name, status, lossReason, customer, owner, creationDateJalali, opportunityDateJalali, estimatedValueRial })),
        };
      },
    },

    {
      definition: {
        name: "get_project",
        description:
          "همه‌ی جزئیات یک پروژه با شناسه: مشتری، وضعیت، تاریخ‌ها، مایلستون‌ها،"
          + " اقلام مورد نیاز و خلاصه‌ی تحویل و فروش. برای یک پروژه روش ارتباط اصلی از communicationMethod، کانال بازاریابی از marketingChannel، و مرحله از stage خوانده می‌شود.",
        parameters: object({ projectId: { type: "string" } }, ["projectId"]),
      },
      run: async (args, ctx) => {
        const project = await getProject(str(args.projectId), ctx.user);
        return project ?? { error: "پروژه یافت نشد یا در دسترس این کاربر نیست." };
      },
    },

    {
      definition: {
        name: "project_finance",
        description:
          "وضعیت مالی یک یا چند پروژه: مبلغ فروش، دریافتی، مانده و درصد تسویه،"
          + " با تفکیک هر پیش‌فاکتور و هر دریافت. برای سوال «چقدر فروختیم /"
          + " چقدر گرفتیم / چقدر طلبکاریم» از این استفاده کن.",
        parameters: object(
          { projectIds: { type: "array", items: { type: "string" }, description: "حداکثر ۲۰ شناسه" } },
          ["projectIds"],
        ),
      },
      run: async (args, ctx) => {
        if (!hasPermission(ctx.user, "projects") || !hasPermission(ctx.user, "proformas")) {
          return { error: "دسترسی پروژه و پیش‌فاکتور برای این گزارش لازم است." };
        }
        const ids = Array.isArray(args.projectIds)
          ? args.projectIds.map(str).filter(Boolean).slice(0, 20) : [];
        const map = await summarizeProjectFinance(ids);
        return [...map.values()];
      },
    },

    {
      definition: {
        name: "project_profit",
        description:
          "سود ناخالص یک پروژه قبل از مالیات بر ارزش افزوده: درآمد ردیف‌های برنده منهای بهای تمام‌شده‌ی همان"
          + " ردیف‌ها، به ریال. فقط برای کاربری که اجازه دیدن ارقام مالی دارد.",
        parameters: object({ projectId: { type: "string" } }, ["projectId"]),
      },
      run: async (args, ctx) => {
        if (!canSeeCosts(ctx.user)) {
          return { error: "این کاربر اجازه دیدن بهای تمام‌شده و سود را ندارد." };
        }
        const db = getDb();
        const projectId = str(args.projectId);
        const visibleProject = await getProject(projectId, ctx.user);
        const project = visibleProject ? { id: visibleProject.id, code: visibleProject.code, name: visibleProject.name } : null;
        if (!project) return { error: "پروژه یافت نشد." };

        // The same pre-VAT revenue, cost coverage and historical exchange-rate
        // rules as customer ranking and referrer commissions.
        const sales = await db.proforma.findMany({ where: { projectId, isCancelled: false }, select: SALE_SELECT });
        const costs = await buildCostLookup(db, sales);
        const figures = grossProfitOf(sales, costs);
        return {
          project, currency: "ریال", excludesVat: true,
          wonLines: sales.filter(isSale).reduce((sum, sale) => sum + sale.items.filter((i) => i.status === "برنده").length, 0),
          revenueRial: figures.revenueRial, costRial: figures.cogsRial,
          grossProfitRial: figures.grossProfitRial,
          grossMarginPercent: figures.costedRevenueRial > 0
            ? Math.round((figures.grossProfitRial / figures.costedRevenueRial) * 1000) / 10 : null,
          costCoveragePercent: figures.revenueRial > 0 ? figures.coveragePercent : null,
          uncostedLines: figures.uncostedLines,
          missingRateSales: figures.missingRateSales,
        };
      },
    },

    {
      definition: {
        name: "project_timeline",
        description:
          "خط زمانی یک پروژه: هر دسته‌بندی فعالیت با تاریخ شروع و پایان، تعداد"
          + " روز باز بودن، آخرین فعالیت و تعداد روزی که از آن گذشته."
          + " برای سوال «کجا متوقف شده و چند روز» دقیقاً همین را بخوان.",
        parameters: object({ projectId: { type: "string" } }, ["projectId"]),
      },
      run: async (args, ctx) => {
        const projectId = str(args.projectId);
        const groups = await listCategoryGroups(projectId, ctx.user);
        if (!groups) return { error: "پروژه یافت نشد یا در دسترس این کاربر نیست." };

        const db = getDb();
        const rows = groups as unknown as {
          id: string; categoryName: string; status: string;
          startDateJalali: string | null; endDateJalali: string | null;
        }[];

        const stages = [];
        for (const group of rows) {
          const last = await db.projectActivity.findFirst({
            where: { groupId: group.id },
            orderBy: { createdAt: "desc" },
            select: { createdAt: true, text: true, authorName: true },
          });
          const lastJalali = last ? dateToJalali(last.createdAt) : null;
          const count = await db.projectActivity.count({ where: { groupId: group.id } });

          stages.push({
            category: group.categoryName,
            status: group.status,
            startDate: group.startDateJalali,
            endDate: group.endDateJalali,
            daysOpen: daysBetween(group.startDateJalali, group.endDateJalali ?? ctx.todayJalali),
            activityCount: count,
            lastActivityDate: lastJalali,
            daysSinceLastActivity: daysBetween(lastJalali, ctx.todayJalali),
            lastActivityText: last?.text?.slice(0, 200) ?? null,
            lastActivityBy: last?.authorName ?? null,
          });
        }

        const openStages = stages.filter((s) => s.status !== "اتمام کار");
        return {
          today: ctx.todayJalali,
          stages,
          /*
           * The answer to "where is it stuck": the open stage that has gone
           * longest without anybody writing anything on it.
           */
          stalledStage: openStages
            .slice()
            .sort((a, b) => (b.daysSinceLastActivity ?? -1) - (a.daysSinceLastActivity ?? -1))[0]
            ?? null,
        };
      },
    },

    durationTool,

    {
      definition: {
        name: "activity_stats",
        description:
          "آمار زمان انجام کارها در کل شرکت یا یک بازه: میانگین و میانهٔ روزهای"
          + " باز بودن هر دسته‌بندی فعالیت و تعداد نمونه‌ها. برای «میانگین زمان انجام هر فعالیت» از این استفاده کن."
          + " برای زمان بین دو رویداد مثل دریافت درخواست تا ارسال پیش‌فاکتور از process_durations استفاده کن.",
        parameters: object({
          fromDate: { type: "string", description: "تاریخ شمسی YYYY/MM/DD (اختیاری)" },
          toDate: { type: "string", description: "تاریخ شمسی YYYY/MM/DD (اختیاری)" },
          category: { type: "string", description: "فقط یک دسته‌بندی (اختیاری)" },
        }),
      },
      run: async (args, ctx) => {
        if (!hasPermission(ctx.user, "projects")) return { error: "دسترسی پروژه‌ها برای گزارش فعالیت‌ها لازم است." };
        const db = getDb();
        const from = normalizeJalali(str(args.fromDate));
        const to = normalizeJalali(str(args.toDate)) ?? ctx.todayJalali;
        if ((args.fromDate && !from) || (args.toDate && !normalizeJalali(str(args.toDate))) || (from && from > to)) {
          return { error: "بازهٔ زمانی فعالیت‌ها معتبر نیست." };
        }
        const groups = await db.projectCategoryGroup.findMany({
          where: {
            categoryName: str(args.category) || undefined,
            startDateJalali: { gte: from ?? undefined, lte: to },
          },
          select: {
            categoryName: true, status: true,
            startDateJalali: true, endDateJalali: true,
          },
          take: 5001,
        });
        if (groups.length > 5000) return { error: "برای محاسبهٔ کامل زمان فعالیت‌ها، بازه یا دسته‌بندی را محدود کنید." };

        const byCategory = new Map<string, number[]>();

        for (const group of groups) {
          // Only finished stages have a duration; an open one is still running
          // and averaging it in would understate every figure here.
          if (group.status !== "اتمام کار" || !group.endDateJalali) continue;
          const days = daysBetween(group.startDateJalali, group.endDateJalali);
          if (days === null || days < 0) continue;
          const list = byCategory.get(group.categoryName) ?? [];
          list.push(days);
          byCategory.set(group.categoryName, list);
        }

        const summary = [...byCategory.entries()].map(([category, days]) => {
          const sorted = days.slice().sort((a, b) => a - b);
          const sum = sorted.reduce((acc, d) => acc + d, 0);
          return {
            category,
            completedCount: sorted.length,
            averageDays: Math.round((sum / sorted.length) * 10) / 10,
            medianDays: (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2,
            minDays: sorted[0],
            maxDays: sorted[sorted.length - 1],
          };
        }).sort((a, b) => b.completedCount - a.completedCount);

        const allDays = [...byCategory.values()].flat();
        return {
          range: { from, to },
          stagesInRange: groups.length,
          completedStagesMeasured: allDays.length,
          overallAverageDays: allDays.length
            ? Math.round((allDays.reduce((a, d) => a + d, 0) / allDays.length) * 10) / 10
            : null,
          byCategory: summary,
          note: "فقط دسته‌بندی‌های «اتمام کار» با تاریخ شروع و پایان اندازه‌گیری شده‌اند.",
        };
      },
    },

    {
      definition: {
        name: "search_customers",
        description:
          "جستجوی مشتریان با نام، موبایل، کد اقتصادی یا استان. رتبه‌ی ارزش مشتری"
          + " و ارقام ارزیابی هم در هر ردیف هست.",
        parameters: object(PAGE_ARGS),
      },
      run: async (args, ctx) => {
        const result = await listCustomers(
          listQuery(args, ["createdAt", "companyName", "province"]), ctx.user, {},
        );
        return { ...result, rows: redactCustomerValues(result.rows, ctx.user) };
      },
    },

    {
      definition: {
        name: "get_customer",
        description: "پرونده‌ی کامل یک مشتری با شناسه، شامل ارزیابی ارزش مشتری.",
        parameters: object({ customerId: { type: "string" } }, ["customerId"]),
      },
      run: async (args, ctx) => {
        const customer = await getCustomer(str(args.customerId), ctx.user);
        if (!customer) return { error: "مشتری یافت نشد یا در دسترس این کاربر نیست." };
        return redactCustomerValues([customer], ctx.user)[0];
      },
    },

    {
      definition: {
        name: "search_proformas",
        description:
          "جستجوی پیش‌فاکتورها. هر ردیف شماره، مشتری، پروژه، مبلغ و وضعیت"
          + " (پیش‌نویس/ارسال شده) و نتیجه (برنده/باخته/نیمه‌برنده) دارد.",
        parameters: object({
          ...PAGE_ARGS,
          status: { type: "string" },
          projectId: { type: "string" },
        }),
      },
      run: async (args, ctx) => {
        const q = listQuery(args, ["createdAt", "proformaNumber", "finalAmount"]);
        if (str(args.status)) q.filters.status = str(args.status);
        // A project is a filter on this endpoint, not an extra.
        if (str(args.projectId)) q.filters.projectId = str(args.projectId);
        const result = await listProformas(q, ctx.user, {});
        return { ...result, rows: redactProformas(result.rows, ctx.user) };
      },
    },

    {
      definition: {
        name: "get_proforma",
        description: "یک پیش‌فاکتور کامل با همه‌ی ردیف‌ها، قیمت‌ها و شرایط.",
        parameters: object({ proformaId: { type: "string" } }, ["proformaId"]),
      },
      run: async (args, ctx) => {
        const proforma = await getProforma(str(args.proformaId), ctx.user);
        if (!proforma) return { error: "پیش‌فاکتور یافت نشد." };
        return redactProformas([proforma], ctx.user)[0];
      },
    },

    {
      definition: {
        name: "search_products",
        description: "جستجوی کالا و تجهیزات انبار: موجودی، قیمت و مشخصات.",
        parameters: object(PAGE_ARGS),
      },
      run: async (args, ctx) => {
        const result = await listProducts(
          listQuery(args, ["createdAt", "displayName", "stockLevel"]), ctx.user, {},
        );
        return { ...result, rows: result.rows.map((row) => redactProduct(row, ctx.user)) };
      },
    },

    {
      definition: {
        name: "product_demand",
        description:
          "پرتکرارترین کالاهای درخواست‌شده: هر کالا چند بار و در چند سند درخواست"
          + " شده، چه تعدادی، از چند مشتری، و چند ردیفش برنده یا بازنده شده است."
          + " پاسخ همیشه در سطح «کالا»ست مگر groupBy را عوض کنی."
          + " برای این پرسش‌ها همین ابزار درست است: بیشترین/کمترین درخواست،"
          + " پرتکرارترین کالا، پرفروش‌ترین از نظر تعداد، کالایی که بیشتر باخته‌ایم،"
          + " تقاضای یک دسته یا یک بازه زمانی."
          + " خروجی یک فیلد measured دارد که می‌گوید دقیقاً چه چیزی شمرده شده؛"
          + " جدول بر اساس همان مبنا نمایش داده می‌شود. این ابزار مبلغ فروش و سود به تفکیک کالا را محاسبه نمی‌کند.",
        parameters: object({
          source: {
            type: "string",
            enum: [...ALL_DEMAND_SOURCES],
            description:
              "PROFORMA = درخواست قیمت مشتری در پیش‌فاکتور (پیش‌فرض و معنای"
              + " معمول «درخواست»)، PROJECT = اقلام مورد نیاز پروژه‌ها،"
              + " INQUIRY = استعلام‌های ما از تأمین‌کننده.",
          },
          groupBy: {
            type: "string",
            enum: [...ALL_DEMAND_GROUPINGS],
            description: "PRODUCT (پیش‌فرض) | VARIANT (کد فنی) | CATEGORY (دسته‌بندی)",
          },
          outcome: {
            type: "string",
            enum: [...ALL_DEMAND_OUTCOMES],
            description: "فقط برای PROFORMA: ALL (پیش‌فرض) | WON | LOST | OPEN",
          },
          from: { type: "string", description: "از تاریخ شمسی YYYY/MM/DD (اختیاری)" },
          to: { type: "string", description: "تا تاریخ شمسی YYYY/MM/DD (اختیاری)" },
          category: { type: "string", description: "فقط یک دسته‌بندی کالا (اختیاری)" },
          search: { type: "string", description: "محدود کردن به کالاهایی با این نام (اختیاری)" },
          rankBy: { type: "string", enum: ["requests", "lines", "quantity", "parties"], description: "رتبه‌بندی با تعداد سند، ردیف، واحد یا مشتری/تأمین‌کننده. پیش‌فرض تعداد سند." },
          order: { type: "string", enum: ["highest", "lowest"] },
          limit: { type: "integer", minimum: 1, maximum: 50, description: "چند ردیف برگردد، حداکثر ۵۰" },
        }),
      },
      run: async (args, ctx) => {
        const source = demandSourceOf(args.source);
        const outcome = demandOutcomeOf(args.outcome);
        if (source !== "PROFORMA" && outcome !== "ALL") return { error: "نتیجهٔ برد و باخت فقط برای ردیف‌های پیش‌فاکتور ثبت می‌شود." };
        return productDemand({
          source, outcome, grouping: demandGroupingOf(args.groupBy),
          fromJalali: str(args.from) || null,
          toJalali: str(args.to) || null,
          category: str(args.category) || null,
          search: str(args.search) || null,
          rankBy: args.rankBy as "requests" | "lines" | "quantity" | "parties" | undefined,
          order: args.order as "highest" | "lowest" | undefined,
          limit: Math.min(50, Math.max(1, num(args.limit, 10))),
        }, ctx.user);
      },
    },

    {
      definition: {
        name: "low_stock_products",
        description: "کالاهایی که موجودی قابل فروششان به حداقل تعیین‌شده رسیده یا کمتر است.",
        parameters: object({ limit: { type: "number" } }),
      },
      run: async (args, ctx) => {
        const rows = await lowStockProducts(ctx.user, Math.min(100, num(args.limit, 50)));
        return rows.map((row) => redactProduct(row, ctx.user));
      },
    },

    {
      definition: {
        name: "search_purchase_orders",
        description:
          "سفارش‌های خرید خارجی: تأمین‌کننده، پروژه، مبالغ ارزی، وضعیت حمل و ترخیص.",
        parameters: object({ ...PAGE_ARGS, status: { type: "string" } }),
      },
      run: async (args, ctx) => {
        const q = listQuery(args, ["createdAt", "poNumber"]);
        if (str(args.status)) q.filters.status = str(args.status);
        const result = await listPurchaseOrders(q, ctx.user, {});
        return { ...result, rows: redactPurchaseOrders(result.rows, ctx.user) };
      },
    },

    {
      definition: {
        name: "get_purchase_order",
        description: "یک سفارش خرید کامل با ردیف‌ها، هزینه‌ها و مراحل.",
        parameters: object({ purchaseOrderId: { type: "string" } }, ["purchaseOrderId"]),
      },
      run: async (args, ctx) => {
        const order = await getPurchaseOrder(str(args.purchaseOrderId), ctx.user);
        if (!order) return { error: "سفارش خرید یافت نشد." };
        return redactPurchaseOrders([order], ctx.user)[0];
      },
    },

    {
      definition: {
        name: "search_transactions",
        description:
          "دریافت‌ها و پرداخت‌های ریالی: تاریخ، طرف حساب، مبلغ، بابت و پروژه‌ی مرتبط.",
        parameters: object({
          ...PAGE_ARGS,
          type: { type: "string", description: "«دریافت» یا «پرداخت»" },
          projectId: { type: "string" },
        }),
      },
      run: async (args, ctx) => {
        const q = listQuery(args, ["createdAt", "occurredAt", "amountRial"]);
        if (str(args.type)) q.filters.type = str(args.type);
        if (str(args.projectId)) q.filters.projectId = str(args.projectId);
        const result = await listTransactions(q, ctx.user, {});
        return result ?? { error: "این کاربر اجازه دیدن تراکنش‌های مالی را ندارد." };
      },
    },

    {
      definition: {
        name: "search_tasks",
        description:
          "وظایف و پیگیری‌ها: عنوان، مسئول، ارجاع‌دهنده، سررسید، وضعیت و پروژه‌ی مربوطه."
          + " جستجو، متن وظیفه و کد/نام پروژه و مشتری آن را هم می‌گردد.",
        parameters: object({
          ...PAGE_ARGS,
          /*
           * The board's own column, not a status word.
           *
           * Every automation writes «در انتظار» — a fourth value no dropdown
           * ever offered — so an exact status filter answered with nothing on a
           * board full of them. `lane` is the exclusion the screen uses.
           */
          lane: {
            type: "string",
            description: `یکی از: ${LANE_FILTERS.join("، ")}`,
          },
          scope: {
            type: "string",
            description: "toMe (به من ارجاع شده) یا fromMe (من ارجاع دادم)",
          },
          status: { type: "string", description: "وضعیت دقیق، اگر lane کافی نیست" },
          hideCompleted: { type: "boolean", description: "پنهان‌کردن ستون انجام‌شده" },
        }),
      },
      run: async (args, ctx) => {
        const q = listQuery(args, ["createdAt", "dueDate", "title"]);
        if (str(args.status)) q.filters.status = str(args.status);
        const scope = str(args.scope);
        return listTasks(q, ctx.user, {
          lane: str(args.lane) || undefined,
          hideCompleted: args.hideCompleted === true,
          scope: scope === "toMe" || scope === "fromMe" ? scope : undefined,
          // «در انتظار مشتری» is a date comparison and not a status word, so
          // the assistant cannot ask for that column without today either.
          today: getTodayShamsi(),
        });
      },
    },

    /*
     * The sales desk's own queue.
     *
     * Every figure on a row is derived — the next action, its date, whether it
     * is overdue — so this is the service the screen uses and not a read of the
     * proformas table: assembling it from rows would be a second copy of the
     * ranking, which is how two answers to one question come about.
     */
    {
      definition: {
        name: "sales_follow_up_queue",
        description:
          "صف پیگیری فروش: پیش‌فاکتورهای بازی که باید دنبال شوند، با اقدام بعدی،"
          + " تاریخ سررسید، مسئول و سلامت پیگیری (عقب‌افتاده، امروز، بدون اقدام بعدی)."
          + " برای «چه پیگیری‌هایی عقب افتاده» و «کدام پیش‌فاکتورها رها شده‌اند».",
        parameters: object({
          ...PAGE_ARGS,
          health: {
            type: "string",
            description: "OVERDUE | DUE_TODAY | NO_NEXT_ACTION | UPCOMING — محدود به یک وضعیت",
          },
        }),
      },
      run: async (args, ctx) => {
        const q = listQuery(args, [...FOLLOW_UP_SORTABLE]);
        const result = await listFollowUpQueue(q, ctx.user, { health: str(args.health) });
        return result ?? { error: "این کاربر اجازه دیدن پیگیری‌های فروش را ندارد." };
      },
    },

    {
      definition: {
        name: "follow_up_summary",
        description:
          "شمارش سلامت پیگیری‌ها: امروز، عقب‌افتاده، بدون اقدام بعدی، موکول‌شده،"
          + " بدون پاسخ، و آن‌هایی که بیش از دو هفته باز مانده‌اند.",
        parameters: object({}),
      },
      run: async (_args, ctx) => hasPermission(ctx.user, "proformas")
        ? { ...await followUpSummary(ctx.user, ctx.todayJalali), asOf: ctx.todayJalali }
        : { error: "این حساب اجازهٔ دیدن پیگیری‌های فروش را ندارد." },
    },

    {
      definition: {
        name: "project_follow_ups",
        description:
          "تاریخچه‌ی کامل پیگیری‌های یک پروژه، شامل پیش‌فاکتورهای تعیین‌تکلیف‌شده."
          + " برای «روی این پروژه چه پیگیری‌هایی انجام شده و مشتری چه گفته».",
        parameters: object({ projectId: { type: "string" } }, ["projectId"]),
      },
      run: async (args, ctx) => {
        const report = await projectFollowUpReport(str(args.projectId), ctx.user);
        return report ?? { error: "این کاربر اجازه دیدن پیگیری‌های فروش را ندارد." };
      },
    },

    /*
     * Referrals are the other half of the merged board: work handed between
     * colleagues, with its own thread. Scoped by the service, which forces the
     * caller's own id into the query for anything but the company-wide view.
     */
    {
      definition: {
        name: "search_referrals",
        description:
          "ارجاع‌های کاری بین همکاران: درخواست، ارجاع‌دهنده، مسئول، وضعیت و پروژه."
          + " scope=toMe یعنی آنچه به این کاربر ارجاع شده، fromMe یعنی آنچه او ارجاع داده.",
        parameters: object({
          ...PAGE_ARGS,
          scope: { type: "string", description: "toMe | fromMe | mine" },
          open: { type: "boolean", description: "فقط ارجاع‌های باز" },
        }),
      },
      run: async (args, ctx) => {
        const q = listQuery(args, [...REFERRAL_SORTABLE]);
        const scope = str(args.scope);
        return listReferrals(q, ctx.user, {
          scope: scope === "toMe" || scope === "fromMe" || scope === "mine" ? scope : undefined,
          open: args.open === true,
        });
      },
    },

    /*
     * The adviser's three readings.
     *
     * Each is answer-shaped for one kind of «چه توصیه‌ای داری» and does the
     * reading of the evidence itself (`src/utils/businessAdvisor.ts`), so the
     * model orders and words findings rather than inventing them.
     */
    {
      definition: {
        name: "business_health_check",
        description:
          "بررسی سلامت کار به‌عنوان مشاور: کارهای فراموش‌شده و عقب‌افتاده در کل سامانه —"
          + " کارهای متوقف بیش از زمان مجاز، وظایف عقب‌افتاده، ارجاع‌های باز قدیمی، پیش‌فاکتورهای"
          + " باز در آستانه‌ی انقضا یا منقضی، پروژه‌های فروش بدون فعالیت، و مشتریان ارزشمند بدون خرید."
          + " هر مورد رکورد و عدد خودش را دارد. برای «چه چیزی عقب افتاده/فراموش شده» و «امروز روی چه تمرکز کنم».",
        parameters: object({}),
      },
      run: async (_args, ctx) => businessHealthCheck(ctx.user, ctx.todayJalali),
    },
    {
      definition: {
        name: "process_bottlenecks",
        description:
          "گلوگاه‌های فرایند: مراحلی که کار در آن‌ها انباشته شده (تعداد، عقب‌افتاده، میانه‌ی روزهای ماندن)،"
          + " وظایف عقب‌افتاده به تفکیک مسئول، دلایل باخت پروژه‌ها در شش ماه گذشته و سلامت پیگیری فروش."
          + " برای «گلوگاه کار کجاست» و «چطور فرایند را بهتر کنیم».",
        parameters: object({}),
      },
      run: async (_args, ctx) => processBottlenecks(ctx.user, ctx.todayJalali),
    },
    {
      definition: {
        name: "customer_opportunities",
        description:
          "پرونده‌ی فرصت‌های یک مشتری: پیش‌فاکتورهای باز و وضعیت پیگیری و انقضایشان، باخت‌های اخیر و"
          + " دلیل و رقیب، کالاهایی که استعلام کرده ولی هرگز نخریده، پروژه‌های باز و روزهای بدون فعالیت،"
          + " پرونده‌های خدمات پس از فروش باز، رتبه‌ی ارزش و روزهای بدون خرید، به‌همراه پیشنهادهای"
          + " مبتنی بر داده (hints). اول شناسه‌ی مشتری را با search_customers پیدا کن.",
        parameters: object({ customerId: { type: "string" } }, ["customerId"]),
      },
      run: async (args, ctx) => customerOpportunities(str(args.customerId), ctx.user, ctx.todayJalali),
    },

    {
      definition: {
        name: "recent_activities",
        description:
          "آخرین فعالیت‌های ثبت‌شده روی پروژه‌ها، با متن، نویسنده، دسته‌بندی و تاریخ."
          + " برای «آخرین وضعیت فلان پروژه چیست» مفید است.",
        parameters: object({
          ...PAGE_ARGS,
          projectId: { type: "string", description: "محدود به یک پروژه (اختیاری)" },
        }),
      },
      run: async (args, ctx) => {
        const db = getDb();
        const projectId = str(args.projectId);
        const rows = await db.projectActivity.findMany({
          where: { group: { projectId: projectId || undefined, project: projectVisibility(ctx.user) } },
          skip: (Math.max(1, Math.trunc(num(args.page, 1))) - 1) * Math.max(1, Math.min(50, Math.trunc(num(args.pageSize, 20)))),
          orderBy: { createdAt: "desc" },
          take: Math.min(50, num(args.pageSize, 20)),
          select: {
            id: true, text: true, authorName: true, createdAt: true,
            group: {
              select: {
                categoryName: true,
                project: { select: { id: true, code: true, name: true } },
              },
            },
          },
        });
        return rows
          .map((row) => ({
            id: row.id,
            date: dateToJalali(row.createdAt),
            category: row.group?.categoryName ?? null,
            project: row.group?.project ?? null,
            author: row.authorName,
            text: row.text.slice(0, 400),
          }));
      },
    },
  ];
}

/** The tool definitions, as the provider wants them. */
export function toolDefinitions(tools: AssistantTool[]): ChatToolDefinition[] {
  return tools.map((tool) => tool.definition);
}
