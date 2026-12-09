/**
 * CI only: migrated disposable SQL Server, real Prisma transactions and real
 * Express routes. The model endpoint is local and returns a deterministic
 * answer; no live ERP, customer information, or provider credentials are used.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import express from "express";
import bcrypt from "bcryptjs";
import { getDb, disconnectDb } from "../src/server/db";
import { findAuthUser } from "../src/server/services/userService";
import { registerAssistantRoutes } from "../src/server/routes/assistant";
import { checkKeyAccess } from "../src/server/auth";
import { invalidateSettingsCache } from "../src/server/settings";
import { reserveAssistantUsage, settleAssistantUsage, assistantUsageSummary } from "../src/server/services/assistant/usage";
import { estimatedReservation } from "../src/utils/assistantBudget";
import { checkSchema } from "../src/server/schemaCheck";
import type { ChatRequest } from "../src/server/services/assistant/provider";

if (process.env.AI_SQL_CI !== "1" || !/^sqlserver:\/\/127\.0\.0\.1:1433;database=ata_erp_ai_ci;/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("This test may only run on the isolated CI database.");
}
const db = getDb();
const model = express();
model.use(express.json({limit:"4mb"}));
let calls = 0;
model.post("/v1/chat/completions",(_req,res)=>{
  calls++;
  res.json({choices:[{message:{content:null,tool_calls:[{id:"test-1",type:"function",function:{name:"clarify_erp_question",arguments:JSON.stringify({reason:"help"})}}]}}],usage:{prompt_tokens:100,completion_tokens:20}});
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
registerAssistantRoutes(app,{
  requireAuth,
  requireKeyAccess:async(req,res,key,mode)=>{
    const u=await requireAuth(req,res);if(!u)return null;
    if(checkKeyAccess(u,key,mode)){res.status(403).json({success:false});return null;}
    return u;
  },
  reissueSession:()=>{},
});
const server=app.listen(0,"127.0.0.1");await once(server,"listening");
const a=server.address();if(!a||typeof a==="string")throw new Error("app address");
const base=`http://127.0.0.1:${a.port}/api/assistant`;
async function request(userId:string,path:string,method="GET",body?:unknown){
  const res=await fetch(base+path,{method,headers:{"x-ci-user":userId,"content-type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:res.status,data:await res.json() as any};
}
try{
  const schema=await checkSchema();assert.equal(schema.error,undefined);assert.deepEqual(schema.missing,[]);assert.deepEqual(schema.missingColumns,[]);
  const hash=await bcrypt.hash("ci-fixture-only-"+randomUUID(),4);
  const makeUser=(assistant:boolean)=>db.user.create({data:{username:"ai-ci-"+randomUUID(),fullName:"CI fixture",passwordHash:hash,permissions:JSON.stringify({assistant,assistantActions:false,settings:false})}});
  const [u,v,denied]=await Promise.all([makeUser(true),makeUser(true),makeUser(false)]);
  await db.appSetting.upsert({where:{id:"singleton"},create:{id:"singleton",data:JSON.stringify({assistant:{enabled:true,model:tariff.model,baseUrl:tariff.baseUrl,tariff,maxToolCalls:3,allowActions:true}})},update:{data:JSON.stringify({assistant:{enabled:true,model:tariff.model,baseUrl:tariff.baseUrl,tariff,maxToolCalls:3,allowActions:true}})}});
  invalidateSettingsCache();
  await db.assistantCredentials.upsert({where:{id:"default"},create:{id:"default",apiKey:"ci-fake-provider-key"},update:{apiKey:"ci-fake-provider-key"}});
  assert.equal((await request(denied.id,"/conversations")).status,403);
  const status=await request(u.id,"/status");assert.equal(status.data.actionsAllowed,false);
  const created=await request(u.id,"/conversations","POST",{});assert.equal(created.status,200);
  const id=created.data.conversation.id;
  assert.equal((await request(v.id,`/conversations/${id}`)).status,404);
  assert.equal((await request(v.id,`/conversations/${id}`,"DELETE")).status,404);
  assert.equal((await request(v.id,`/conversations/${id}/messages`,"POST",{question:"hello"})).status,404);
  const answer=await request(u.id,`/conversations/${id}/messages`,"POST",{question:"سلام"});
  assert.equal(answer.status,200);assert.equal(answer.data.ok,true);assert.ok(calls>0);
  const restored=await request(u.id,`/conversations/${id}`);assert.equal(restored.data.turns.length,2);
  assert.equal(restored.data.turns[0].content,"سلام");
  const usage=await assistantUsageSummary(u.id);assert.ok(usage.day.promptTokens>=100);assert.ok(usage.day.estimatedCostRial>0);
  await db.user.update({where:{id:u.id},data:{sessionEpoch:{increment:1}}});
  assert.equal((await request(u.id,`/conversations/${id}`)).status,404);
  const req:ChatRequest={model:tariff.model,baseUrl:tariff.baseUrl,apiKey:"ci-fake",messages:[{role:"user",content:"test"}],maxTokens:100,timeoutSeconds:10,usageContext:{userId:v.id,feature:"chat"}};
  const reservation=estimatedReservation(tariff,1000,100);
  await db.user.update({where:{id:v.id},data:{assistantDailyBudgetRial:reservation,assistantMonthlyBudgetRial:reservation}});
  const results=await Promise.allSettled([reserveAssistantUsage(req,1000),reserveAssistantUsage(req,1000)]);
  const accepted=results.flatMap(r=>r.status==="fulfilled"&&!("error" in r.value)?[r.value]:[]);
  assert.equal(accepted.length,1,"only one concurrent request fits");
  assert.equal(await db.assistantUsage.count({where:{userId:v.id}}),1);
  await settleAssistantUsage(accepted[0],{ok:true,usage:{promptTokens:100,completionTokens:20}});
  const settled=await assistantUsageSummary(v.id);assert.equal(settled.day.estimatedCostRial,140);assert.equal(settled.day.reservedCostRial,0);
  assert.ok("error" in await reserveAssistantUsage({...req,model:"unpriced"},1000));
  assert.ok("error" in await reserveAssistantUsage({...req,usageContext:{userId:denied.id,feature:"chat"}},1000));
  console.log("AI SQL integration: migrations, private histories, permission gate, usage reconciliation and concurrent spending reservations passed.");
}finally{
  await Promise.all([new Promise<void>(r=>server.close(()=>r())),new Promise<void>(r=>modelServer.close(()=>r()))]);
  await disconnectDb();
}
