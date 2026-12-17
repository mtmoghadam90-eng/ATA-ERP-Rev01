import { randomInt, randomUUID } from "node:crypto";
import type { AuthUser } from "../../auth";
import { loadSettings } from "../../settings";
import type { WorkspaceReadiness } from "../../../utils/assistant";
import { estimateAssistantCost, tariffFor } from "../../../utils/assistantBudget";
import { loadApiKey, loadAssistantConfig } from "./assistantService";
import { chat, type ChatRequest, type ChatToolDefinition } from "./provider";
import { validTokenCount } from "./usage";

const sampleTool: ChatToolDefinition = {
  name: "read_workspace_sample_code",
  description: "Retrieve the random code for this connection test.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
};

export function samplePdf(lines: string[]): Buffer {
  const stream = "BT /F1 14 Tf 50 700 Td 24 TL\n" + lines.map(line => `(${line}) Tj T*`).join("\n") + "\nET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

/** Exercise the configured provider through the ERP's ordinary quota and authorization path. */
export async function testWorkspaceReadiness(user: AuthUser): Promise<WorkspaceReadiness> {
  const config = await loadAssistantConfig();
  const apiKey = await loadApiKey();
  const result: WorkspaceReadiness = { model: config.model, checks: [], elapsedMs: 0 };
  if (!apiKey) return { ...result, error: "کلید API ثبت نشده است." };

  const start = Date.now();
  const tariff = tariffFor((await loadSettings())?.assistant?.tariff, config.baseUrl, config.model);
  const baseRequest = {
    baseUrl: config.baseUrl, model: config.model, apiKey,
    maxTokens: Math.min(config.maxTokens, 1024),
    timeoutSeconds: Math.min(config.timeoutSeconds, 30),
    temperature: config.temperature,
    usageContext: { actor: user, feature: "connection-test" as const },
  };
  let allUsageReported = true;
  let input = 0;
  let output = 0;
  let cost = 0;
  const run = async (request: Pick<ChatRequest, "messages" | "tools" | "requireTool"> & { timeoutSeconds?: number }) => {
    const response = await chat({ ...baseRequest, ...request });
    const prompt = validTokenCount(response.usage?.promptTokens);
    const completion = validTokenCount(response.usage?.completionTokens);
    if (prompt === null || completion === null) {
      if (!response.definitelyUnbilled) allUsageReported = false;
    } else {
      input += prompt;
      output += completion;
      if (tariff) cost += estimateAssistantCost(tariff, prompt, completion);
    }
    return response;
  };
  const finish = (): WorkspaceReadiness => ({
    ...result,
    elapsedMs: Date.now() - start,
    ...(input > 0 && allUsageReported ? { usage: { input, output, ...(tariff ? { estimatedRial: cost } : {}) } } : {}),
  });

  const question = { role: "user", content: "Call read_workspace_sample_code with no arguments, then return only the code from its result." } as const;
  const first = await run({ messages: [question], tools: [sampleTool], requireTool: true });
  const call = first.toolCalls?.[0];
  if (!first.ok || first.toolCalls?.length !== 1 || call?.name !== sampleTool.name || !call.id) {
    result.checks.push({ label: "فراخوانی ابزار آزمایشی", state: "failed", detail: first.error || "مدل فراخوانی مورد انتظار را برنگرداند." });
    return finish();
  }
  const code = randomUUID();
  const next = await run({
    messages: [
      question,
      { role: "assistant", content: first.content ?? null, tool_calls: [call], responseItems: first.responseItems },
      { role: "tool", tool_call_id: call.id, content: JSON.stringify({ code }) },
    ],
    tools: [sampleTool],
  });
  const toolPassed = next.ok && !next.toolCalls?.length && next.content?.includes(code);
  result.checks.push({
    label: "فراخوانی ابزار آزمایشی و استفاده از نتیجه",
    state: toolPassed ? "passed" : "failed",
    detail: toolPassed ? undefined : next.error || "مدل کد دریافتی از ابزار را در پاسخ نهایی نیاورد.",
  });
  if (!toolPassed) return finish();

  const tag = `${randomInt(100, 1000)}-FIT-${randomInt(100, 1000)}`;
  const temp = [randomInt(1, 10), randomInt(20, 30), randomInt(40, 60)];
  const pressure = [randomInt(1, 5), randomInt(6, 11), randomInt(12, 21)];
  const pdf = samplePdf([
    "Test instrument datasheet",
    `Tag: ${tag}`,
    `Temperature, deg C [min / normal / max]: ${temp.join(" / ")}`,
    `Pressure, barg [min / normal / max]: ${pressure.join(" / ")}`,
  ]);
  const document = await run({
    timeoutSeconds: config.timeoutSeconds,
    messages: [{ role: "user", content: [
      { type: "text", text: "Read the attached datasheet. Call report_datasheet with the tag and both series in min/normal/max order, separated by slashes. Append deg C to the temperature series and barg to the pressure series. Use ASCII digits." },
      { type: "input_file", filename: "workspace-sample.pdf", file_data: `data:application/pdf;base64,${pdf.toString("base64")}` },
    ] }],
    tools: [{
      name: "report_datasheet", description: "Report the three fields read from the datasheet.",
      parameters: { type: "object", properties: {
        tag: { type: "string" }, temperature: { type: "string" }, pressure: { type: "string" },
      }, required: ["tag", "temperature", "pressure"], additionalProperties: false },
    }],
    requireTool: true,
  });
  let pdfPassed = false;
  const fileCall = document.toolCalls?.[0];
  if (document.ok && document.toolCalls?.length === 1 && fileCall?.name === "report_datasheet") {
    try {
      const fields = JSON.parse(fileCall.arguments);
      pdfPassed = fields.tag === tag
        && String(fields.temperature).replace(/\s/g, "") === temp.join("/") + "degC"
        && String(fields.pressure).replace(/\s/g, "") === pressure.join("/") + "barg";
    } catch { /* Invalid arguments fail the readiness check. */ }
  }
  result.checks.push({
    label: "تحلیل مستقیم PDF و خروجی ساختاریافته",
    state: pdfPassed ? "passed" : "failed",
    detail: pdfPassed ? undefined : document.error || "تگ، مقادیر یا واحدهای دما و فشار با سند نمونه تطبیق نداشت.",
  });

  result.checks.push({
    label: "گزارش توکن و تعرفه مدل",
    state: allUsageReported && input > 0 && tariff ? "passed" : "failed",
    detail: !allUsageReported || input === 0
      ? "برای بعضی درخواست‌ها آمار کامل توکن دریافت نشد."
      : tariff ? undefined : "تعرفه معتبر ورودی و خروجی برای مدل و آدرس فعلی ثبت نشده است.",
  });
  return finish();
}
