export interface AssistantTariff {
  model:string;
  baseUrl:string;
  inputRialPerMillion:number;
  outputRialPerMillion:number;
}
export function normalizeAssistantBudget(value:unknown):number|null {
  if(value === null || value === undefined || value === "" || value === 0) return null;
  if(typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 2147483647) throw new Error("سقف مصرف باید عدد صحیح ریالی معتبر باشد.");
  return value;
}
export function tariffFor(raw:AssistantTariff|null|undefined,baseUrl:string,model:string):AssistantTariff|null {
  if(!raw || raw.model!==model || raw.baseUrl!==baseUrl) return null;
  if(![raw.inputRialPerMillion,raw.outputRialPerMillion].every(n=>Number.isSafeInteger(n)&&n>0&&n<=1000000000)) return null;
  return raw;
}
export function estimateAssistantCost(t:AssistantTariff,input:number,output:number):number {
  return Math.ceil(input*(t.inputRialPerMillion/1000000)+output*(t.outputRialPerMillion/1000000));
}
// Serialized UTF-8 bytes (including tools and image base64) plus overhead is
// deliberately conservative. It is not a provider-specific token guarantee.
export function estimatedReservation(t:AssistantTariff,bodyBytes:number,maxTokens:number):number {
  return estimateAssistantCost(t,Math.ceil(bodyBytes)+1024,Math.ceil(maxTokens));
}

// A zero limit is unlimited; an exact match is allowed.
export function exceedsAssistantBudget(limit:number,used:number,reservation:number):boolean {
  return limit > 0 && used + reservation > limit;
}
