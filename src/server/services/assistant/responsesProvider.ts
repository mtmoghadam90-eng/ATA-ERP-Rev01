import type { ChatRequest, ChatResult, ChatToolCall } from "./provider";
import { unsupportedParameterFrom } from "../../../utils/assistant";

/** Stateless transport. ERP owns the context and tool authorization. */
export function buildResponsesBody(request: ChatRequest): string {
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
    ...(request.tools?.length?{tools:request.tools.map(t=>({type:"function",name:t.name,description:t.description,parameters:t.parameters,strict:false})),tool_choice:request.requireTool?"required":"auto",include:["reasoning.encrypted_content"]}:{}),
  });
}

export async function callResponsesProvider(request: ChatRequest, accessCurrent?:()=>Promise<boolean>):Promise<ChatResult> {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),request.timeoutSeconds*1000);
  try {
    let response: Response;
    let attempt = request;
    for (;;) {
      if (accessCurrent && !await accessCurrent()) {
        return { ok: false, error: "اعتبار نشست یا دسترسی کاربر تغییر کرده است.", definitelyUnbilled: true };
      }
      response = await fetch(request.baseUrl + "/responses", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + request.apiKey },
        body: buildResponsesBody(attempt),
        signal: controller.signal,
      });
      if (response.ok) break;
      const code = response.status;
      const rejectsTemperature = code === 400 && typeof attempt.temperature === "number"
        && unsupportedParameterFrom(code, await response.text()) === "temperature";
      if (rejectsTemperature) {
        attempt = { ...attempt, temperature: null };
        continue;
      }
      if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
      return { ok: false, error: `Responses API پاسخ موفق نداد (HTTP ${code}). سازگاری مدل، کلید و تنظیمات را بررسی کنید.`, definitelyUnbilled: [401, 403, 404, 429].includes(code) };
    }
    const p=await response.json() as {status?:string;error?:unknown;output_text?:string;output?:Record<string,unknown>[];usage?:{input_tokens?:number;output_tokens?:number}};
    const usage=typeof p.usage?.input_tokens==="number"&&typeof p.usage?.output_tokens==="number"?{promptTokens:p.usage.input_tokens,completionTokens:p.usage.output_tokens}:undefined;
    if(p.error || (p.status && p.status!=="completed")) return {ok:false,error:"پاسخ موتور جدید کامل نشد. سقف توکن یا سازگاری مدل را بررسی کنید.",usage};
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
    if(!calls.length&&!content.trim()) return {ok:false,error:"موتور جدید پاسخ متنی یا ابزار قابل استفاده برنگرداند.",usage};
    return {ok:true,content,toolCalls:calls,responseItems:replay,usage};
  } catch {
    if (controller.signal.aborted) {
      return { ok: false, timedOut: true, error: `سرویس هوش مصنوعی در ${request.timeoutSeconds} ثانیه پاسخ نداد.` };
    }
    return { ok: false, error: "ارتباط با Responses API برقرار نشد." };
  } finally {clearTimeout(timer);}
}
