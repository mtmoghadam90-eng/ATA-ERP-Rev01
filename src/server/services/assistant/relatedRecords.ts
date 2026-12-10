import { hasPermission, type AuthUser } from "../../auth";
import { getDb } from "../../db";
import { dateToJalali, jalaliToDate, normalizeJalali } from "../../dates";
import { visibilityClause as projectVisibility } from "../projectService";
import { AFTER_SALES_CLOSED } from "../../../utils/moduleStatuses";
import type { ChatToolDefinition } from "./provider";

const datasets = {
  supplier_inquiry: {
    label: "استعلام قیمت تأمین‌کننده",
    unit: "استعلام",
    groups: ["total", "supplier", "project"],
    states: ["all", "won", "confirmed"],
    dates: ["registered", "winning_date", "confirmed_date"],
    permission: "suppliers",
  },
  after_sales: {
    label: "پروندهٔ خدمات پس از فروش",
    unit: "پرونده",
    groups: ["total", "project", "status"],
    states: ["all", "open", "closed"],
    dates: ["requested", "received", "completed", "returned"],
    permission: "packagingDelivery",
  },
} as const;

export const relatedRecordsDefinition: ChatToolDefinition = {
  name: "related_erp_records",
  description: "شمارش، فهرست و رتبه‌بندی بر اساس رابطهٔ واقعی اسناد با پروژه یا تأمین‌کننده. "
    + "supplier_inquiry یعنی استعلام ارسالی به تأمین‌کننده، مستقل از پیش‌فاکتور مشتری. won یعنی استعلامی که برنده ثبت شده و confirmed یعنی پیشنهاد تأیید شده. "
    + "after_sales یعنی پروندهٔ خدمات، شامل باز و بسته. برای اینکه کدام پروژه‌ها خدمات پس از فروش داشتند، after_sales با گروه project را بخوان؛ "
    + "عبارت خدمات را در نام پروژه جستجو نکن. تعداد پرونده، پروژهٔ دارای پرونده و تعداد ردیف کالا مبناهای متفاوت‌اند.",
  parameters: {
    type: "object", additionalProperties: false, required: ["dataset", "groupBy"],
    properties: {
      dataset: { type: "string", enum: Object.keys(datasets) },
      groupBy: { type: "string", enum: ["total", "supplier", "project", "status"],
        description: "total تعداد کل؛ supplier فقط در استعلام؛ project فهرست پروژه‌ها و تعداد اسنادشان؛ status فقط در خدمات." },
      state: { type: "string", enum: ["all", "won", "confirmed", "open", "closed"],
        description: "پیش‌فرض all. won و confirmed برای استعلام. open و closed برای خدمات." },
      dateBy: { type: "string", enum: ["registered", "winning_date", "confirmed_date", "requested", "received", "completed", "returned"],
        description: "مبنای تاریخ بازه. پیش‌فرض تاریخ درخواست خدمات، تاریخ برد برای استعلام برنده، تاریخ تأیید برای پیشنهاد تأییدشده و در سایر استعلام‌ها تاریخ ثبت." },
      fromDate: { type: "string", description: "شروع بازهٔ شمسی YYYY/MM/DD، اختیاری" },
      toDate: { type: "string", description: "پایان بازهٔ شمسی YYYY/MM/DD، اختیاری" },
      projectCode: { type: "string", description: "کد پروژه، در صورت درخواست فیلتر" },
      customerId: { type: "string", description: "شناسه از search_customers، در صورت درخواست فیلتر مشتری پروژه" },
      order: { type: "string", enum: ["highest", "lowest"], description: "ترتیب بر اساس تعداد، پیش‌فرض بیشترین" },
      page: { type: "integer", minimum: 1, maximum: 1000 },
      limit: { type: "integer", minimum: 1, maximum: 30 },
    },
  },
};

const dates = {
  registered: ["creationDate", "تاریخ ثبت استعلام"],
  winning_date: ["winnerDate", "تاریخ ثبت برد استعلام"],
  confirmed_date: ["offerConfirmedDate", "تاریخ تأیید پیشنهاد"],
  requested: ["requestDate", "تاریخ دریافت درخواست خدمات"],
  received: ["startDate", "تاریخ دریافت کالا"],
  completed: ["endDate", "تاریخ پایان خدمات"],
  returned: ["returnDate", "تاریخ برگشت کالا"],
} as const;

const stateLabels: Record<string, string> = {
  all: "همهٔ وضعیت‌ها", won: "فقط استعلام‌های برنده", confirmed: "فقط پیشنهادهای تأییدشده",
  open: "فقط پرونده‌های باز", closed: "فقط پرونده‌های بسته",
};
type Bucket = { id: string | null; count: number };

export async function readRelatedRecords(args: Record<string, unknown>, user: AuthUser, db?: ReturnType<typeof getDb>) {
  const { dataset, groupBy, state = "all", projectCode, customerId } = args;
  if (typeof dataset !== "string" || !Object.hasOwn(datasets, dataset)) return { error: "نوع سند گزارش معتبر نیست." };
  const source = datasets[dataset as keyof typeof datasets];
  if (!hasPermission(user, source.permission)) return { error: `برای گزارش «${source.label}» به دسترسی همان ماژول نیاز است.` };
  const dateBy = args.dateBy ?? (dataset === "after_sales" ? "requested" : state === "won" ? "winning_date" : state === "confirmed" ? "confirmed_date" : "registered");
  if (!source.groups.some(value => value === groupBy) || !source.states.some(value => value === state)
    || !source.dates.some(value => value === dateBy)) {
    return { error: "تفکیک، وضعیت یا مبنای تاریخ با نوع سند این گزارش سازگار نیست." };
  }
  const from = typeof args.fromDate === "string" ? jalaliToDate(args.fromDate) : null;
  const to = typeof args.toDate === "string" ? jalaliToDate(args.toDate) : null;
  if ((typeof args.fromDate === "string" && dateToJalali(from) !== normalizeJalali(args.fromDate)) ||
      (typeof args.toDate === "string" && dateToJalali(to) !== normalizeJalali(args.toDate)) || (from && to && from > to)) {
    return { error: "بازه را با تاریخ شمسی معتبر مشخص کنید." };
  }

  const [dateField, dateLabel] = dates[dateBy as keyof typeof dates];
  const dateFilter = from || to ? { [dateField]: { gte: from ?? undefined, lte: to ?? undefined } } : {};
  const project = {
    ...projectVisibility(user),
    code: typeof projectCode === "string" ? projectCode : undefined,
    customerId: typeof customerId === "string" ? customerId : undefined,
  };
  const page = Number(args.page ?? 1);
  const limit = Number(args.limit ?? 15);
  const sort = args.order === "lowest" ? "asc" as const : "desc" as const;
  const paging = { skip: (page - 1) * limit, take: limit + 1 };
  const database = db ?? getDb();
  let buckets: Bucket[] = [];
  let total: number;
  let groupTotal: number | undefined;
  const missingProject = groupBy === "project" ? { projectId: { not: null } } : {};

  if (dataset === "supplier_inquiry") {
    const projectScope = projectCode || customerId ? { project } : projectVisibility(user)
      ? { OR: [{ projectId: null }, { project }] } : {};
    const where = { ...projectScope, ...missingProject, ...dateFilter,
      ...(state === "won" ? { isWinner: true } : state === "confirmed" ? { offerConfirmed: true } : {}),
    };
    total = await database.supplierInquiry.count({ where });
    if (groupBy === "supplier") {
      groupTotal = await database.supplier.count({ where: { inquiries: { some: where } } });
      const rows = await database.supplierInquiry.groupBy({
        where, by: ["supplierId"], _count: { id: true }, ...paging,
        orderBy: [{ _count: { id: sort } }, { supplierId: "asc" }],
      });
      buckets = rows.map(row => ({ id: row.supplierId, count: row._count.id }));
    } else if (groupBy === "project") {
      groupTotal = await database.project.count({ where: { ...project, inquiries: { some: where } } });
      const rows = await database.supplierInquiry.groupBy({
        where, by: ["projectId"], _count: { id: true }, ...paging,
        orderBy: [{ _count: { id: sort } }, { projectId: "asc" }],
      });
      buckets = rows.map(row => ({ id: row.projectId, count: row._count.id }));
    }
  } else {
    const where = { project, ...dateFilter,
      ...(state === "open" ? { status: { notIn: [...AFTER_SALES_CLOSED] } }
        : state === "closed" ? { status: { in: [...AFTER_SALES_CLOSED] } } : {}),
    };
    total = await database.afterSalesService.count({ where });
    if (groupBy === "project") {
      groupTotal = await database.project.count({ where: { ...project, services: { some: where } } });
      const rows = await database.afterSalesService.groupBy({
        where, by: ["projectId"], _count: { id: true }, ...paging,
        orderBy: [{ _count: { id: sort } }, { projectId: "asc" }],
      });
      buckets = rows.map(row => ({ id: row.projectId, count: row._count.id }));
    } else if (groupBy === "status") {
      const rows = await database.afterSalesService.groupBy({
        where, by: ["status"], _count: { id: true }, ...paging,
        orderBy: [{ _count: { id: sort } }, { status: "asc" }],
      });
      buckets = rows.map(row => ({ id: row.status, count: row._count.id }));
    }
  }

  const visible = buckets.slice(0, limit);
  const ids = visible.flatMap(({ id }) => id ? [id] : []);
  const labels = new Map<string, { name: string; code?: string }>();
  if (ids.length && groupBy === "supplier") {
    for (const row of await database.supplier.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) {
      labels.set(row.id, { name: row.name });
    }
  } else if (ids.length && groupBy === "project") {
    for (const row of await database.project.findMany({
      where: { ...project, id: { in: ids } }, select: { id: true, code: true, name: true },
    })) labels.set(row.id, row);
  }
  const rows = visible.flatMap(({ id, count }) => {
    if (groupBy === "status") return [{ label: id || "ثبت‌نشده", code: undefined, count }];
    const label = id ? labels.get(id) : undefined;
    return label ? [{ label: label.name, code: label.code, count }] : [];
  });
  return {
    label: source.label, unit: source.unit, condition: stateLabels[String(state)],
    dateLabel, from: dateToJalali(from), to: dateToJalali(to),
    groupBy, total, groupTotal, page, rows, hasMore: buckets.length > limit, order: sort,
  };
}
