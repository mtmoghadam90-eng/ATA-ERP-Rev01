import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getTodayShamsi, addDaysToShamsi } from "../src/dateUtils";
import { getDb, disconnectDb } from "../src/server/db";
import { jalaliToDate } from "../src/server/dates";
import { invalidateSettingsCache } from "../src/server/settings";
import { createDelivery, updateDelivery } from "../src/server/services/deliveryService";
import { setItemOutcomes } from "../src/server/services/proformaService";
import { updateTask } from "../src/server/services/taskService";
import { addTaskWorkLog } from "../src/server/services/taskWorkLogService";
import { processWorkflowRules } from "../src/server/services/workflowService";
import { sanitizeDraftedRule } from "../src/utils/workflowDraft";
import { ACTIVITY_CATEGORY } from "../src/utils/activityCategories";

if (process.env.AI_SQL_CI !== "1" || !/^sqlserver:\/\/127\.0\.0\.1:1433;database=ata_erp_ai_ci;/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("This test may only run on the isolated CI database.");
}

const db = getDb();
try {
  const code = `CI-FINANCE-${randomUUID().slice(0, 8)}`;
  const worker = await db.user.create({
    data: { username: code, passwordHash: "ci-only", fullName: `مسئول مالی ${code}` },
  });
  const actor = { id: worker.id, fullName: worker.fullName, permissions: { tasks: true, packagingDelivery: true } };
  const buyer = await db.customer.create({ data: { companyName: code, customerType: "حقوقی" } });
  const today = getTodayShamsi();
  const day = jalaliToDate(today)!;
  const job = await db.project.create({
    data: { code, name: "آزمایش گردش مالی", customerId: buyer.id, creationDate: day, status: "جدید" },
  });
  const draft = (kind: "award" | "settlement") => {
    const award = kind === "award";
    const result = sanitizeDraftedRule({
      name: kind, triggerType: award ? "proforma_outcome_change" : "project_delivery_completed",
      conditions: award ? [{ field: "newOutcome", operator: "equals", value: "تأیید شده (برنده)" }] : [],
      actions: [{ type: "create_task", taskConfig: {
        taskKind: "FINANCIAL_FOLLOW_UP",
        titleTemplate: award ? "پیش‌پرداخت {proformaNumber}" : "تسویه {projectCode}",
      } }],
    }, { templateIds: [], fallbackName: kind });
    assert.ok(result.rule);
    return { ...result.rule, id: `${code}-${kind}` };
  };
  const settings = { moduleResponsibles: { transactions: worker.fullName }, workflows: [draft("award"), draft("settlement")] };
  await db.appSetting.upsert({
    where: { id: "singleton" }, create: { id: "singleton", data: JSON.stringify(settings) },
    update: { data: JSON.stringify(settings) },
  });
  invalidateSettingsCache();

  const quote = await db.proforma.create({
    data: {
      proformaNumber: `${code}-C1`, customerId: buyer.id, projectId: job.id, issueDate: day,
      status: "ارسال شده", items: { create: { lineNo: 1, productName: "Flow meter", quantity: 3, unit: "عدد" } },
    },
    include: { items: true },
  });
  const tasks = () => db.task.findMany({ where: { taskKind: "FINANCIAL_FOLLOW_UP", assignedToUserId: worker.id } });
  assert.equal(await setItemOutcomes(quote.id, [{ itemId: quote.items[0].id, status: "برنده" }], actor, today), "ok");
  const [advance] = await tasks();
  assert.equal(advance?.relatedToId, quote.id);
  const event = { projectId: job.id, customerId: buyer.id, proformaId: quote.id, newOutcome: "تأیید شده (برنده)" };
  await processWorkflowRules("proforma_outcome_change", event, actor);
  assert.equal((await tasks()).length, 1);

  const items = (quantity: number) => [{ itemOrDocName: "Flow meter", quantity, unit: "عدد" }];
  const pack = (number: number, quantity: number) => ({
    packingListNumber: `${code}-P${number}`, projectId: job.id, proformaId: quote.id,
    deliveryDate: today, items: items(quantity),
  });
  await createDelivery({ ...pack(1, 1), actualDeliveryDate: today }, actor, today);
  const draftPack = await createDelivery(pack(2, 2), actor, today);
  assert.ok(draftPack);
  assert.equal((await tasks()).length, 1, "packing and delivering only part of the order creates no settlement task");

  await updateDelivery(draftPack.id, { items: [{ ...items(2)[0], actualDeliveryDate: today }] }, actor, today);
  await updateDelivery(draftPack.id, { trackingCode: "CI-EDIT" }, actor, today);
  const after = await tasks();
  assert.equal(after.length, 2);
  const settlement = after.find((task) => task.relatedToId === job.id);
  assert.ok(settlement);
  assert.equal(settlement.title, `تسویه ${code}`);

  const next = addDaysToShamsi(today, 3);
  const progress = await addTaskWorkLog(settlement.id, {
    text: "تماس انجام شد", nextAction: { text: "پیگیری وعده پرداخت", date: next },
  }, actor);
  assert.equal(progress?.nextActionDateJalali, next);
  const pending = await db.task.findUniqueOrThrow({ where: { id: settlement.id } });
  assert.equal(pending.dueDateJalali, next);
  assert.notEqual(pending.status, "انجام شده");

  await updateTask(settlement.id, { status: "انجام شده", completionNote: "تسویه تأیید شد" }, actor, today);
  await Promise.all([1, 2].map(() => processWorkflowRules("project_delivery_completed", {
    deliveryId: draftPack.id, projectId: job.id, actualDeliveryDate: today,
  }, actor)));
  assert.equal((await tasks()).length, 2, "replaying a completed stage must not create another follow-up");
  const history = await db.taskWorkLog.findMany({ where: { taskId: settlement.id } });
  assert.deepEqual(history.map((log) => log.kind).sort(), ["COMPLETION", "FINANCE_PROGRESS"]);

  const timeline = await db.projectActivity.findMany({
    where: { sourceId: settlement.id, group: { projectId: job.id, categoryName: ACTIVITY_CATEGORY.TRANSACTIONS } },
  });
  assert.equal(timeline.length, 3);
  assert.ok(timeline.some((entry) => entry.text?.includes("تماس انجام شد") && entry.text.includes(next)));
  assert.ok(timeline.some((entry) => entry.text?.includes("تسویه تأیید شد") && entry.authorUserId === actor.id));
  assert.equal(await db.transaction.count({ where: { projectId: job.id } }), 0);
  console.log("Financial follow-up passed on SQL Server.");
} finally {
  await disconnectDb();
}
