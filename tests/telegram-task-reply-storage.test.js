import test from "node:test";
import assert from "node:assert/strict";
import {replyStorageEnabled,replyReadEnabled,captureTaskReply,handleReplyConsent,readTaskResponses} from "../src/integrations/telegram/task-reply-storage.js";
import {handleDumichMcp} from "../src/api/dumich-mcp-handler.js";
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_TELEGRAM_REPLY_STORAGE_ENABLED:"true",DUMICH_TELEGRAM_REPLY_PURGE_READY:"true",DUMICH_MCP_TELEGRAM_REPLY_READ_ENABLED:"true"};
const actor={id:"fixture",tenantId:"tenant-fixture",role:"owner"},uuid="10000000-0000-4000-8000-000000000001";
test("reply features default off, only Dev, no reads without signed scope and linked identity",async()=>{
 assert.equal(replyStorageEnabled({}),false);assert.equal(replyReadEnabled({...env,DUMICH_DEPLOYMENT_ENV:"production"}),false);
 assert.equal(await captureTaskReply({env:{},update:{}}),false);
 assert.equal(await captureTaskReply({env,update:{message:{chat:{type:"private"}}}}),false);
 await assert.rejects(readTaskResponses({env,actor,objectId:uuid,taskId:uuid,telegramAuthorized:false,stillLinked:async()=>true,audit:{}}));
 await assert.rejects(readTaskResponses({env,actor,objectId:uuid,taskId:uuid,telegramAuthorized:true,stillLinked:async()=>false,audit:{}}));
});
test("consent endpoint rejects unknown fields, missing confirmation and manager group enable",async()=>{
 const json=(b,s=200)=>new Response(JSON.stringify(b),{status:s});
 const run=(b,a=actor)=>handleReplyConsent({request:new Request("https://example.test/v1/telegram/reply-consent",{method:"POST",body:JSON.stringify(b)}),actor:a,env,json,readJson:r=>r.json()});
 for(const b of [{op:"opt_in",groupId:uuid,confirm:false},{op:"opt_in",groupId:uuid,confirm:true,actorId:"other"},{op:"enable",connectionId:uuid,chatId:"-123",retentionDays:31,confirm:true}])assert.equal((await run(b)).status,400);
 assert.equal((await run({op:"enable",connectionId:uuid,chatId:"-123",retentionDays:1,confirm:true},{...actor,role:"manager"})).status,403);
});
test("task response tool is visible only with paired explicit Telegram scope and both flags",async()=>{
 const base={...env,DUMICH_MCP_BUSINESS_READ_ENABLED:"true",DUMICH_MCP_ACCESS_ENABLED:"true",DUMICH_ORGANIZATION_ENABLED:"true"};
 const list=async(telegramAuthorized,flags=base,stillLinked=async()=>true)=>{
  const r=await handleDumichMcp({request:new Request("https://example.test/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})}),tenantId:actor.tenantId,actorId:actor.id,role:actor.role,businessAuthorized:true,telegramAuthorized,env:flags,pool:{},rawPool:{},audit:{},stillLinked});
  return (await r.json()).result.tools.find(t=>t.name==="dumich_task_responses");
 };
 assert.equal(await list(false),undefined);
 assert.equal(await list(true,{...base,DUMICH_TELEGRAM_REPLY_STORAGE_ENABLED:"false"}),undefined);
 assert.equal(await list(true,{...base,DUMICH_TELEGRAM_REPLY_PURGE_READY:"false"}),undefined);
 assert.equal(await list(true,base,null),undefined);
 const t=await list(true);assert.ok(t.annotations.readOnlyHint);assert.ok(t.securitySchemes[0].scopes.includes("dumich.telegram.read"));
});

test("consent revocation stays available when collection is paused",async()=>{
 const calls=[];const pool={connect:async()=>({release(){},query:async(sql,args)=>{calls.push({sql,args});return {rows:[{result:{ok:true}}]};}})};
 const flags={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_TELEGRAM_REPLY_CONSENT_ENABLED:"true"};
 const run=b=>handleReplyConsent({request:new Request("https://example.test/v1/telegram/reply-consent",{method:"POST",body:JSON.stringify(b)}),actor,env:flags,pool,json:(b,s=200)=>new Response(JSON.stringify(b),{status:s}),readJson:r=>r.json()});
 assert.equal((await run({op:"opt_in",groupId:uuid,confirm:true})).status,503);
 assert.equal((await run({op:"stop",groupId:uuid,confirm:true})).status,200);
 assert.ok(calls.some(c=>c.args?.[0]==="stop"));
});
