import type { Prisma } from "@prisma/client";
import { hasPermission, type AuthUser } from "../auth";
import { getDb } from "../db";
import { dateToJalali, jalaliToDate, normalizeJalali } from "../dates";
import { deriveProjectLossReason, notTechnical } from "../proformaStatus";
import { normalizePersianName } from "../../utils/customerLabel";
import { visibilityClause } from "./projectService";

interface LossReportQuery {
  fromDate?: string;
  toDate?: string;
  customerId?: string;
}

export async function projectLossReport(query: LossReportQuery, user: AuthUser, db?: Prisma.TransactionClient) {
  if (!hasPermission(user, "projects")) return { error: "این کاربر اجازهٔ دیدن گزارش پروژه‌ها را ندارد." } as const;
  const normalizeDate = (input: string) => {
    const date = normalizeJalali(input);
    return date && dateToJalali(jalaliToDate(date)) === date ? date : null;
  };
  const from = query.fromDate ? normalizeDate(query.fromDate) : null;
  const to = query.toDate ? normalizeDate(query.toDate) : null;
  if ((query.fromDate && !from) || (query.toDate && !to) || (from && to && from > to)) {
    return { error: "بازهٔ تاریخ ثبت باخت معتبر نیست." } as const;
  }

  const where = {
    ...visibilityClause(user),
    status: "باخته",
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(from || to ? { statusChangedAtJalali: { gte: from ?? undefined, lte: to ?? undefined } } : {}),
  };
  const canReadQuotes = hasPermission(user, "proformas");
  const read = async (tx: Prisma.TransactionClient) => ({
    from, to, ...await countProjectLosses(tx, where, canReadQuotes),
  });
  // Keep the grouped counts and their legacy quotation fallback on the same
  // data, even if somebody records or edits a loss during the report.
  return db ? read(db) : getDb().$transaction(read, { isolationLevel: "Serializable", timeout: 15_000 });
}

async function countProjectLosses(tx: Prisma.TransactionClient, where: Prisma.ProjectWhereInput, canReadQuotes: boolean) {
  const groups = await tx.project.groupBy({ by: ["lossReason"], where, _count: { _all: true } });
  const totalProjects = groups.reduce((total, row) => total + row._count._all, 0);
  const counts = new Map<string, { reason: string; count: number }>();
  const addReason = (reason: string, count: number) => {
    const key = normalizePersianName(reason);
    const existing = counts.get(key);
    if (existing) existing.count += count;
    else counts.set(key, { reason: reason.trim().replace(/\s+/g, " "), count });
  };
  const blankValues: string[] = [];
  let missingReasons = 0;
  for (const { lossReason, _count } of groups) {
    if (lossReason && normalizePersianName(lossReason)) addReason(lossReason, _count._all);
    else {
      if (lossReason !== null) blankValues.push(lossReason);
      missingReasons += _count._all;
    }
  }

  // Some older projects have a reason on the deciding quotation only.
  // Read those quotations in batches and count each project once.
  let recoveredFromQuotes = 0;
  if (missingReasons > 0 && canReadQuotes) {
    const batchSize = 200;
    let afterId: string | undefined;
    for (;;) {
      const projects = await tx.project.findMany({
        where: {
          ...where,
          id: { gt: afterId },
          OR: [{ lossReason: null }, { lossReason: { in: blankValues } }],
          proformas: { some: notTechnical() },
        },
        orderBy: { id: "asc" },
        take: batchSize,
        select: {
          id: true,
          proformas: {
            where: notTechnical(),
            select: {
              id: true, proformaType: true, status: true, isCancelled: true, createdAt: true, lossReason: true,
              items: { select: { status: true, lossReason: true }, orderBy: { lineNo: "asc" } },
            },
          },
        },
      });
      for (const project of projects) {
        const reason = deriveProjectLossReason(project.proformas);
        if (reason && normalizePersianName(reason)) {
          addReason(reason, 1);
          recoveredFromQuotes++;
        }
      }
      if (projects.length < batchSize) break;
      afterId = projects[projects.length - 1].id;
    }
  }

  const reasons = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, "fa"))
    .map((row) => ({ ...row, share: Math.round(row.count / totalProjects * 100) }));
  return {
    totalProjects, missingReasons: missingReasons - recoveredFromQuotes,
    recoveredFromQuotes, reasons,
  };
}
