import type { ChatRequest, ChatResult, ChatToolCall } from "./provider";
import { unsupportedParameterFrom } from "../../../utils/assistant";

/** Stateless transport. ERP owns the context and tool authorization. */
export function buildResponsesBody(request: ChatRequest, sendToolChoice = true): string {
  const input: Record<string,unknown>[] = [];
  for (const message of request.messages) {
    if (message.role === "tool") {
      input.push({type:"function_call_output",call_id:message.tool_call_id,output:message.content});
    } else if (message.role === "assistant" && message.responseItems?.length) {
      input.push(...message.responseItems);
    } else if (message.role === "assistant") {
      if (message.content) input.push({role:"assistant",content:message.content});
      for (const call of message.tool_calls ?? []) input.push({type:"function_call",call_id:call.id,name:call.name,arguments:call.arguments});
    } else if (message.role === "user" && Array.isArray(message.content)) {
      input.push({role:"user",content:message.content.map(part=>part.type==="text"?{type:"input_text",text:part.text}:part.type==="image_url"?{type:"input_image",image_url:part.image_url.url,detail:"auto"}:part)});
    } else {
      input.push({role:message.role,content:message.content});
    }
  }
  return JSON.stringify({model:request.model,input,store:false,max_output_tokens:request.maxTokens,
    ...(typeof request.temperature==="number"?{temperature:request.temperature}:{}),
    ...(request.reasoningEffort ? { reasoning: { effort: request.reasoningEffort } } : {}),
    ...(request.tools?.length?{tools:request.tools.map(t=>({type:"function",name:t.name,description:t.description,parameters:t.parameters,strict:false})),...(sendToolChoice ? {tool_choice:request.requireTool?"required":"auto"} : {}),include:["reasoning.encrypted_content"]}:{}),
  });
}

export async function callResponsesProvider(request: ChatRequest, accessCurrent?:()=>Promise<boolean>):Promise<ChatResult> {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),request.timeoutSeconds*1000);
  try {
    let response: Response;
    let attempt = request;
    let sendToolChoice = true;
    for (;;) {
      if (accessCurrent && !await accessCurrent()) {
        return { ok: false, error: "اعتبار نشست یا دسترسی کاربر تغییر کرده است.", definitelyUnbilled: true };
      }
      response = await fetch(request.baseUrl + "/responses", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + request.apiKey },
        body: buildResponsesBody(attempt, sendToolChoice),
        signal: controller.signal,
      });
      if (response.ok) break;
      const code = response.status;
      const detail = code === 400 || code === 415 || code === 422 ? await response.text() : "";
      const refusedParameter = unsupportedParameterFrom(code, detail);
      if (attempt.reasoningEffort && (code === 400 || code === 422) &&
          /\breasoning(?:[ ._-]effort)?\b/i.test(detail) &&
          /unsupported|not supported|not allowed|unknown|unrecognized|invalid/i.test(detail)) {
        attempt = { ...attempt, reasoningEffort: undefined };
        continue;
      }
      if (typeof attempt.temperature === "number" && refusedParameter === "temperature") {
        attempt = { ...attempt, temperature: null };
        continue;
      }
      if (sendToolChoice && attempt.tools?.length && refusedParameter === "tool_choice") {
        sendToolChoice = false;
        continue;
      }
      if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
      const hasFile = request.messages.some(message => message.role === "user" && Array.isArray(message.content)
        && message.content.some(part => part.type === "input_file" || part.type === "image_url"));
      const fileInputRejected = hasFile && (code === 413 || code === 415 || (
        (code === 400 || code === 422)
        && /input_file|input_image|file_data|mime.type|file.{0,30}(?:type|format|support)|(?:pdf|image|file).{0,30}(?:unsupported|not supported)|(?:unsupported|not supported).{0,30}(?:pdf|image|file)/i.test(detail)
      ));
      if (fileInputRejected) {
        return { ok: false, error: "سرویس مدل فایل یا تصویر را در این قالب نپذیرفت. متن یا تصویر دیگری بفرستید.",
          fileInputRejected: true, definitelyUnbilled: true };
      }
      return { ok: false, error: `ارتباط با مدل موفق نبود (HTTP ${code}). آدرس، کلید و پشتیبانی مدل از Responses API را بررسی کنید.`, definitelyUnbilled: [401, 403, 404, 429].includes(code) };
    }
    const p=await response.json() as {status?:string;error?:{code?:string};incomplete_details?:{reason?:string};output_text?:string;output?:Record<string,unknown>[];usage?:{input_tokens?:number;output_tokens?:number}};
    const usage=typeof p.usage?.input_tokens==="number"&&typeof p.usage?.output_tokens==="number"?{promptTokens:p.usage.input_tokens,completionTokens:p.usage.output_tokens}:undefined;
    if (p.error?.code === "content_filter" || p.incomplete_details?.reason === "content_filter") {
      return { ok: false, incomplete: "content_filter", error: "سرویس مدل تولید پاسخ را طبق سیاست محتوای خود متوقف کرد.", usage };
    }
    if (p.status === "incomplete") {
      switch (p.incomplete_details?.reason) {
        case "max_output_tokens":
          return { ok: false, incomplete: "output_limit", error: "مدل پیش از تمام‌کردن پاسخ به سقف خروجی رسید.", usage };
        default:
          return { ok: false, incomplete: "unknown", error: "سرویس مدل پاسخ را ناتمام پایان داد و علت را مشخص نکرد.", usage };
      }
    }
    if (p.error || (p.status && p.status !== "completed")) {
      return { ok: false, generationFailed: true, error: "سرویس مدل درخواست را با وضعیت ناموفق پایان داد.", usage };
    }
    const items=Array.isArray(p.output)?p.output:[];
    const calls:ChatToolCall[]=[];
    const texts:string[]=[];
    const replay:Record<string,unknown>[]=[];
    for(const item of items) {
      if(item.type==="function_call" && typeof item.call_id==="string" && typeof item.name==="string" && typeof item.arguments==="string") {
        calls.push({id:item.call_id,name:item.name,arguments:item.arguments});
        replay.push({type:"function_call",call_id:item.call_id,name:item.name,arguments:item.arguments});
      } else if(item.type==="reasoning" && typeof item.id==="string" && typeof item.encrypted_content==="string") {
        replay.push({type:"reasoning",id:item.id,summary:Array.isArray(item.summary)?item.summary:[],encrypted_content:item.encrypted_content});
      } else if(item.type==="message" && Array.isArray(item.content)) {
        const parts=(item.content as Record<string,unknown>[]).filter(x=>x.type==="output_text" && typeof x.text==="string");
        for(const x of parts) texts.push(String(x.text));
        if(parts.length) replay.push({role:"assistant",content:parts.map(x=>String(x.text)).join("\n")});
      }
    }
    const content=texts.join("\n") || (typeof p.output_text==="string"?p.output_text:"");
    if(!calls.length&&!content.trim()) return {ok:false,generationFailed:true,error:"مدل پاسخ متنی یا ابزار قابل استفاده برنگرداند.",usage};
    return {ok:true,content,toolCalls:calls,responseItems:replay,usage};
  } catch {
    if (controller.signal.aborted) {
      return { ok: false, timedOut: true, error: `سرویس هوش مصنوعی در ${request.timeoutSeconds} ثانیه پاسخ نداد.` };
    }
    return { ok: false, error: "ارتباط با Responses API برقرار نشد." };
  } finally {clearTimeout(timer);}
}
