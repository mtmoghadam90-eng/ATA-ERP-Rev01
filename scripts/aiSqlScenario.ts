import { createInquiry } from "../src/server/services/inquiryService";
import { projectHistory } from "../src/server/services/assistant/projectHistory";
import { updateProject } from "../src/server/services/projectService";
import { registerProformaRoutes } from "../src/server/routes/proformas";
import { advisorTechnicalPatch } from "../src/utils/proformaAdvisorPatch";
/**
 * CI only: migrated disposable SQL Server, real Prisma transactions and real
 * Express routes. The model endpoint is local and returns a deterministic
 * answer; no live ERP, customer information, or provider credentials are used.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import express from "express";
import bcrypt from "bcryptjs";
import { getDb, disconnectDb } from "../src/server/db";
import { findAuthUser } from "../src/server/services/userService";
import { registerProjectRoutes } from "../src/server/routes/projects";
import { registerActivityRoutes } from "../src/server/routes/activities";
import { groupToView } from "../src/api/activityAdapter";
import type { CategoryGroupRow } from "../src/api/projects";
import { registerAssistantRoutes } from "../src/server/routes/assistant";
import { checkKeyAccess } from "../src/server/auth";
import { invalidateSettingsCache } from "../src/server/settings";
import { reserveAssistantUsage, settleAssistantUsage, assistantUsageSummary } from "../src/server/services/assistant/usage";
import { estimatedReservation } from "../src/utils/assistantBudget";
import { checkSchema } from "../src/server/schemaCheck";
import { chat, type ChatRequest } from "../src/server/services/assistant/provider";
import { readRelatedRecords } from "../src/server/services/assistant/relatedRecords";
import { samplePdf } from "../src/server/services/assistant/workspaceReadiness";
import { PURCHASE_ORDER_DOCUMENT_FOLDER } from "../src/utils/purchaseOrderDocuments";
import { accessibleUpload } from "../src/server/services/uploadAccess";
import { listProjectDocuments } from "../src/server/services/projectDocuments";
import { createPurchaseOrder, getPurchaseOrder, updatePurchaseOrder } from "../src/server/services/purchaseOrderService";
import { saveUploadInfo, UPLOADS_DIR } from "../src/server/uploadsDir";
import { saveWebRfqConfig, syncWebRfqs } from "../src/server/services/webRfqService";
import { runDueWorkflows } from "../src/server/services/workflowSweep";
import { DUE_REMINDER_RULES } from "../src/utils/settingsPatches";
import type { WorkflowRule } from "../src/types";

if (process.env.AI_SQL_CI !== "1" || !/^sqlserver:\/\/127\.0\.0\.1:1433;database=ata_erp_ai_ci;/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("This test may only run on the isolated CI database.");
}
const db = getDb();
const model = express();
model.use(express.json({limit:"4mb"}));
const webInquiries = [
  { id: 1, company: "پالایشگاه تست سایت", full_name: "زهرا احمدی", mobile: "+989126543210", email: "contact1@example.test", lead_quality: "کیفیت خارج از تنظیمات" },
  { id: 2, company: "پالايشگاه تست سايت", full_name: "زهرا احمدی", mobile: "09126543210", email: "contact1@example.test" },
  { id: 3, company: "پالایشگاه تست سایت", full_name: "علی حسینی", mobile: "09126543211", email: "contact2@example.test" },
  { id: 4, company: "", full_name: "سارا رضایی", mobile: "09126543212", email: "contact3@example.test" },
];
model.get("/rfq-form", (req, res) => {
  if (req.header("X-ATA-Token") !== "ci-rfq-token") return res.sendStatus(401);
  res.json({ max_id: webInquiries.length, items: webInquiries.filter(inquiry => inquiry.id > Number(req.query.since_id)) });
});
let calls = 0;
let modelStatus = 200;
function mockSource(input: string) {
  const { question, documents, erpReadTools, review } = JSON.parse(input) as {
    question: string; documents: string[]; erpReadTools: { name: string }[]; review?: {reason: string};
  };
  const read = (tool: string, args: object) => {
    assert.ok(erpReadTools.some(definition => definition.name === tool));
    return { tool, arguments: JSON.stringify(args) };
  };
  if (question.includes("CI-READY-DATE")) return { source: "erp", reads: [read("project_history", { project: "CI-RELATED-1", section: "orders" })] };
  if (question.includes("CI-QUOTE-AGENT")) return { source: "erp", reads: [read("project_history", { project: "CI-QUOTE-AGENT", quoteIndex: 1 })] };
  if (question.includes("CI-report-dimension")) return { source: "erp", reads: [read("management_metrics", {
    metric: "project_registrations", groupBy: "channel", fromDate: "1405/09/01", toDate: "1405/09/30",
  })] };
  if (question.includes("general-history-marker")) return { source: "general", reads: [] };
  if (question.includes("هزینه ترخیص کالا")) return {
    source: "erp", reads: review?.reason === "unsupported"
      ? [read("purchase_cost_analysis", { component: "customs", basis: "goods" })] : [],
  };
  if (question.includes("ترکیب هزینه‌های جانبی")) return {
    source: "erp", reads: [read("purchase_cost_analysis", { component: "all", basis: "landed", groupBy: "supplier" })],
  };
  if (question.includes("استعلام برنده")) return {
    source: "erp", reads: review?.reason === "unsupported"
      ? [read("related_erp_records", { dataset: "supplier_inquiry", groupBy: "supplier", state: "won" })] : [],
  };
  if (question.includes("خدمات پس از فروش")) return {
    source: "erp", reads: review?.reason === "empty_lookup"
      ? [read("related_erp_records", { dataset: "after_sales", groupBy: "project" })]
      : [read("search_projects", { search: "عبارت مصنوعی که در نام پروژه نیست" })],
  };
  if (question.includes("سند و ERP")) return {
    source: "erp_document", reads: [read("process_durations", { measure: "purchase_to_goods_ready" })],
  };
  if (question.includes("دسته تجهیزات")) return {
    source: "erp", reads: [read("product_demand", { groupBy: "CATEGORY" })],
  };
  if (question.includes("دو گزارش مستقل")) return {
    source: "erp", reads: [read("process_durations", { measure: "shipment_to_clearance" }), read("project_loss_reasons", {})],
  };
  if (documents.length && !/گزارش انبار|فروش قطعی|سفارش خارجی/.test(question)) return { source: "document", reads: [] };
  return { source: "erp", reads: [] };
}
const intakeDraft = {
  reply: "تأیید کنید", name: "گیج", customerName: "فولاد", customerInquiryNumber: "R-2",
  description: "شرح", customerId: "untrusted",
  customerDetails: { buyerType: "حقوقی", company: { companyName: "فولاد", existingId: "untrusted" },
    person: { firstName: "علی", lastName: "احمدی", mobile: "09121234567" }, related: true },
  items: [{ category: "موقعیت", equipmentType: "گیج فشار", quantity: 2, size: "DN50", tagNumber: "PT-8", productId: "untrusted" }],
};
let lastResponsesBody: any;
const quoteAttempts: { cap: number; effort?: string }[] = [];
let lastCaptureBody: any;
const originalFilesSeen = new Map<string, number>();
let failDraft = false;
model.post("/v1/responses",(req,res)=>{
  lastResponsesBody = req.body;
  calls++;
  if (modelStatus !== 200) return res.status(modelStatus).json({ error: { message: "CI model refusal" } });
  const input=req.body.input ?? [];
  const output=(items:unknown[])=>res.json({status:"completed",output:items,usage:{input_tokens:100,output_tokens:20}});
  const message=(text:string)=>({type:"message",role:"assistant",content:[{type:"output_text",text}]});
  const tool=(name:string,args:unknown)=>({type:"function_call",call_id:"ci-call-"+calls,name,arguments:JSON.stringify(args)});
  if (req.body.temperature === 0) return res.status(400).json({ error: { message: "'temperature' is not supported by this model." } });
  const fileParts = Array.isArray(input.at(-1)?.content) ? input.at(-1).content : [];
  if (fileParts.some((part: { filename?: string }) => part.filename === "unsupported.csv")) {
    return res.status(400).json({ error: { message: "unsupported input_file format" } });
  }
  if (req.body.tools?.[0]?.name === "capture_document_contents") {
    lastCaptureBody = req.body;
    for (const part of fileParts) {
      if (part.type === "input_file") originalFilesSeen.set(part.filename, (originalFilesSeen.get(part.filename) ?? 0) + 1);
    }
    if (fileParts.some((part: { filename?: string }) => part.filename?.endsWith("older-request.pdf"))) {
      return res.json({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
        output: [], usage: { input_tokens: 100, output_tokens: 20 } });
    }
    if (fileParts.some((part: { filename?: string }) => part.filename === "scan-timeout.pdf" || part.filename === "readable-timeout.pdf")) return;
    const files = JSON.parse(fileParts[0].text) as { index: number; name: string }[];
    return output([tool("capture_document_contents", { files: files.map(({ index, name }) => {
      const part = fileParts.find((p: { filename?: string }) => p.filename === name);
      const text = part
        ? (name === "scoped-quote.pdf" ? "ص ۲ TX-316-2F Body SS316" : name.endsWith(".pdf") ? "Pressure Barg: 2 / 4 / 8 | Tag: FIT-202" : Buffer.from(part.file_data.split(",")[1], "base64").toString())
        : JSON.parse(fileParts[index].text).extractedText;
      return { index, text, problem: "" };
    }) })]);
  }
  if (req.body.tools?.[0]?.name === "draft_project_request") {
    if (failDraft) return res.status(503).json({ error: { message: "CI draft refusal" } });
    return output([tool("draft_project_request", intakeDraft)]);
  }
  if (req.body.tools?.some((item: { name: string }) => item.name === "read_workspace_sample_code")) {
    const sample = input.find((item: { type: string }) => item.type === "function_call_output");
    return output(sample ? [message(JSON.parse(sample.output).code)] : [tool("read_workspace_sample_code", {})]);
  }
  const samplePdf = input.at(-1)?.content?.find?.((part: { filename?: string }) => part.filename === "workspace-sample.pdf");
  if (samplePdf) {
    const pdf = Buffer.from(samplePdf.file_data.split(",")[1], "base64").toString();
    assert.ok(pdf.startsWith("%PDF-1.4"));
    const tag = pdf.match(/Tag: ([\w-]+)/)?.[1];
    const [temp, pressure] = [...pdf.matchAll(/: (\d+ \/ \d+ \/ \d+)\)/g)].map(match => match[1]);
    return output([tool("report_datasheet", { tag, temperature: `${temp} deg C`, pressure: `${pressure} barg` })]);
  }
  if (req.body.tools?.some((item: {name: string}) => item.name === "select_workspace_source")) {
    return output([tool("select_workspace_source", mockSource(input.at(-1).content))]);
  }
  if (req.body.tools?.some((item: { name: string }) => item.name === "suggest_items")) {
    const request = JSON.stringify(input.at(-1));
    if (input.some((entry: {role?: string; content?: unknown}) =>
      entry.role === "user" && JSON.stringify(entry.content ?? "").includes("CI-library-follow-up"))) {
      const results = input.filter((entry: { type?: string }) => entry.type === "function_call_output");
      if (!results.length) return output([tool("read_advisor_conversation", { section: "history", query: "CI-library-old-context" })]);
      assert.match(results[0].output, /CI-library-old-context/);
      if (results.length === 1) return output([tool("read_advisor_conversation", { section: "original", index: 1, query: "مقدار فشار" })]);
      assert.match(results[1].output, /CI-library-original-pressure-16/);
      return output([message("فشار از فایل اولیه ۱۶ بار است و پیام قبلی هم پیدا شد.")]);
    }
    if (/CI-answer-recovery|CI-answer-stays-incomplete|CI-answer-provider-failed/.test(request)) {
      quoteAttempts.push({ cap: req.body.max_output_tokens, effort: req.body.reasoning?.effort });
      assert.match(request, /CI-project-only-marker-5371/);
      assert.match(JSON.stringify(input), /Body: SS304/);
      if (request.includes("CI-answer-provider-failed")) {
        return res.json({ status: "failed", error: { code: "server_error" }, output: [],
          usage: { input_tokens: 100, output_tokens: 0 } });
      }
      if (request.includes("CI-answer-recovery") && req.body.reasoning?.effort === "low") {
        return output([message("جنس بدنه با درخواست یکسان نیست.")]);
      }
      return res.json({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
        output: [message("CI-incomplete-output-discarded")], usage: { input_tokens: 100, output_tokens: 20 } });
    }
    if (input.some((entry: {role?: string; content?: unknown}) =>
      entry.role === "user" && JSON.stringify(entry.content ?? "").includes("CI-request-review-all"))) {
      const inputs = JSON.stringify(input);
      assert.match(inputs, /CI-request-review-note/);
      assert.match(inputs, /CI-manual-request-document/);
      assert.doesNotMatch(inputs, /CI-post-quote-private/);
      const file = input.find((entry: {type?: string}) => entry.type === "function_call_output");
      if (!file) return output([tool("read_project_request", { section: "file", index: 11 })]);
      assert.match(file.output, /CI-linked-activity-document/);
      return output([message("مدرک تکمیلی فعالیت بررسی درخواست هم بررسی شد.")]);
    }
    if (request.includes("CI-legacy-quote-match")) {
      const inputs = JSON.stringify(input);
      assert.match(inputs, /CI-legacy-recorded-request/);
      assert.match(inputs, /CI-legacy-quote-specs/);
      assert.match(request, /CI-legacy-PDF-pressure/);
      assert.match(request, /older-scan\.pdf/);
      assert.match(request, /متن قابل استخراج ندارد/);
      return output([message("بازه فشار را می‌توان از متن درخواست بررسی کرد. جزئیات فایل اسکن‌شده نامشخص است.")]);
    }
    if (request.includes("حاشیه سود ۲۰ درصد") && req.body.tools.some((item: { name: string }) => item.name === "suggest_quote_margin")) {
      return output([tool("suggest_quote_margin", { margin: 20 })]);
    }
    if (request.includes("کد سفارش و مغایرت") && !input.some((entry: {type?: string}) => entry.type === "function_call_output")) {
      return output([tool("suggest_items", { items: [{
        productName: "Pressure transmitter TX", match: "new", sku: "INVENTED-SKU",
        orderCode: "TX-316-2F", quantity: 2, tagNumber: "PT-12",
        sources: [{ field: "orderCode", file: "scoped-quote.pdf", location: "ص ۲" }],
        specs: [{ label: "Body", value: "SS316" }],
        deviations: [{ reference: "ص ۱", requested: "SS316L", offered: "SS316" }],
        issues: ["سیگنال خروجی مشخص نیست"],
      }] })]);
    }
    return output([message("مدل دقیق تجهیز را تأیید کنید.")]);
  }
  const prompt = JSON.stringify(input.at(-1));
  const continuation = input.filter((item: {type: string}) => item.type === "function_call_output");
  const lastQuestion = JSON.stringify(input.filter((item: {role?: string}) => item.role === "user").at(-1));
  if (lastQuestion.includes("CI-report-dimension")) {
    return output([tool("management_metrics", { metric: "project_registrations", groupBy: "owner" })]);
  }
  if (lastQuestion.includes("CI-READY-DATE")) {
    if (!continuation.length) return output([tool("project_history", { project: "CI-RELATED-1", section: "orders" })]);
    const result = JSON.parse(continuation.at(-1).output);
    return output([message(result.orders.find((item: { number: string }) => item.number === "CI-COST-1")?.goodsReady ?? "missing")]);
  }
  if (lastQuestion.includes("CI-QUOTE-AGENT")) {
    if (!continuation.length) return output([tool("project_history", { project: "CI-QUOTE-AGENT", quoteIndex: 1 })]);
    const result = JSON.parse(continuation.at(-1).output);
    return output([message(result.activities.find((item: { text: string }) => item.text.includes("CI-COMMENT"))?.text ?? "missing")]);
  }
  if (lastQuestion.includes("هزینه ترخیص کالا") || lastQuestion.includes("ترکیب هزینه‌های جانبی")) {
    const selected = req.body.tools?.some((item: {name: string}) => item.name === "purchase_cost_analysis")
      && !req.body.tools.some((item: {name: string}) => item.name === "request_erp_data");
    return output(selected ? [tool("purchase_cost_analysis", { component: "remittance" })]
      : [tool("clarify_erp_question", { reason: "unsupported" })]);
  }
  if (lastQuestion.includes("استعلام برنده") || lastQuestion.includes("خدمات پس از فروش")) {
    const allowed = req.body.tools?.map((item: {name: string}) => item.name) ?? [];
    if (lastQuestion.includes("استعلام برنده")) {
      if (allowed.includes("related_erp_records") && !allowed.includes("request_erp_data")) {
        return output([tool("related_erp_records", {})]);
      }
      return output([tool("clarify_erp_question", { reason: "unsupported" })]);
    }
    if (allowed.includes("related_erp_records")) return output([tool("related_erp_records", {})]);
    if (continuation.length) return output([message("نتیجه‌ای پیدا نشد")]);
    return output([tool("search_projects", {})]);
  }
  if (lastQuestion.includes("دو گزارش مستقل")) {
    return output(continuation.length
      ? [tool("project_loss_reasons", {})]
      : [tool("process_durations", { measure: "purchase_to_warehouse" })]);
  }
  if (continuation.length) {
    if (lastQuestion.includes("دسته تجهیزات")) {
      return output([tool("product_demand", { groupBy: "PRODUCT" })]);
    }
    return output(continuation.some((item: {output: string}) => item.output.includes("displayedByErp"))
      ? [message("یادداشت خواندن سند")] : [tool("clarify_erp_question", { reason: "help" })]);
  }
  if (prompt.includes("دسته تجهیزات")) return output([tool("management_metrics", { metric: "projects_created" })]);
  if (prompt.includes("سند و ERP")) return output([tool("process_durations", { measure: "purchase_to_shipment" })]);
  if (!req.body.tools?.length) {
    const hasOldData = prompt.includes("size,25") || fileParts.some((part: { file_data?: string }) =>
      part.file_data?.endsWith(Buffer.from("size,25").toString("base64")));
    return output([message(hasOldData ? "old-answer-marker-25"
      : prompt.includes("general-history-marker") ? "پاسخ عمومی آزمایشی" : "پاسخ آزمایشی")]);
  }
  if (prompt.includes("فروش قطعی")) {
    return output([tool("answer_general_question", { reply: "ungrounded-sales-marker-900" })]);
  }
  return output([{type:"reasoning",id:"rs_ci",summary:[],encrypted_content:"ci-reasoning"},tool("request_erp_data",{domains:["inventory"],purpose:"record_lookup"})]);
});
const modelServer = model.listen(0,"127.0.0.1");
await once(modelServer,"listening");
const addr=modelServer.address();if(!addr||typeof addr==="string")throw new Error("model address");
const tariff={model:"ci-model",baseUrl:`http://127.0.0.1:${addr.port}/v1`,inputRialPerMillion:1000000,outputRialPerMillion:2000000};
const app=express();app.use(express.json());
const requireAuth=async(req:express.Request,res:express.Response)=>{
  const user=await findAuthUser(String(req.header("x-ci-user")??""));
  if(!user){res.status(401).json({success:false});return null;}
  return user;
};
const routeDeps: Parameters<typeof registerAssistantRoutes>[1] = {
  requireAuth,
  requireKeyAccess:async(req,res,key,mode)=>{
    const u=await requireAuth(req,res);if(!u)return null;
    if(checkKeyAccess(u,key,mode)){res.status(403).json({success:false});return null;}
    return u;
  },
  reissueSession:()=>{},
};
registerAssistantRoutes(app, routeDeps);
registerProjectRoutes(app, routeDeps);
registerActivityRoutes(app, routeDeps);
registerProformaRoutes(app, routeDeps);
const server=app.listen(0,"127.0.0.1");await once(server,"listening");
const a=server.address();if(!a||typeof a==="string")throw new Error("app address");
const base=`http://127.0.0.1:${a.port}/api/assistant`;
async function request(userId:string,path:string,method="GET",body?:unknown){
  const headers: Record<string, string> = {"x-ci-user":userId};
  if (!(body instanceof FormData)) headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: body instanceof FormData ? body : JSON.stringify(body) });
  return {status:res.status,data:await res.json() as any};
}
const orderUploadFixturePaths: string[] = [];
try{
  const schema=await checkSchema();assert.equal(schema.error,undefined);assert.deepEqual(schema.missing,[]);assert.deepEqual(schema.missingColumns,[]);
  const hash=await bcrypt.hash("ci-fixture-only-"+randomUUID(),4);
  const makeUser=(assistant:boolean)=>db.user.create({data:{username:"ai-ci-"+randomUUID(),fullName:"CI fixture",passwordHash:hash,permissions:JSON.stringify({assistant,assistantActions:false,settings:false})}});
  const [u,v,denied]=await Promise.all([makeUser(true),makeUser(true),makeUser(false)]);
  await db.appSetting.upsert({where:{id:"singleton"},create:{id:"singleton",data:JSON.stringify({assistant:{enabled:true,model:tariff.model,baseUrl:tariff.baseUrl,tariff,maxToolCalls:3,allowActions:true,workspaceApiMode:"chat-completions"}})},update:{data:JSON.stringify({assistant:{enabled:true,model:tariff.model,baseUrl:tariff.baseUrl,tariff,maxToolCalls:3,allowActions:true,workspaceApiMode:"chat-completions"}})}});
  invalidateSettingsCache();
  await db.assistantCredentials.upsert({where:{id:"default"},create:{id:"default",apiKey:"ci-fake-provider-key"},update:{apiKey:"ci-fake-provider-key"}});
  assert.equal((await request(denied.id,"/conversations")).status,403);
  const status=await request(u.id,"/status");assert.equal(status.data.actionsAllowed,false);
  const noProjects = await db.user.create({ data: {
    username:"ai-no-projects-"+randomUUID(),fullName:"CI fixture",passwordHash:hash,
    permissions:JSON.stringify({assistant:true,projects:false}),
  } });
  const intake = () => {
    const data = new FormData();
    data.append("context", JSON.stringify({question:"تجهیزات", recent:[], previous:null}));
    data.append("attachments", new Blob(["intake-marker-128"]), "inquiry.txt");
    return data;
  };
  const callsBeforeIntake = calls;
  assert.equal((await request(denied.id,"/project-intake","POST",intake())).status,403);
  assert.equal((await request(noProjects.id,"/project-intake","POST",intake())).status,403);
  assert.equal(calls, callsBeforeIntake);
  const projectCount = await db.project.count();
  const settingsBeforeDraft = (await db.appSetting.findUniqueOrThrow({ where: { id: "singleton" } })).data;
  const review = await request(u.id, "/project-intake", "POST", intake());
  assert.equal(review.data.ok,true);
  assert.equal(review.data.draft.items[0].category, "");
  assert.equal(review.data.draft.items[0].proposedCategory, "موقعیت");
  assert.equal((await db.appSetting.findUniqueOrThrow({ where: { id: "singleton" } })).data, settingsBeforeDraft,
    "the agent proposes a missing category without adding it");
  const addOption = async (userId: string, kind: string, value: string) => {
    const response = await fetch(`http://127.0.0.1:${a.port}/api/projects/item-options`, {
      method: "POST", headers: { "content-type": "application/json", "x-ci-user": userId }, body: JSON.stringify({ kind, value }),
    });
    return { status: response.status, data: await response.json() as { value?: string } };
  };
  assert.equal((await addOption(noProjects.id, "category", "موقعیت")).status, 403);
  assert.equal((await addOption(u.id, "industries", "موقعیت")).status, 400);
  assert.equal((await addOption(u.id, "category", "X".repeat(31))).status, 400);
  assert.equal((await addOption(u.id, "category", "موقعیت")).status, 201);
  assert.deepEqual(await addOption(u.id, "category", "موقعيت"), { status: 200, data: { success: true, value: "موقعیت" } });
  assert.equal((await addOption(u.id, "equipmentType", "سوئیچ موقعیت")).status, 201);
  const updatedSettings = JSON.parse((await db.appSetting.findUniqueOrThrow({ where: { id: "singleton" } })).data);
  assert.equal(updatedSettings.assistant.model, tariff.model);
  assert.equal(updatedSettings.dropdownItems.categories.filter((s: string) => s === "موقعیت").length, 1);
  assert.ok(updatedSettings.dropdownItems.equipmentTypes.includes("گیج فشار"));
  assert.ok(updatedSettings.dropdownItems.equipmentTypes.includes("سوئیچ موقعیت"));
  assert.equal(review.data.draft.items[0].quantity,2);
  assert.ok(!JSON.stringify(review.data).includes("untrusted"));
  const intakeFile = lastCaptureBody.input.at(-1).content.find((part: { filename?: string }) => part.filename === "inquiry.txt");
  assert.equal(intakeFile.file_data, "data:text/plain;base64," + Buffer.from("intake-marker-128").toString("base64"));
  assert.equal(await db.project.count(),projectCount);
  assert.equal(await db.assistantConversation.count({where:{userId:u.id}}),0);
  assert.equal(await db.assistantUsage.count({where:{userId:u.id,feature:"project-intake"}}),2);
  assert.deepEqual(review.data.documentMemory.files, ["inquiry.txt"]);
  assert.ok(!JSON.stringify(review.data).includes("intake-marker-128"), "the physical model transcript stays on the server");
  const intakeFollowUp = {
    context: JSON.stringify({ question: "بعدی", recent: [], previous: null, documentId: review.data.documentMemory.id }),
  };
  const beforeFollowUp = calls;
  assert.equal((await request(v.id, "/project-intake", "POST", intakeFollowUp)).data.ok,false);
  assert.equal(calls, beforeFollowUp, "a different user cannot use the saved document ID");
  const following = await request(u.id, "/project-intake", "POST", intakeFollowUp);
  assert.equal(following.data.ok, true);
  assert.equal(following.data.draft.items[0].category, "موقعیت", "a confirmed option is offered in subsequent agent requests");
  assert.equal(following.data.draft.items[0].proposedCategory, undefined);
  assert.equal(calls, beforeFollowUp + 1, "follow-up does not reprocess the original file");
  assert.match(JSON.stringify(lastResponsesBody.input), /intake-marker-128/);
  assert.ok(!JSON.stringify(lastResponsesBody.input).includes("base64,"));
  failDraft = true;
  const draftFailed = await request(u.id, "/project-intake", "POST", intake());
  failDraft = false;
  assert.equal(draftFailed.data.ok, false);
  assert.ok(draftFailed.data.documentMemory?.id, "the document can be reused even if downstream analysis failed");
  assert.equal(review.data.draft.customerDetails.company.companyName, "فولاد");
  assert.equal(review.data.draft.customerDetails.person.firstName, "علی");
  assert.equal(await db.customer.count({ where: { companyName: "فولاد" } }), 0, "model output alone never creates a customer");
  const registrationPath = "/project-intake/customers";
  const registration = {
    confirmed: true, buyerType: "حقوقی",
    buyer: { fields: { companyName: "CI intake company", email: "ci-company@example.invalid" } },
    related: { fields: { firstName: "CI intake", lastName: "Person", mobile: "09124567654" } },
  };
  assert.equal((await request(u.id, registrationPath, "POST", { ...registration, confirmed: false })).status, 400);
  const missingContact = await request(u.id, registrationPath, "POST", {
    ...registration, related: { fields: { firstName: "CI intake" } },
  });
  assert.equal(missingContact.status, 400);
  assert.match(missingContact.data.error, /نام خانوادگی/);
  assert.equal(await db.customer.count({ where: { companyName: "CI intake company" } }), 0);
  const deniedCustomers = await db.user.create({ data: {
    username: "ai-no-customers-" + randomUUID(), fullName: "CI fixture", passwordHash: hash,
    permissions: JSON.stringify({ assistant: true, projects: true, customers: false }),
  } });
  assert.equal((await request(deniedCustomers.id, registrationPath, "POST", registration)).status, 403);
  const registered = await request(u.id, registrationPath, "POST", registration);
  assert.equal(registered.status, 201);
  const companyId = registered.data.customer.id;
  const personId = registered.data.relatedCustomer.id;
  assert.equal(registered.data.customer.customerType, "حقوقی");
  assert.equal(registered.data.relatedCustomer.customerType, "حقیقی");
  assert.equal(await db.customerLink.count({ where: { OR: [{ fromId: companyId, toId: personId }, { fromId: personId, toId: companyId }] } }), 2);
  assert.equal((await request(u.id, registrationPath, "POST", registration)).status, 409, "a retry cannot duplicate either customer");
  const rollback = await request(u.id, registrationPath, "POST", {
    ...registration, buyer: { fields: { companyName: "CI intake rollback", email: "rollback@example.invalid" } },
  });
  assert.equal(rollback.status, 409, "a duplicate contact blocks the paired registration");
  assert.equal(await db.customer.count({ where: { companyName: "CI intake rollback" } }), 0, "the company was rolled back too");
  const addContact = await request(u.id, registrationPath, "POST", {
    ...registration, buyer: { existingId: companyId },
    related: { fields: { firstName: "CI another", lastName: "Person", mobile: "09124564422" } },
  });
  assert.equal(addContact.status, 201, "an existing company can get a new contact");
  assert.equal(await db.customerLink.count({ where: { fromId: companyId } }), 2, "adding a contact preserves earlier links");
  const writer = await db.user.create({data:{ username:"ai-writer-"+randomUUID(), fullName:"CI fixture",passwordHash:hash,
    permissions:JSON.stringify({assistant:true,assistantActions:true,projects:true,customers:true,tasks:true}) }});
  const reportChat = (await request(writer.id,"/conversations","POST",{})).data.conversation.id;
  const reportPath = `/conversations/${reportChat}/reports`;
  assert.equal((await request(u.id,reportPath,"POST",{question:"اطلاعات"})).status,404);
  assert.equal((await request(writer.id,reportPath,"POST",intake())).status,400);
  const restricted = await request(writer.id,reportPath,"POST",{question:"general-history-marker"});
  assert.match(restricted.data.reply,/مخصوص گزارش/);
  const report = await request(writer.id,reportPath,"POST",{question:"وظایف",reportsOnly:false});
  assert.equal(report.data.ok,true);
  assert.ok((lastResponsesBody as any).tools.length > 0 && !JSON.stringify((lastResponsesBody as any).tools).includes("propose_"));
  assert.ok(!report.data.proposals?.length);
  const created=await request(u.id,"/conversations","POST",{});assert.equal(created.status,200);
  const id=created.data.conversation.id;
  assert.equal((await request(v.id,`/conversations/${id}`)).status,404);
  assert.equal((await request(v.id,`/conversations/${id}`,"DELETE")).status,404);
  assert.equal((await request(v.id,`/conversations/${id}/messages`,"POST",{question:"hello"})).status,404);
  const answer=await request(u.id,`/conversations/${id}/messages`,"POST",{question:"سلام"});
  assert.equal(answer.status,200);assert.equal(answer.data.ok,true);assert.ok(calls>0);
  const restored=await request(u.id,`/conversations/${id}`);assert.equal(restored.data.turns.length,2);
  assert.equal(restored.data.turns[0].content,"سلام");
  const attachmentConversation = (await request(u.id, "/conversations", "POST", {})).data.conversation.id;
  const sendFiles = () => {
    const form = new FormData();
    form.append("question", "محتوای فایل‌ها را تحلیل کن.");
    form.append("attachments", new Blob(["متن آزمایشی سند"]), "گزارش.txt");
    form.append("attachments", new Blob(["size,25"]), "spec.csv");
    form.append("attachments", new Blob(["notes"]), "notes.md");
    return request(u.id, `/conversations/${attachmentConversation}/messages`, "POST", form);
  };
  const attached = await sendFiles();
  assert.equal(attached.status, 200);
  assert.deepEqual(attached.data.attachments.map(({ name, read }) => [name, read]), [
    ["گزارش.txt", true], ["spec.csv", true], ["notes.md", true],
  ]);
  assert.ok(lastResponsesBody.input.at(-1).content.some((part: { filename?: string; file_data?: string }) =>
    part.filename === "گزارش.txt" && part.file_data === "data:text/plain;base64," + Buffer.from("متن آزمایشی سند").toString("base64")));
  assert.equal(lastResponsesBody?.tools, undefined);
  const reopened = await request(u.id, `/conversations/${attachmentConversation}`);
  assert.equal(reopened.data.documents.length,3);
  assert.ok(!JSON.stringify(reopened.data).includes("متن آزمایشی سند"),"private extracted text is not returned as raw context");
  const followup = await request(u.id, `/conversations/${attachmentConversation}/messages`, "POST", {question:"مقدار مشخصه چقدر است؟"});
  assert.equal(followup.data.ok,true);
  assert.ok(JSON.stringify(lastResponsesBody?.input).includes("size,25"),"source remains available on follow-up without reupload");
  assert.equal(lastResponsesBody?.tools,undefined,"document follow-up never routes to ERP tools");
  assert.equal((await request(v.id,`/conversations/${attachmentConversation}/messages`,"POST",{question:"read"})).status,404);
  const replacement = new FormData();
  replacement.append("question","سند جدید");
  replacement.append("attachments",new Blob(["replacement-data-73"]),"replacement.txt");
  assert.equal((await request(u.id,`/conversations/${attachmentConversation}/messages`,"POST",replacement)).data.ok,true);
  assert.ok(lastResponsesBody.input.at(-1).content.some((part: {filename?: string}) => part.filename === "replacement.txt"));
  assert.ok(!JSON.stringify(lastResponsesBody.input).includes("spec.csv"), "old source replaced");
  assert.ok(!JSON.stringify(lastResponsesBody?.input).includes("old-answer-marker-25"),"old answer excluded from replacement context");
  assert.ok(!JSON.stringify(lastResponsesBody?.input).includes("مقدار مشخصه چقدر است؟"),"old user questions excluded");
  const nextDocumentQuestion = await request(u.id, `/conversations/${attachmentConversation}/messages`, "POST", {question:"ادامه سند جدید"});
  assert.equal(nextDocumentQuestion.data.ok,true);
  assert.ok(JSON.stringify(lastResponsesBody?.input).includes("replacement-data-73"));
  assert.ok(!JSON.stringify(lastResponsesBody?.input).includes("old-answer-marker-25"));
  const ordinary = (await request(u.id, "/conversations", "POST", {})).data.conversation.id;
  await request(u.id, `/conversations/${ordinary}/messages`, "POST", {question:"متن عادی\nپیوست‌ها: صرفاً یک عبارت"});
  const ordinaryFollowup = await request(u.id, `/conversations/${ordinary}/messages`, "POST", {question:"ادامه"});
  assert.equal(ordinaryFollowup.data.ok,true);
  assert.deepEqual(ordinaryFollowup.data.documents,[]);
  assert.ok(lastResponsesBody?.tools, "plain text does not activate document mode");
  const before = await db.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
  const config = JSON.parse(before.data);
  const beforeDisabled = await db.assistantConversation.findUniqueOrThrow({ where: { id: attachmentConversation } });
  await db.appSetting.update({ where: { id: "singleton" }, data: { data: JSON.stringify({ ...config, assistant: { ...config.assistant, enabled: false } }) } });
  invalidateSettingsCache();
  const callsBeforeDisabled = calls;
  assert.equal((await sendFiles()).status, 503);
  assert.equal(calls, callsBeforeDisabled);
  const afterDisabled = await db.assistantConversation.findUniqueOrThrow({ where: { id: attachmentConversation } });
  assert.equal(afterDisabled.turns, beforeDisabled.turns, "the disabled assistant does not save an attempted attachment");
  await db.appSetting.update({ where: { id: "singleton" }, data: { data: before.data } });
  invalidateSettingsCache();
  modelStatus = 503;
  const failedUpload = await sendFiles();
  assert.equal(failedUpload.data.ok, false);
  assert.deepEqual(failedUpload.data.documents.map((doc: {name: string}) => doc.name), ["replacement.txt"]);
  modelStatus = 200;
  await request(u.id, `/conversations/${attachmentConversation}/messages`, "POST", {question:"ادامه پس از خطای پیوست"});
  assert.ok(JSON.stringify(lastResponsesBody?.input).includes("replacement-data-73"));
  assert.ok(!JSON.stringify(lastResponsesBody?.input).includes("size,25"));
  assert.equal((await request(u.id, `/conversations/${attachmentConversation}`, "DELETE")).data.deleted, true);
  const uploads = await readdir(path.join(UPLOADS_DIR, "assistant-attachments")).catch((err) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  assert.deepEqual(uploads, [], "workspace originals are not saved to permanent uploads");
  config.assistant.temperature = 0;
  await db.appSetting.update({where:{id:"singleton"},data:{data:JSON.stringify(config)}});
  invalidateSettingsCache();
  const settingsUser = await db.user.create({ data: {
    username: "ai-ci-settings-" + randomUUID(),
    fullName: "CI fixture", passwordHash: hash,
    permissions: JSON.stringify({ settings: true, assistant: false }),
  } });
  const beforeReadiness = calls;
  assert.equal((await request(u.id, "/workspace-readiness", "POST", {})).status, 403);
  assert.equal(calls, beforeReadiness);
  const readiness = await request(settingsUser.id, "/workspace-readiness", "POST", {});
  assert.equal(readiness.status, 200);
  assert.deepEqual(readiness.data.checks.map((check: {state: string}) => check.state), ["passed", "passed", "passed"]);
  assert.deepEqual(readiness.data.usage, { input: 300, output: 60, estimatedRial: 420 });
  assert.equal(calls, beforeReadiness + 6, "each temperature rejection retries once using the model default");
  assert.equal(lastResponsesBody.temperature, undefined);
  assert.equal(lastResponsesBody.store, false);
  assert.ok(!JSON.stringify(readiness.data).includes("base64,"));
  assert.equal((await assistantUsageSummary(settingsUser.id)).day.estimatedCostRial, 420);
  assert.equal(await db.assistantConversation.count({ where: { userId: settingsUser.id } }), 0);
  const reviewPdf = (filename: string, lines: string[]) => {
    const form = new FormData();
    form.append("context", JSON.stringify({ question: "تجهیزات", recent: [], previous: null }));
    form.append("attachments", new Blob([new Uint8Array(samplePdf(lines))], { type: "application/pdf" }), filename);
    return request(u.id, "/project-intake", "POST", form);
  };
  const lines = ["Tag: FIT-202", "Pressure Barg: 2 / 4 / 8", "Temperature C: 5 / 25 / 50"];
  const doc = await reviewPdf("datasheet.pdf", lines);
  assert.equal(doc.data.ok, true);
  assert.deepEqual(lastCaptureBody.input.at(-1).content.map((part: { type: string }) => part.type), ["input_text", "input_file"]);
  assert.equal(lastCaptureBody.input.at(-1).content[1].file_data, "data:application/pdf;base64," + samplePdf(lines).toString("base64"));

  const sheet = new FormData();
  sheet.append("context", JSON.stringify({ question: "تجهیزات", recent: [], previous: null }));
  sheet.append("attachments", new Blob(["tag,quantity\nFIT-202,2"]), "unsupported.csv");
  const callsBeforeFallback = calls;
  assert.equal((await request(u.id, "/project-intake", "POST", sheet)).data.ok, true);
  // Configured temperature is rejected once in each request by the CI model.
  assert.equal(calls, callsBeforeFallback + 6);
  assert.match(JSON.stringify(lastResponsesBody.input), /tag,quantity/);
  assert.ok(!JSON.stringify(lastResponsesBody.input).includes("base64,"));

  const advice = new FormData();
  advice.append("messages", JSON.stringify([{ role: "user", content: "دیتاشیت کالا" }]));
  advice.append("attachments", new Blob([new Uint8Array(samplePdf(lines))]), "quote.pdf");
  const suggestion = await request(u.id, "/product-advisor", "POST", advice);
  assert.equal(suggestion.data.ok, true);
  assert.ok(lastCaptureBody.input.some((entry: {content: unknown}) => Array.isArray(entry.content) &&
    entry.content.some(part => part.filename === "quote.pdf" &&
      part.file_data === "data:application/pdf;base64," + samplePdf(lines).toString("base64"))));
  const quoteFollowUp = { messages: [{ role: "user", content: "فشار چقدر است؟" }], documentId: suggestion.data.documentMemory.id };
  assert.equal((await request(u.id, "/product-advisor", "POST", quoteFollowUp)).data.ok, true);
  assert.match(JSON.stringify(lastResponsesBody.input), /Pressure Barg/);
  assert.ok(!JSON.stringify(lastResponsesBody.input).includes("base64,"));
  const beforeWrongAgent = calls;
  assert.equal((await request(u.id, "/product-advisor", "POST", { ...quoteFollowUp, documentId: doc.data.documentMemory.id })).data.ok, false);
  assert.equal(calls, beforeWrongAgent, "memory cannot cross agent boundaries");
  const scan = await reviewPdf("scan.pdf", []);
  assert.equal(scan.data.ok, true);
  assert.ok(lastCaptureBody.input.at(-1).content.some((part: { type: string; filename?: string }) =>
    part.type === "input_file" && part.filename === "scan.pdf"), "a PDF without extractable text still has the native path");

  await db.appSetting.update({ where: { id: "singleton" }, data: {
    data: JSON.stringify({ ...config, assistant: { ...config.assistant, timeoutSeconds: 5, temperature: null } }),
  } });
  invalidateSettingsCache();
  const beforeTimeout = calls;
  const timedOut = await reviewPdf("scan-timeout.pdf", []);
  assert.equal(timedOut.data.ok, false);
  assert.match(timedOut.data.error, /۵|5/);
  assert.match(timedOut.data.error, /تصویر واضح/);
  assert.equal(calls, beforeTimeout + 1, "a scan timeout does not cause another attempt without readable text");
  const callsBeforeTextRetry = calls;
  const recovered = await reviewPdf("readable-timeout.pdf", lines);
  assert.equal(recovered.data.ok, true);
  assert.equal(calls, callsBeforeTextRetry + 3, "one text retry recovers an otherwise stalled file before drafting");
  assert.match(JSON.stringify(lastResponsesBody.input), /Pressure Barg/);
  assert.ok(!JSON.stringify(lastResponsesBody.input).includes("base64,"));

  await db.appSetting.update({ where: { id: "singleton" }, data: { data: JSON.stringify(config) } });
  invalidateSettingsCache();
  const pilot=(await request(u.id,"/conversations","POST",{})).data.conversation.id;
  const unsupported = await request(u.id, `/conversations/${pilot}/messages`, "POST", {question:"فروش قطعی آذر شرکت در ERP چقدر بوده؟"});
  assert.equal(unsupported.data.ok, true);
  assert.ok(!lastResponsesBody.tools.some((x:any) => x.name === "answer_general_question"));
  assert.ok(!JSON.stringify(unsupported.data).includes("ungrounded-sales-marker-900"), "an ERP question cannot accept a general tool reply");
  const general=await request(u.id,`/conversations/${pilot}/messages`,"POST",{question:"سوال عمومی general-history-marker"});
  assert.ok(general.data.reply.startsWith("پاسخ عمومی آزمایشی"));
  assert.equal(lastResponsesBody.store,false);
  assert.equal(lastResponsesBody.max_output_tokens>0,true);
  assert.equal(lastResponsesBody.tools, undefined);
  assert.ok(!JSON.stringify(lastResponsesBody.input).includes("فروش قطعی آذر"));
  const multi=await request(u.id,`/conversations/${pilot}/messages`,"POST",{question:"گزارش انبار"});
  assert.equal(multi.data.ok,true);
  assert.ok(lastResponsesBody.input.some((x:any)=>x.type==="function_call_output"));
  assert.ok(lastResponsesBody.input.some((x:any)=>x.type==="reasoning"&&x.encrypted_content==="ci-reasoning"));
  assert.ok(JSON.stringify(lastResponsesBody.input).includes("general-history-marker"), "switching to ERP keeps conversational context");
  const categories = await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: "بیشترین درخواست از کدام دسته تجهیزات آمده؟" });
  assert.equal(categories.data.ok, true);
  assert.match(categories.data.reply, /تقاضا به تفکیک دستهٔ تجهیزات/);
  assert.deepEqual(categories.data.steps.map(({tool, ok}: {tool: string; ok: boolean}) => [tool, ok]), [
    ["management_metrics", false], ["product_demand", true],
  ]);
  const twoReports = await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: "دو گزارش مستقل از فاصله حمل تا ترخیص و علت باخت‌ها بده" });
  assert.equal(twoReports.data.ok, true);
  assert.match(twoReports.data.reports[0].measured, /از حمل تا ترخیص/);
  assert.match(twoReports.data.reply, /پروژه.*باخته/);
  assert.deepEqual(twoReports.data.steps.map(({tool}: {tool: string}) => tool), ["process_durations", "project_loss_reasons"]);
  const testCustomer = await db.customer.create({
    data: { companyName: "مشتری تست روابط", customerType: "حقوقی", industry: "فولاد آزمون", province: "استان آزمون" },
  });
  await db.customer.create({ data: { companyName: "مشتری بدون درخواست", customerType: "حقوقی", industry: "صنعت بدون درخواست" } });
  const testDate = new Date(Date.UTC(2026, 10, 23));
  const projectFixture = (code: string, ownerUserId: string) => db.project.create({
    data: { code, name: `پروژه ${code}`, ownerUserId, customerId: testCustomer.id, status: "جدید", creationDate: testDate },
  });
  const owned = await projectFixture("CI-RELATED-1", u.id);
  const other = await projectFixture("CI-RELATED-2", v.id);
  const unused = await projectFixture("CI-NO-SERVICE", u.id);
  await db.project.updateMany({ where: { id: { in: [owned.id, other.id] } }, data: {
    communicationMethod: "تلفن آزمون", marketingChannel: "وب‌سایت آزمون",
  } });
  await db.project.update({ where: { id: unused.id }, data: {
    communicationMethod: "ایمیل آزمون", marketingChannel: "معرفی آزمون",
  } });
  const callsBeforeDirect = calls;
  const contactRanking = await request(writer.id, reportPath, "POST", { question: "پرتکرارترین مسیر ارتباطی چی بوده؟" });
  assert.equal(calls, callsBeforeDirect, "a complete frequency question runs without a second interpretation");
  assert.match(contactRanking.data.reply, /روش ارتباط اصلی/);
  assert.match(contactRanking.data.reply, /تلفن آزمون با ۲/);
  assert.doesNotMatch(contactRanking.data.reply, /وب‌سایت آزمون/);
  const requesterIndustry = await request(writer.id, reportPath, "POST", { question: "مشتریانی که درخواست دادن از چه صنایعی بودن؟" });
  assert.equal(calls, callsBeforeDirect, "a complete requester breakdown uses the registered relationship directly");
  assert.equal(requesterIndustry.data.steps[0].ok, true);
  assert.deepEqual(JSON.parse(requesterIndustry.data.steps[0].arguments), {
    metric: "requesting_customers", groupBy: "customer_industry", additionalGroups: [],
  });
  assert.match(requesterIndustry.data.reply, /فولاد آزمون\s*\|\s*۱\s*\|\s*۱/);
  assert.doesNotMatch(requesterIndustry.data.reply, /صنعت بدون درخواست/);
  const requestsByProvince = await request(writer.id, reportPath, "POST", { question: "تعداد درخواست‌ها به تفکیک استان مشتری" });
  assert.equal(requestsByProvince.data.steps[0].ok, true);
  assert.match(requestsByProvince.data.reply, /استان آزمون\s*\|\s*۳\s*\|\s*۳/);
  const combinedRanking = await request(writer.id, reportPath, "POST", {
    question: "در آذر پروژه‌ها را به تفکیک روش ارتباط اصلی و کانال بازاریابی بده CI-report-dimension",
  });
  assert.match(combinedRanking.data.reply, /روش ارتباط اصلی/);
  assert.match(combinedRanking.data.reply, /کانال بازاریابی/);
  assert.match(combinedRanking.data.reply, /ایمیل آزمون/);
  assert.match(combinedRanking.data.reply, /وب‌سایت آزمون/);
  assert.deepEqual(JSON.parse(combinedRanking.data.steps[0].arguments), {
    metric: "project_registrations", groupBy: "communication_method", fromDate: "1405/09/01", toDate: "1405/09/30",
    additionalGroups: ["channel"],
  });
  const advisorProject = await projectFixture("CI-QUOTE-AGENT", u.id);
  const actorQuote = (await findAuthUser(u.id))!;
  await updateProject(advisorProject.id, {
    items: [{ name: "TX", tagNumber: "PT-12", quantity: 2, requirement: {
      specs: "Body: SS316L", issues: ["اتصال"], sources: [{ field: "Body", file: "request.pdf", location: "ص ۱" }],
    } }],
    intakeHistory: { revision: 0, messages: [{ question: "CI-private-intake", reply: "TX" }] },
  }, actorQuote, "1405/09/03");
  const originalNeed = await db.projectItem.findFirstOrThrow({ where: { projectId: advisorProject.id } });
  assert.ok(originalNeed.requestKey);
  assert.equal((await request(u.id, "/project-intake/" + advisorProject.id)).data.messages[0].question, "CI-private-intake");
  assert.deepEqual((await request(v.id, "/project-intake/" + advisorProject.id)).data.messages, []);
  const scanFolder = path.join(UPLOADS_DIR, "projects");
  await mkdir(scanFolder, { recursive: true });
  const scanFilename = `${randomUUID()}.pdf`;
  const scanPath = path.join(scanFolder, scanFilename);
  orderUploadFixturePaths.push(scanPath, `${scanPath}.upload-info.json`);
  await writeFile(scanPath, samplePdf([]), { flag: "wx" });
  await saveUploadInfo(scanPath, u.id, "customer-scan.pdf");
  await db.project.update({ where: { id: advisorProject.id }, data: {
    description: "CI-project-only-marker-5371",
    attachments: JSON.stringify([{ url: `/uploads/projects/${scanFilename}`, name: "customer-scan.pdf" }]),
  } });
  const draftId = "d-" + "a".repeat(32);
  const anotherDraft = "d-" + "b".repeat(32);
  const scopedAdvice = new FormData();
  scopedAdvice.append("messages", JSON.stringify({ projectId: advisorProject.id, draftId, targetKey: "test-row-1",
    messages: [{ role: "assistant", content: "untrusted-history-marker" }, { role: "user", content: "کد سفارش و مغایرت را پیشنهاد کن" }] }));
  scopedAdvice.append("attachments", new Blob([new Uint8Array(samplePdf(lines))]), "scoped-quote.pdf");
  const scopedAnswer = await request(u.id, "/product-advisor", "POST", scopedAdvice);
  assert.equal(scopedAnswer.data.ok, true);
  assert.equal(scopedAnswer.data.targetKey, "test-row-1");
  const suggested = scopedAnswer.data.items[0];
  assert.equal(suggested.orderCode, "TX-316-2F");
  assert.equal(suggested.sku, undefined, "an external ordering code cannot impersonate a stock SKU");
  assert.equal(suggested.deviations[0].requested, "SS316L");
  assert.match(JSON.stringify(lastResponsesBody.input), /CI-project-only-marker-5371/);
  assert.doesNotMatch(JSON.stringify(lastResponsesBody.input), /untrusted-history-marker/);
  const scanLabel = "مدرک درخواست پروژه: customer-scan.pdf";
  assert.equal(originalFilesSeen.get(scanLabel), 1, "the model gets the original scanned PDF");
  const draftPath = `/product-advisor/session?projectId=${advisorProject.id}&draftId=${draftId}`;
  const restoredAdvisor = await request(u.id, draftPath);
  assert.equal(restoredAdvisor.status, 200);
  assert.equal(restoredAdvisor.data.turns.length, 2);
  assert.equal(restoredAdvisor.data.turns[1].items[0].sources[0].location, "ص ۲");
  assert.deepEqual(restoredAdvisor.data.documents, ["scoped-quote.pdf"]);
  assert.deepEqual((await request(v.id, draftPath)).data.turns, []);
  assert.deepEqual((await request(u.id, draftPath.replace(draftId, anotherDraft))).data.turns, []);
  assert.equal((await request(noProjects.id, draftPath)).status, 403);
  const scopedFollowup = await request(u.id, "/product-advisor", "POST", {
    projectId: advisorProject.id, draftId, messages: [{ role: "user", content: "فشار چقدر است؟" }],
  });
  assert.equal(scopedFollowup.data.ok, true);
  assert.match(JSON.stringify(lastResponsesBody.input), /Pressure Barg/);
  assert.equal(originalFilesSeen.get(scanLabel), 1, "follow-up reuses the extracted project file");
  assert.doesNotMatch(JSON.stringify(lastResponsesBody.input), /base64,/);

  const reviewDraft = "d-" + "c".repeat(32);
  const compareRequest = (marker: string) => request(u.id, "/product-advisor", "POST", {
    projectId: advisorProject.id, draftId: reviewDraft,
    form: JSON.stringify({ rows: [{ requestKey: originalNeed.requestKey, quantity: 3, specs: "Body: SS304" }] }),
    messages: [{ role: "user", content: `آیا پیش‌فاکتور با درخواست مشتری تطابق دارد؟ ${marker}` }],
  });
  const captureCount = originalFilesSeen.get(scanLabel) ?? 0;
  const recoveredAnswer = await compareRequest("CI-answer-recovery");
  assert.equal(recoveredAnswer.data.ok, true);
  assert.match(recoveredAnswer.data.reply, /جنس بدنه/);
  const recordedReview = await compareRequest("CI-answer-stays-incomplete");
  assert.equal(recordedReview.data.ok, true);
  assert.match(recordedReview.data.reply, /بررسی اولیه از داده‌های ثبت‌شده/);
  assert.match(recordedReview.data.reply, /تعداد درخواست 2 و تعداد پیش‌فاکتور 3/);
  assert.match(recordedReview.data.reply, /SS316L.*SS304/);
  assert.doesNotMatch(recordedReview.data.reply, /CI-incomplete-output-discarded/);
  const providerFailed = await compareRequest("CI-answer-provider-failed");
  assert.equal(providerFailed.data.ok, true);
  assert.match(providerFailed.data.reply, /بررسی اولیه از داده‌های ثبت‌شده/);
  assert.deepEqual(quoteAttempts.map(attempt => attempt.effort), [undefined, "low", undefined, "low", undefined]);
  assert.equal(new Set(quoteAttempts.map(attempt => attempt.cap)).size, 1, "the configured output cap stays in force");
  assert.equal(originalFilesSeen.get(scanLabel), captureCount + 1, "the retry and follow-up do not resend the original PDF");

  const legacyProject = await projectFixture("CI-LEGACY-QUOTE", u.id);
  const legacyAttachments = [];
  for (const [name, content] of [
    ["older-request.pdf", samplePdf(["CI-legacy-PDF-pressure 10 bar"])],
    ["older-scan.pdf", samplePdf([])],
  ] as const) {
    const filename = `${randomUUID()}.pdf`;
    const file = path.join(scanFolder, filename);
    orderUploadFixturePaths.push(file, `${file}.upload-info.json`);
    await writeFile(file, content, { flag: "wx" });
    await saveUploadInfo(file, u.id, name);
    legacyAttachments.push({ url: `/uploads/projects/${filename}`, name });
  }
  await db.project.update({ where: { id: legacyProject.id }, data: {
    description: "CI-legacy-recorded-request", attachments: JSON.stringify(legacyAttachments),
  } });
  const legacyResponse = await fetch(`http://127.0.0.1:${a.port}/api/proformas`, { method: "POST",
    headers: { "x-ci-user": u.id, "content-type": "application/json" },
    body: JSON.stringify({
      proformaNumber: "CI-LEGACY-TECH", proformaType: "TECHNICAL", projectId: legacyProject.id,
      customerId: testCustomer.id, issueDate: "1405/09/03",
      items: [{ productName: "Pressure gauge", techSpecs: "CI-legacy-quote-specs 10 bar" }],
    }),
  });
  assert.equal(legacyResponse.status, 201);
  const legacyQuote = (await legacyResponse.json() as { proforma: { id: string } }).proforma;
  assert.equal(await db.projectIntakeHistory.count({ where: { projectId: legacyProject.id } }), 0);
  const legacyQuestion = {
    projectId: legacyProject.id, quoteId: legacyQuote.id, form: JSON.stringify({ rows: [{ specs: "CI-legacy-quote-specs 10 bar" }] }),
    messages: [{ role: "user", content: "آیا این پیش‌فاکتور با درخواست مشتری تطابق دارد؟ CI-legacy-quote-match" }],
  };
  const legacyAnswer = await request(u.id, "/product-advisor", "POST", legacyQuestion);
  assert.equal(legacyAnswer.data.ok, true);
  assert.match(legacyAnswer.data.reply, /بازه فشار/);
  const legacyLabel = "مدرک درخواست پروژه: older-request.pdf";
  assert.equal(originalFilesSeen.get(legacyLabel), 1);
  assert.deepEqual(legacyAnswer.data.attachments.slice(-2).map((file: {read: boolean}) => file.read), [true, false]);
  const legacyHistory = await request(u.id, `/product-advisor/session?projectId=${legacyProject.id}&quoteId=${legacyQuote.id}`);
  assert.deepEqual(legacyHistory.data.turns[1].attachments, legacyAnswer.data.attachments);
  assert.equal((await request(u.id, "/product-advisor", "POST", legacyQuestion)).data.ok, true);
  assert.equal(originalFilesSeen.get(legacyLabel), 1, "follow-up reuses the text fallback");

  const uploadRequestText = async (name: string, content: string) => {
    const filename = `${randomUUID()}.txt`;
    const file = path.join(scanFolder, filename);
    orderUploadFixturePaths.push(file, `${file}.upload-info.json`);
    await writeFile(file, content, { flag: "wx" });
    await saveUploadInfo(file, u.id, name);
    return { name, url: `/uploads/projects/${filename}` };
  };
  for (let index = 0; index < 7; index++) {
    legacyAttachments.push(await uploadRequestText(`request-${index}.txt`, `CI-request-file-${index}`));
  }
  const manualRequest = await uploadRequestText("request-manual.txt", "CI-manual-request-document");
  const activityAttachment = await uploadRequestText("request-activity.txt", "CI-linked-activity-document");
  const laterAttachment = await uploadRequestText("supplier-order.txt", "CI-post-quote-private-document");
  await db.project.update({ where: { id: legacyProject.id }, data: {
    attachments: JSON.stringify(legacyAttachments),
    manualDocuments: JSON.stringify([
      { ...manualRequest, folderName: "درخواست مشتری و استعلام اولیه" },
      { ...laterAttachment, folderName: "سفارشات خرید تامین‌کنندگان" },
    ]),
  } });
  const requestGroup = await db.projectCategoryGroup.create({ data: {
    projectId: legacyProject.id, categoryId: randomUUID(), categoryName: "بررسي درخواست",
  } });
  const orderGroup = await db.projectCategoryGroup.create({ data: {
    projectId: legacyProject.id, categoryId: randomUUID(), categoryName: "سفارشات خرید تامین‌کنندگان",
  } });
  await db.projectActivity.createMany({ data: [
    { groupId: requestGroup.id, text: "CI-request-review-note", attachments: JSON.stringify([activityAttachment, legacyAttachments[0]]) },
    { groupId: orderGroup.id, text: "CI-post-quote-private-note", attachmentUrl: laterAttachment.url },
  ] });
  const completeReview = await request(u.id, "/product-advisor", "POST", {
    ...legacyQuestion, messages: [{ role: "user", content: "همهٔ منابع مرحله بررسی درخواست را بخوان CI-request-review-all" }],
  });
  assert.equal(completeReview.data.ok, true);
  assert.match(completeReview.data.reply, /مدرک تکمیلی/);
  assert.ok(completeReview.data.attachments.some((file: {name: string}) => file.name.endsWith("request-activity.txt")));
  assert.equal(originalFilesSeen.get("مدرک درخواست پروژه: supplier-order.txt"), undefined);

  const libraryDraft = "d-" + "e".repeat(32);
  const libraryQuery = "draftId=" + libraryDraft;
  const libraryPath = "/product-advisor/session?" + libraryQuery;
  const libraryUpload = async (n: number) => {
    const form = new FormData();
    form.append("attachments", new Blob([n === 1 ? "CI-library-original-pressure-16" : "CI-library-document " + n]), `library-file-${n}.txt`);
    return request(u.id, "/product-advisor/files?" + libraryQuery, "POST", form);
  };
  for (let n = 1; n <= 21; n++) {
    const uploaded = await libraryUpload(n);
    assert.equal(uploaded.status, 200);
    assert.equal(uploaded.data.documents.length, n);
  }
  assert.equal((await libraryUpload(1)).data.documents.length, 21, "retrying a completed upload does not duplicate it");
  assert.equal(originalFilesSeen.get("library-file-1.txt"), 1);
  const scope = { userId: u.id, accessEpoch: actorQuote.sessionEpoch!, projectId: "", quoteKey: libraryDraft };
  const librarySession = await db.proformaAdvisorSession.findFirstOrThrow({ where: scope });
  const libraryState = JSON.parse(librarySession.state);
  const storedPaths = libraryState.documents.map((doc: { originalId: string }) => path.join(UPLOADS_DIR, ".advisor-library", doc.originalId));
  orderUploadFixturePaths.push(...storedPaths);
  libraryState.turns = [
    { role: "user", content: "CI-library-old-context مشخصات یکی از اقلام" },
    ...Array.from({ length: 28 }, (_, index) => ({ role: index % 2 ? "user" : "assistant", content: "پیام واسط " + index })),
  ];
  await db.proformaAdvisorSession.updateMany({ where: scope, data: { state: JSON.stringify(libraryState) } });
  assert.deepEqual((await request(v.id, libraryPath)).data.documents, [], "the other account cannot see the private archive");
  assert.equal((await request(u.id, libraryPath)).data.documents.length, 21);
  const archived = await request(u.id, "/product-advisor", "POST", {
    draftId: libraryDraft, messages: [{ role: "user", content: "فشار فایل اول و پیام قدیمی را بخوان CI-library-follow-up" }],
  });
  assert.equal(archived.data.ok, true);
  assert.match(archived.data.reply, /۱۶ بار/);
  assert.equal(originalFilesSeen.get("library-file-1.txt"), 2, "server rereads the original without a client re-upload");
  assert.equal((await request(u.id, libraryPath, "DELETE")).status, 200);
  await assert.rejects(() => readFile(storedPaths[0]), { code: "ENOENT" });

  const pricingUser = await db.user.create({ data: {
    username: "ai-pricing-" + randomUUID(), fullName: "CI fixture", passwordHash: hash,
    permissions: JSON.stringify({ assistant: true, costs: true }),
  } });
  const priceQuestion = {
    projectId: advisorProject.id, draftId: anotherDraft, targetKey: "test-row-2",
    messages: [{ role: "user", content: "با حاشیه سود ۲۰ درصد قیمت بده" }],
  };
  assert.equal((await request(u.id, "/product-advisor", "POST", priceQuestion)).data.margin, undefined);
  const priceAdvice = await request(pricingUser.id, "/product-advisor", "POST", priceQuestion);
  assert.equal(priceAdvice.data.ok, true);
  assert.equal(priceAdvice.data.margin, 20);
  assert.equal(priceAdvice.data.targetKey, "test-row-2");
  assert.equal((await request(pricingUser.id, draftPath.replace(draftId, anotherDraft))).data.turns[1].margin, 20);

  const itemPatch = advisorTechnicalPatch({ productName: "پیش‌نویس ردیف" }, suggested);
  assert.ok(!("error" in itemPatch));
  const quoteResult = await fetch(`http://127.0.0.1:${a.port}/api/proformas`, { method: "POST",
    headers: { "x-ci-user": u.id, "content-type": "application/json" },
    body: JSON.stringify({
      proformaNumber: "CI-ADVISOR-TECH", proformaType: "TECHNICAL", projectId: advisorProject.id,
      customerId: testCustomer.id, issueDate: "1405/09/03", advisorDraftId: draftId,
      items: [{ productName: "پیش‌نویس ردیف", ...itemPatch.patch, requestKey: originalNeed.requestKey, advisorRowKey: "test-row-1" }],
    }),
  });
  assert.equal(quoteResult.status, 201);
  const savedQuote = (await quoteResult.json() as { proforma: { id: string } }).proforma;
  const savedLine = await db.proformaItem.findFirstOrThrow({ where: { proformaId: savedQuote.id } });
  assert.equal(savedLine.productCode, "TX-316-2F");
  assert.match(savedLine.techSpecs ?? "", /Body: SS316/);
  assert.equal(savedLine.deviationRequested, "SS316L");
  assert.equal(savedLine.tagNumber, "PT-12");
  assert.equal(Number(savedLine.quantity), 2);
  const savedPath = `/product-advisor/session?projectId=${advisorProject.id}&quoteId=${savedQuote.id}`;
  const savedSession = await request(u.id, savedPath);
  assert.equal(savedSession.status, 200);
  assert.equal(savedSession.data.turns[1].items[0].orderCode, "TX-316-2F");
  assert.equal(savedSession.data.turns[1].targetKey, savedLine.advisorRowKey);
  const quoteEdit = await fetch(`http://127.0.0.1:${a.port}/api/proformas/${savedQuote.id}`, { method: "PUT",
    headers: { "x-ci-user": u.id, "content-type": "application/json" },
    body: JSON.stringify({ items: [
      { productName: "یک ردیف جدید" },
      { id: savedLine.id, productName: savedLine.productName, requestKey: originalNeed.requestKey, ...itemPatch.patch },
    ] }),
  });
  assert.equal(quoteEdit.status, 200);
  const movedLine = await db.proformaItem.findFirstOrThrow({ where: { proformaId: savedQuote.id, lineNo: 2 } });
  assert.notEqual(movedLine.id, savedLine.id);
  assert.equal(movedLine.advisorRowKey, savedSession.data.turns[1].targetKey);
  assert.deepEqual(savedSession.data.documents, ["scoped-quote.pdf"]);
  assert.deepEqual((await request(u.id, draftPath)).data.turns, []);
  assert.equal((await request(u.id, savedPath.replace(advisorProject.id, other.id))).status, 403);
  assert.equal((await request(u.id, savedPath, "DELETE")).status, 200);
  assert.deepEqual((await request(u.id, savedPath)).data.documents, []);

  await db.afterSalesService.createMany({ data: [
    { projectId: owned.id, itemName: "بازدید الف", status: "در حال بررسی", requestDate: testDate },
    { projectId: owned.id, itemName: "بازدید ب", status: "تکمیل شده", requestDate: testDate },
    { projectId: other.id, itemName: "بازدید پ", status: "تحویل داده شده", requestDate: testDate },
  ] });
  const suppliers = await Promise.all(["تأمین‌کننده الف", "تأمین‌کننده ب"].map(name => db.supplier.create({ data: { name } })));
  const dataPath = "/handoff/" + advisorProject.id;
  const projectInfo = await request(pricingUser.id, dataPath);
  assert.equal(projectInfo.data.needs[0].requirement.specs, "Body: SS316L");
  assert.equal(projectInfo.data.needs[0].tagNumber, "PT-12");
  const chosenLine = projectInfo.data.lines.find((line: {requestKey: string}) => line.requestKey === originalNeed.requestKey);
  assert.equal(chosenLine.decision.orderCode, "TX-316-2F");
  assert.equal(chosenLine.decision.sources[0].location, "ص ۲");
  assert.equal((await request(noProjects.id, dataPath)).status, 403);
  await createInquiry({ supplierId: suppliers[0].id, projectId: advisorProject.id, creationDate: "1405/09/03",
    discountPercent: 10, items: [{ name: "TX", priceForeign: 100, quantity: 2, currency: "دلار",
      validUntilJalali: "1405/10/03", quoteKey: chosenLine.quoteKey, quoteLineKey: chosenLine.quoteLineKey,
      requestKey: originalNeed.requestKey, partNumber: chosenLine.partNumber }],
  }, actorQuote, "1405/09/03");
  const supplierPrice = (await request(pricingUser.id, dataPath)).data.offers[0];
  assert.equal(supplierPrice.price, 90);
  assert.equal(supplierPrice.quoteLineKey, movedLine.advisorRowKey);
  assert.equal(supplierPrice.validUntil, "1405/10/03");
  assert.deepEqual((await request(u.id, dataPath)).data.offers, []);
  const group = await db.projectCategoryGroup.create({ data: {
    projectId: advisorProject.id, categoryName: "پیگیری", categoryId: randomUUID(),
  } });
  await db.projectActivity.createMany({ data: [
    { groupId: group.id, text: "CI-COMMENT-before", createdAt: new Date("2026-01-01T12:00:00Z") },
    { groupId: group.id, text: "CI-COMMENT-after", createdAt: new Date("2026-12-01T12:00:00Z") },
  ] });
  const comment = await request(writer.id, reportPath, "POST", {question:"در پروژه CI-QUOTE-AGENT بعد از پیش فاکتور اول چه کامنتی داشتیم؟"});
  assert.equal(comment.data.reply, "CI-COMMENT-after");
  const shippingActor = { id: u.id, permissions: { costs: true, purchaseOrders: true } };
  const authorizedReader = { id: v.id, permissions: { costs: true, purchaseOrders: true } };
  const withoutCosts = { id: u.id, permissions: { costs: false, purchaseOrders: true } };
  const folder = path.join(UPLOADS_DIR, PURCHASE_ORDER_DOCUMENT_FOLDER);
  await mkdir(folder, { recursive: true });
  const attachments = [];
  for (const [name, description] of [["packing.pdf", "پکینگ لیست"], ["payment.pdf", "رسید حواله"]]) {
    const filename = `${randomUUID()}.pdf`;
    const file = path.join(folder, filename);
    orderUploadFixturePaths.push(file, `${file}.upload-info.json`);
    await writeFile(file, samplePdf([name]), { flag: "wx" });
    await saveUploadInfo(file, shippingActor.id, name);
    attachments.push({ url: `/uploads/${PURCHASE_ORDER_DOCUMENT_FOLDER}/${filename}`, name, size: "1 KB", description });
  }
  assert.ok(await accessibleUpload(attachments[0].url, shippingActor));
  assert.equal(await accessibleUpload(attachments[0].url, authorizedReader), null);
  const shippingOrder = await createPurchaseOrder({
    poNumber: "CI-SHIPPING-FILES", status: "پیش‌نویس", supplierId: suppliers[0].id,
    projectId: owned.id, orderDate: "1405/09/02", documents: attachments,
  }, shippingActor, "1405/09/20");
  assert.ok(shippingOrder);
  const orderDetail = await getPurchaseOrder(shippingOrder.id, shippingActor);
  assert.deepEqual(JSON.parse(orderDetail?.documents ?? "[]"), attachments);
  assert.ok(await accessibleUpload(attachments[0].url, authorizedReader));
  assert.equal(await accessibleUpload(attachments[1].url, withoutCosts), null);
  assert.equal((await getPurchaseOrder(shippingOrder.id, withoutCosts))?.documents, null);
  const archive = async (projectId: string, user = shippingActor) =>
    (await listProjectDocuments(projectId, user))["سفارشات خرید تامین‌کنندگان"].filter(doc => doc.type === "purchaseOrderDocument");
  assert.deepEqual((await archive(owned.id)).map(doc => doc.url), attachments.map(doc => doc.url));
  assert.equal((await archive(owned.id, withoutCosts)).length, 0);
  await updatePurchaseOrder(shippingOrder.id, { projectId: other.id }, shippingActor, "1405/09/20");
  assert.equal((await archive(owned.id)).length, 0);
  assert.equal((await archive(other.id)).length, 2);
  await updatePurchaseOrder(shippingOrder.id, { documents: [attachments[0]] }, shippingActor, "1405/09/20");
  assert.equal((await archive(other.id)).length, 1);
  assert.equal(await accessibleUpload(attachments[1].url, authorizedReader), null);
  await db.supplierInquiry.createMany({ data: [
    { supplierId: suppliers[0].id, projectId: owned.id, isWinner: true, creationDate: testDate, winnerDate: testDate },
    { supplierId: suppliers[0].id, projectId: other.id, isWinner: true, creationDate: testDate, winnerDate: testDate },
    { supplierId: suppliers[1].id, projectId: unused.id, isWinner: true, creationDate: testDate, winnerDate: testDate },
    { supplierId: suppliers[1].id, projectId: owned.id, creationDate: testDate },
  ] });

  const wins = await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: "کدام تأمین‌کننده بیشترین تعداد استعلام برنده را دارد؟" });
  assert.match(wins.data.reply, /بیشترین تعداد \*\*۲ استعلام\*\*.*تأمین‌کننده الف/);
  assert.deepEqual(wins.data.steps.map(({tool}: {tool: string}) => tool), ["clarify_erp_question", "related_erp_records"]);
  const services = await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: "کدام پروژه ها خدمات پس از فروش داشتن؟" });
  assert.match(services.data.reply, /CI-RELATED-1/);
  assert.match(services.data.reply, /CI-RELATED-2/);
  assert.match(services.data.reply, /۳ پرونده.*۲ پروژه/);
  assert.ok(!services.data.reply.includes("CI-NO-SERVICE"));
  assert.deepEqual(services.data.steps.map(({tool}: {tool: string}) => tool), ["search_projects", "related_erp_records"]);
  const limitedUser = { id: u.id, permissions: { projects: false, packagingDelivery: true, suppliers: false } };
  const scopedServices = await readRelatedRecords({ dataset: "after_sales", groupBy: "project", state: "closed" }, limitedUser);
  assert.ok(!("error" in scopedServices));
  assert.deepEqual(scopedServices.rows.map(row => [row.code, row.count]), [[owned.code, 1]]);
  const byStatus = await readRelatedRecords({ dataset: "after_sales", groupBy: "status", projectCode: owned.code }, limitedUser);
  assert.ok(!("error" in byStatus));
  assert.equal(byStatus.total, 2);
  assert.equal(byStatus.rows.length, 2);
  assert.ok("error" in await readRelatedRecords({ dataset: "supplier_inquiry", groupBy: "supplier" }, limitedUser));
  await db.exchangeRate.upsert({
    where: { currency: "USD" },
    create: { currency: "USD", name: "دلار", rateToRial: 155, source: "TGJU" },
    update: { rateToRial: 155, source: "TGJU" },
  });
  await db.exchangeRate.upsert({
    where: { currency: "AED" },
    create: { currency: "AED", name: "درهم", rateToRial: 50, source: "ALANCHAND" },
    update: { rateToRial: 50, source: "ALANCHAND" },
  });
  const extraCost = { id: "insurance-1", label: "بیمه", currency: "درهم", amount: 20, rate: 40 };
  const costEntry = await createPurchaseOrder({
    poNumber: "CI-COST-ENTRY", supplierId: suppliers[0].id, status: "پیش‌نویس", orderDate: "1405/09/02",
    currency: "دلار", exchangeRate: 150, remittanceFeeForeign: 2, customsDutyRial: 400, domesticShippingRial: 200,
    shippingCurrency: "درهم", shippingExchangeRate: 42, shippingCostForeign: 10,
    items: [{ productName: "کالای آزمایشی", quantity: 1, unitPriceForeign: 100 }],
    additionalCosts: [extraCost],
  }, shippingActor, "1405/09/20");
  assert.ok(costEntry);
  const firstCost = await getPurchaseOrder(costEntry.id, shippingActor);
  assert.equal(Number(firstCost?.landedCostRial), 17120);
  const initialRates = JSON.parse(firstCost?.marketRateSnapshots ?? "{}");
  assert.equal(initialRates.exchange.rate, 155);
  assert.equal(initialRates.domestic.currency, "USD");
  assert.equal(initialRates.freight.rate, 50);
  assert.equal(initialRates.freight.source, "ALANCHAND");
  assert.equal(initialRates["additional-insurance-1"].rate, 50);
  await db.exchangeRate.update({ where: { currency: "USD" }, data: { rateToRial: 170 } });
  await updatePurchaseOrder(costEntry.id, { notes: "ثبت یادداشت" }, shippingActor, "1405/09/20");
  assert.deepEqual(JSON.parse((await getPurchaseOrder(costEntry.id, shippingActor))?.marketRateSnapshots ?? "{}"), initialRates);
  await updatePurchaseOrder(costEntry.id, { domesticShippingRial: 250, additionalCosts: [] }, shippingActor, "1405/09/20");
  const changedCost = await getPurchaseOrder(costEntry.id, shippingActor);
  const nextRates = JSON.parse(changedCost?.marketRateSnapshots ?? "{}");
  assert.equal(Number(changedCost?.landedCostRial), 16370);
  assert.deepEqual(nextRates.exchange, initialRates.exchange);
  assert.equal(nextRates.domestic.rate, 170);
  assert.equal(nextRates["additional-insurance-1"], undefined);
  const redactedCost = await getPurchaseOrder(costEntry.id, withoutCosts);
  assert.equal(redactedCost?.marketRateSnapshots, null);
  assert.equal(redactedCost?.domesticShippingRial, null);
  assert.equal(redactedCost?.additionalCosts, null);
  const costUser = await db.user.create({ data: {
    username: "ai-ci-cost-" + randomUUID(), fullName: "CI cost fixture", passwordHash: hash,
    permissions: JSON.stringify({ assistant: true, purchaseOrders: true, costs: true }),
  } });
  await db.purchaseOrder.createMany({ data: [
    { poNumber: "CI-COST-1", goodsReadyDate: testDate, shipmentDate: new Date("2026-12-04T00:00:00Z"), supplierId: suppliers[0].id, projectId: owned.id,
      orderDate: testDate, status: "ترخیص گمرک", currency: "دلار", exchangeRate: 100, totalForeignAmount: 100,
      customsDutyRial: 1000, remittanceFeeRial: 500, shippingCostForeign: 10, shippingCurrency: "درهم", shippingExchangeRate: 25 },
    { poNumber: "CI-COST-2", supplierId: suppliers[1].id, projectId: other.id,
      orderDate: testDate, status: "ترخیص گمرک", currency: "یورو", exchangeRate: 100, totalForeignAmount: 300, customsDutyRial: 1500 },
    { poNumber: "CI-COST-DRAFT", supplierId: suppliers[1].id,
      orderDate: testDate, status: "پیش‌نویس", exchangeRate: 100, totalForeignAmount: 50, customsDutyRial: 9000 },
  ] });
  const history = await projectHistory.run({ project: owned.code, section: "orders" }, { user: actorQuote, todayJalali: "1405/09/03" }) as any;
  const po = history.orders.find((row: any) => row.number === "CI-COST-1");
  assert.ok(po.goodsReady && po.shipped && po.goodsReady !== po.shipped);
  const ready = await request(writer.id, reportPath, "POST", {question:"سفارش پروژه CI-RELATED-1 چه زمانی آماده حمل شد؟ CI-READY-DATE"});
  assert.equal(ready.data.reply, po.goodsReady);
  const costChat = (await request(costUser.id, "/conversations", "POST", {})).data.conversation.id;
  const customsQuestion = "هزینه ترخیص کالا چند درصد از ارزش کالا رو شامل میشه";
  const customs = await request(costUser.id, `/conversations/${costChat}/reports`, "POST", { question: customsQuestion });
  assert.match(customs.data.reply, /هزینهٔ ترخیص گمرک/);
  assert.match(customs.data.reply, /۷٫۵٪.*۶٫۲۵٪/);
  assert.deepEqual(customs.data.steps.map(({tool}: {tool: string}) => tool), ["clarify_erp_question", "purchase_cost_analysis"]);
  assert.deepEqual(JSON.parse(customs.data.steps.at(-1).arguments), { component: "customs", basis: "goods" });
  const breakdown = await request(costUser.id, `/conversations/${costChat}/reports`, "POST", { question: "ترکیب هزینه‌های جانبی از بهای تمام‌شده هر تأمین‌کننده" });
  assert.match(breakdown.data.reply, /هزینهٔ حمل و باربری/);
  assert.match(breakdown.data.reply, /تأمین‌کننده الف/);
  assert.match(breakdown.data.reply, /تأمین‌کننده ب/);
  assert.match(breakdown.data.reply, /۲۵۰ ریال/);
  const deniedCost = await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: customsQuestion });
  assert.match(deniedCost.data.reply, /دسترسی سفارش خرید و مشاهدهٔ هزینه‌ها/);
  assert.ok(!deniedCost.data.reply.includes("۶٫۲۵٪"));
  const direct=new FormData();
  const datasheet = samplePdf([
    "Tag: 200-FIT-202",
    "Temperature, deg C [min / normal / max]: 5 / 25 / 50",
    "Pressure, barg [min / normal / max]: 1 / 3 / 6",
  ]);
  direct.append("question","این PDF را بخوان");
  direct.append("attachments",new Blob([new Uint8Array(datasheet)],{type:"application/pdf"}),"synthetic.pdf");
  assert.equal((await request(u.id,`/conversations/${pilot}/messages`,"POST",direct)).data.ok,true);
  assert.ok(lastResponsesBody.input.at(-1).content.some((x:any)=>x.type==="input_file"&&x.filename==="synthetic.pdf"&&x.file_data.startsWith("data:application/pdf;base64,")));
  assert.equal(lastResponsesBody.tools,undefined);
  assert.equal((await request(u.id, `/conversations/${pilot}`)).data.documents[0].read, true);
  await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: "فشار و دما چقدر است؟" });
  const extractedParts = lastResponsesBody.input.at(-1).content;
  const extracted = JSON.parse(extractedParts[1].text).extractedText;
  assert.match(extracted, /صفحه 1/);
  assert.match(extracted, /Temperature.*5 \/ 25 \/ 50/);
  assert.match(extracted, /Pressure.*1 \/ 3 \/ 6/);
  assert.ok(!extractedParts.some((part: {type: string}) => part.type === "input_file"));
  const erpAfterPdf = await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: "گزارش انبار" });
  assert.equal(erpAfterPdf.data.ok, true);
  assert.ok(lastResponsesBody.tools, "ERP remains available in a chat with an active document");
  assert.ok(!JSON.stringify(lastResponsesBody.input).includes("base64,"));
  const generalAfterPdf = await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: "general-history-marker توضیح عمومی" });
  assert.match(generalAfterPdf.data.reply, /پاسخ عمومی آزمایشی/);
  assert.equal(lastResponsesBody.tools, undefined);
  assert.ok(!JSON.stringify(lastResponsesBody.input).includes("200-FIT-202"));
  const textSource = new FormData();
  textSource.append("question", "سند جدید");
  textSource.append("attachments", new Blob(["pressure-barg-1-3-6"]), "pressure.txt");
  assert.equal((await request(u.id, `/conversations/${pilot}/messages`, "POST", textSource)).data.ok, true);
  const mixed = await request(u.id, `/conversations/${pilot}/messages`, "POST", { question: "سند و ERP را بررسی کن" });
  assert.equal(mixed.data.ok, true);
  assert.ok(JSON.stringify(lastResponsesBody.input).includes("pressure-barg-1-3-6"), "mixed turn reads the active source");
  assert.ok(lastResponsesBody.input.some((item: {type: string}) => item.type === "function_call_output"));
  assert.match(mixed.data.reply, /یادداشت خواندن سند/);
  assert.match(mixed.data.reports[0].measured, /آماده‌سازی کالا/);
  assert.ok(!JSON.stringify((await request(u.id,`/conversations/${pilot}`)).data).includes("base64,"));
  assert.equal((await request(denied.id,`/conversations/${pilot}/messages`,"POST",{question:"read"})).status,403);
  await db.appSetting.update({where:{id:"singleton"},data:{data:before.data}});
  invalidateSettingsCache();
  const usage=await assistantUsageSummary(u.id);assert.ok(usage.day.promptTokens>=100);assert.ok(usage.day.estimatedCostRial>0);
  await db.user.update({where:{id:u.id},data:{sessionEpoch:{increment:1}}});
  assert.equal((await request(u.id,`/conversations/${id}`)).status,404);
  const actor = (await findAuthUser(v.id))!;
  const req:ChatRequest={model:tariff.model,baseUrl:tariff.baseUrl,apiKey:"ci-fake",messages:[{role:"user",content:"test"}],maxTokens:100,timeoutSeconds:10,usageContext:{actor,feature:"chat"}};
  const reservation=estimatedReservation(tariff,1000,100);
  await db.user.update({where:{id:v.id},data:{assistantDailyBudgetRial:reservation,assistantMonthlyBudgetRial:reservation}});
  const results=await Promise.allSettled([reserveAssistantUsage(req,1000),reserveAssistantUsage(req,1000)]);
  const accepted=results.flatMap(r=>r.status==="fulfilled"&&!("error" in r.value)?[r.value]:[]);
  assert.equal(accepted.length,1,"only one concurrent request fits");
  assert.equal(await db.assistantUsage.count({where:{userId:v.id}}),1);
  await settleAssistantUsage(accepted[0],{ok:true,usage:{promptTokens:100,completionTokens:20}});
  const settled=await assistantUsageSummary(v.id);assert.equal(settled.day.estimatedCostRial,140);assert.equal(settled.day.reservedCostRial,0);
  assert.ok("error" in await reserveAssistantUsage({...req,model:"unpriced"},1000));
  assert.ok("error" in await reserveAssistantUsage({...req,usageContext:{actor:(await findAuthUser(denied.id))!,feature:"chat"}},1000));
  modelStatus = 401;
  assert.equal((await chat(req)).ok, false);
  const afterRefusal = await assistantUsageSummary(v.id);
  assert.equal(afterRefusal.day.reservedCostRial, 0);
  assert.equal(afterRefusal.day.estimatedCostRial, 140);
  modelStatus = 200;
  assert.equal((await chat(req)).ok, true, "corrected credentials can use the remaining budget");
  modelStatus = 503;
  assert.equal((await chat(req)).ok, false);
  assert.ok((await assistantUsageSummary(v.id)).day.reservedCostRial > 0, "an ambiguous provider failure retains the reservation");

  const webSettings = JSON.parse(before.data);
  await db.appSetting.update({ where: { id: "singleton" }, data: { data: JSON.stringify({
    ...webSettings,
    dropdownItems: { ...webSettings.dropdownItems, leadQualities: ["نیازمند بررسی فروش", "واجد شرایط"] },
    workflows: [{ id: "ci-web-inquiry-created", name: "CI Web inquiry", active: true, triggerType: "project_created",
      conditions: [], actions: [{ id: "ci-web-message", type: "send_message",
        messageConfig: { channel: "SMS", bodyTemplate: "سلام {{contactName}}" } }] }],
  }) } });
  invalidateSettingsCache();
  const existingContact = await db.customer.create({ data: {
    customerType: "حقیقی", companyName: "زهرا احمدی", firstName: "زهرا", lastName: "احمدی", email: webInquiries[0].email,
  } });
  assert.equal(await saveWebRfqConfig("FORM", {
    feedUrl: `http://127.0.0.1:${addr.port}/rfq-form`, token: "ci-rfq-token", active: true, ownerUserId: u.id, startAfterId: 0,
  }), null);
  assert.equal(await syncWebRfqs("FORM"), 4);
  assert.equal(await syncWebRfqs("FORM"), 0, "re-polling the same form does not duplicate projects");
  const projectsFromSite = await db.project.findMany({
    where: { customerInquiryNumber: { startsWith: "WEB-FORM-" } }, orderBy: { customerInquiryNumber: "asc" },
    include: { customer: true },
  });
  assert.equal(projectsFromSite.length, 4);
  assert.ok(projectsFromSite.every(project => project.leadQuality === "نیازمند بررسی فروش"));
  const [first, repeated, coworker, individual] = projectsFromSite;
  assert.equal(first.customer.customerType, "حقوقی");
  assert.equal(first.customer.mobile, null);
  assert.equal(first.customer.email, null);
  assert.equal(first.customer.entrySource, "WEBSITE");
  assert.equal(first.customerId, repeated.customerId);
  assert.equal(first.customerId, coworker.customerId);
  assert.equal(first.messagingContactId, existingContact.id);
  assert.equal(repeated.messagingContactId, existingContact.id);
  assert.notEqual(coworker.messagingContactId, first.messagingContactId);
  assert.equal(individual.customer.customerType, "حقیقی");
  assert.equal(individual.customerId, individual.messagingContactId);
  const reusedContact = await db.customer.findUniqueOrThrow({ where: { id: existingContact.id } });
  assert.equal(reusedContact.mobile, webInquiries[0].mobile);
  assert.equal(reusedContact.mobileNormalized, "9126543210");
  const links = await db.customerLink.findMany({ where: { OR: [{ fromId: first.customerId }, { toId: first.customerId }] } });
  assert.deepEqual(new Set(links.map(link => `${link.fromId}:${link.toId}`)), new Set([
    `${first.customerId}:${first.messagingContactId}`, `${first.messagingContactId}:${first.customerId}`,
    `${first.customerId}:${coworker.messagingContactId}`, `${coworker.messagingContactId}:${first.customerId}`,
  ]));
  const automaticMessage = await db.message.findFirstOrThrow({ where: { projectId: first.id, workflowRuleId: "ci-web-inquiry-created" } });
  assert.equal(automaticMessage.recipient, webInquiries[0].mobile);
  assert.equal(automaticMessage.recipientName, webInquiries[0].full_name);
  assert.equal(automaticMessage.body, "سلام زهرا احمدی");
  console.log("Website inquiry integration: customer links, contact details, configured lead quality and the queued automated message passed.");

  const taskReminder = DUE_REMINDER_RULES[0];
  const referralReminder = DUE_REMINDER_RULES[2];
  const bothTaskTitle = "CI deadline with both deliveries";
  const internalTaskTitle = "CI deadline with ERP delivery";
  const configureTaskReminder = (name: string, delivery?: "BOTH"): WorkflowRule => ({
    ...taskReminder, id: name, name, schedule: { ...taskReminder.schedule!, days: 2 },
    conditions: [...taskReminder.conditions, { field: "title", operator: "equals", value: name }],
    actions: [{
      ...taskReminder.actions[0],
      notificationConfig: { ...taskReminder.actions[0].notificationConfig!, ...(delivery && { delivery, staffChannel: "WHATSAPP" }) },
    }],
  });
  const messengerOnly: WorkflowRule = {
    ...referralReminder, id: "ci-referral-telegram", schedule: { ...referralReminder.schedule!, days: 2 },
    actions: [{
      ...referralReminder.actions[0],
      notificationConfig: { ...referralReminder.actions[0].notificationConfig!, delivery: "MESSENGER", staffChannel: "TELEGRAM" },
    }],
  };
  await db.appSetting.update({ where: { id: "singleton" }, data: { data: JSON.stringify({
    ...webSettings, messaging: { staffSms: { enabled: false, channel: "SMS" } },
    workflows: [configureTaskReminder(bothTaskTitle, "BOTH"), configureTaskReminder(internalTaskTitle), messengerOnly],
  }) } });
  invalidateSettingsCache();
  for (const channel of ["WHATSAPP", "TELEGRAM"]) {
    await db.messageProvider.upsert({ where: { channel }, create: { channel, active: true }, update: { active: true } });
  }
  await db.user.update({ where: { id: u.id }, data: { mobile: "۰۹۱۲۶۵۴۳۲۱۳" } });
  await db.user.update({ where: { id: v.id }, data: { mobile: "+989126543214" } });
  const deadline = "1405/10/15";
  const taskData = { assignedToUserId: u.id, dueDateJalali: deadline, status: "برای انجام" };
  const bothTask = await db.task.create({ data: { ...taskData, title: bothTaskTitle } });
  await db.task.create({ data: { ...taskData, title: internalTaskTitle } });
  const finishedTask = await db.task.create({ data: { ...taskData, title: bothTaskTitle, status: "انجام شده" } });
  const activity = await db.projectActivity.create({ data: { groupId: group.id, text: "CI deadline referral" } });
  const referral = await db.projectReferral.create({ data: {
    activityId: activity.id, actionRequired: "تکمیل مدارک آزمون", assignedToUserId: v.id,
    assignedByUserId: u.id, dueDateJalali: deadline,
  } });
  assert.equal(await runDueWorkflows("1405/10/12"), 0, "three days before the deadline is too early");
  assert.equal(await runDueWorkflows("1405/10/13"), 3);
  assert.equal(await runDueWorkflows("1405/10/13"), 0, "re-running the sweep does not repeat the reminders");
  const reminderMessages = await db.message.findMany({ where: { workflowRuleId: { in: [bothTaskTitle, internalTaskTitle, messengerOnly.id] } } });
  assert.equal(reminderMessages.length, 2);
  const taskMessage = reminderMessages.find(message => message.entityId === bothTask.id);
  assert.equal(taskMessage?.channel, "WHATSAPP");
  assert.equal(taskMessage?.recipient, "09126543213");
  assert.equal(taskMessage?.audience, "STAFF");
  assert.match(taskMessage?.body ?? "", /1405\/10\/15/);
  assert.ok(!reminderMessages.some(message => message.entityId === finishedTask.id));
  const referralMessage = reminderMessages.find(message => message.entityId === referral.id);
  assert.equal(referralMessage?.channel, "TELEGRAM");
  assert.equal(referralMessage?.recipient, "09126543214");
  assert.equal(referralMessage?.projectId, advisorProject.id);
  assert.match(referralMessage?.body ?? "", /تکمیل مدارک آزمون/);
  const reminderNotices = await db.moduleNotification.findMany({ where: { title: { startsWith: "سررسید وظیفه نزدیک است: CI deadline" } } });
  assert.equal(reminderNotices.length, 2);
  assert.ok(reminderNotices.every(notice => notice.userId === u.id));
  assert.equal(await db.moduleNotification.count({ where: { userId: v.id, title: "مهلت ارجاع نزدیک است" } }), 0);
  console.log("Workflow deadline integration: ERP, messenger-only and combined delivery passed.");

  const replyGroup = await db.projectCategoryGroup.create({ data: {
    projectId: advisorProject.id, categoryId: randomUUID(), categoryName: "آزمون پاسخ ارجاع",
  } });
  const original = await db.projectActivity.create({ data: {
    groupId: replyGroup.id, authorUserId: u.id, authorName: "کارشناس پروژه",
    text: "امکان ساخت این قطعه بررسی شود.", createdAt: new Date("2025-01-01T10:00:00Z"),
  } });
  const replyReferral = await db.projectReferral.create({ data: {
    activityId: original.id, assignedByUserId: u.id, assignedToUserId: v.id, actionRequired: original.text,
  } });
  const independent = await db.projectActivity.create({ data: {
    groupId: replyGroup.id, text: "فعالیت مستقل", createdAt: new Date("2025-01-01T11:00:00Z"),
  } });
  const projectApi = `http://127.0.0.1:${a.port}/api`;
  const postReply = (path: string, userId: string, body: object) => fetch(projectApi + path, {
    method: "POST", headers: { "content-type": "application/json", "x-ci-user": userId }, body: JSON.stringify(body),
  });
  const fromReferral = "پاسخ از پنجرهٔ ارجاع";
  const fromActivity = "پاسخ از فعالیت‌های پروژه";
  const sent = await postReply(`/referrals/${replyReferral.id}/messages`, v.id, { text: fromReferral });
  assert.equal(sent.status, 201);
  const directReply = await postReply("/activities", u.id, { groupId: replyGroup.id, replyToId: original.id, text: fromActivity });
  assert.equal(directReply.status, 201);
  const historyResponse = await fetch(`${projectApi}/projects/${advisorProject.id}/category-groups`, { headers: { "x-ci-user": u.id } });
  assert.equal(historyResponse.status, 200);
  const historyData: { groups: CategoryGroupRow[] } = await historyResponse.json();
  const storedGroup = historyData.groups.find(row => row.id === replyGroup.id)!;
  const viewedGroup = groupToView(storedGroup);
  assert.deepEqual(viewedGroup.activities.slice(0, 2).map(row => row.id), [original.id, independent.id]);
  assert.equal(viewedGroup.activities.length, 4, "each reply appears once in its chronological position");
  const quote = { id: original.id, text: original.text, authorName: original.authorName, createdAt: original.createdAt.toISOString() };
  for (const text of [fromReferral, fromActivity]) {
    assert.deepEqual(viewedGroup.activities.find(row => row.text === text)?.replyTo, quote);
  }
  const withoutProjection = groupToView({
    ...storedGroup, activities: storedGroup.activities.map(row => ({ ...row, replyTo: null })),
  });
  assert.deepEqual(withoutProjection.activities.find(row => row.text === fromReferral)?.replyTo, quote);
  assert.equal(withoutProjection.activities.find(row => row.id === independent.id)?.replyTo, null);
  console.log("Referral reply integration: both entry points display the original quote in chronological order.");

  const outcomeProject = await projectFixture("CI-OUTCOME-NOTES", u.id);
  const outcomeProforma = await db.proforma.create({
    data: {
      proformaNumber: "CI-OUTCOME-NOTES-C1", customerId: testCustomer.id,
      projectId: outcomeProject.id, status: "پیش‌نویس", issueDate: testDate,
    },
  });
  const dealPath = `/projects/${outcomeProject.id}`;
  const offerPath = `/proformas/${outcomeProforma.id}`;
  const records = async (path: string, userId: string, body?: object) => {
    const response = await fetch(projectApi + path, {
      method: body ? "PUT" : "GET",
      headers: { "content-type": "application/json", "x-ci-user": userId },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
  };
  const offerLine = { productName: "فلومتر آزمایشی", quantity: 1, unitPriceRial: 100, unitCost: 60 };
  const lossNotes = "مشتری پیشنهاد رقیب را به‌دلیل قیمت پذیرفت.\nقیمت رقیب در تماس تلفنی تأیید شد.";
  const lostSave = await records(offerPath, u.id, {
    items: [{ ...offerLine, status: "بازنده", lossReason: "قیمت بالا" }],
    projectOutcomeNotes: { projectId: outcomeProject.id, lossNotes },
  });
  assert.equal(lostSave.status, 200, JSON.stringify(lostSave.data));
  const lostProject = (await records(dealPath, u.id)).data.project;
  assert.equal(lostProject.status, "باخته");
  assert.equal(lostProject.lossReason, "قیمت بالا");
  assert.equal(lostProject.lossNotes, lossNotes);
  const editedLoss = await records(dealPath, u.id, { lossNotes: "نتیجهٔ تماس دوم هم ثبت شد." });
  assert.equal(editedLoss.status, 200);
  assert.equal((await records(offerPath, u.id)).data.proforma.project.lossNotes, "نتیجهٔ تماس دوم هم ثبت شد.");
  assert.equal((await records(offerPath, noProjects.id)).data.proforma.project.lossNotes, undefined);
  const refusedNotes = await records(offerPath, noProjects.id, {
    projectOutcomeNotes: { projectId: outcomeProject.id, lossNotes: "بدون مجوز پروژه" },
  });
  assert.equal(refusedNotes.status, 403);
  const staleNotes = await records(offerPath, u.id, {
    projectOutcomeNotes: { projectId: other.id, cancellationNotes: "به پروژهٔ اشتباه" },
  });
  assert.equal(staleNotes.status, 400);
  const cancellationNotes = "خرید از برنامهٔ کارفرما خارج شد.";
  const cancelledSave = await records(offerPath, u.id, {
    items: [{ ...offerLine, status: "لغو شده" }],
    projectOutcomeNotes: { projectId: outcomeProject.id, cancellationNotes },
  });
  assert.equal(cancelledSave.status, 200, JSON.stringify(cancelledSave.data));
  const cancelledProject = (await records(dealPath, u.id)).data.project;
  assert.equal(cancelledProject.status, "لغو شده");
  assert.equal(cancelledProject.cancellationNotes, cancellationNotes);
  assert.equal(cancelledProject.lossNotes, "نتیجهٔ تماس دوم هم ثبت شد.");
  assert.equal((await records(dealPath, u.id, { cancellationNotes: "" })).status, 200);
  assert.equal((await records(offerPath, u.id)).data.proforma.project.cancellationNotes, null);
  console.log("Project outcome notes integration: independent loss and cancellation notes round-trip through both forms.");
  console.log("AI SQL integration: migrations, private histories, temporary attachments, permissions and spending controls passed.");
}finally{
  await Promise.all(orderUploadFixturePaths.map(filename => unlink(filename).catch(() => undefined)));
  await Promise.all([new Promise<void>(r=>server.close(()=>r())),new Promise<void>(r=>modelServer.close(()=>r()))]);
  await disconnectDb();
}
