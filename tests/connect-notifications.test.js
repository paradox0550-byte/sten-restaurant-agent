import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes,randomUUID,createHash} from "node:crypto";
import {parsePrivateCommand,formatNotification,sendConnectedNotification,runConnectedNotifications} from "../src/integrations/connect-notifications.js";
import {vaultFor} from "../src/integrations/connect-runtime.js";
const token="12345:"+("x".repeat(24)),botId="12345",chatId="1001",taskId=randomUUID(),boardId=randomUUID();
const receipt={message_id:1,chat:{type:"private",id:Number(chatId)},from:{id:Number(botId),is_bot:true}};
const resp=(d,status=200)=>new Response(JSON.stringify(d),{status});
const env={DUMICH_CONNECT_ENABLED:"true",DUMICH_CONNECT_TELEGRAM_ENABLED:"true",DUMICH_TELEGRAM_ENABLED:"true",DUMICH_CONNECT_NOTIFY_ENABLED:"true",DUMICH_CONNECT_NOTIFY_WORKER_ENABLED:"true",DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_CONNECT_ACTIVE_VERSION:"v1",DUMICH_CONNECT_KEYS_JSON:JSON.stringify({v1:randomBytes(32).toString("hex")})};
const scope={tenantId:"tenant-a",objectId:randomUUID(),connectionId:randomUUID(),provider:"telegram"};
const data={restaurant:"Restaurant A",kind:"assigned",boardId,taskId};
test("private opt-in parses only exact human commands and never returns raw code",()=>{
 const code=randomBytes(32).toString("base64url"),m={chat:{id:1001,type:"private"},from:{id:1001,is_bot:false},text:"/start "+code};
 assert.deepEqual(parsePrivateCommand({message:m}),{chatId,operation:"start",codeDigest:createHash("sha256").update(code).digest("hex")});
 for(const v of [{...m,chat:{id:1001,type:"group"}},{...m,from:{id:1002,is_bot:false}},{...m,from:{id:1001,is_bot:true}},{...m,text:"hello"},{...m,text:"/start invalid"}])assert.equal(parsePrivateCommand({message:v}),null);
 assert.equal(parsePrivateCommand({message:{...m,text:"/stop"}}).operation,"stop");
});
test("sender pins bot identity, private chat, no markup; only explicit rate limit retries",async()=>{
 let calls=0;
 const run=(fetchImpl,extra={})=>sendConnectedNotification({token,botId,chatId,text:"fixture",fetchImpl,...extra});
 assert.equal((await run(async()=>{calls++;throw Error();},{botId:"999"})).status,"failed");assert.equal(calls,0);
 assert.equal((await run(async()=>{calls++;throw Error();},{chatId:"-1001"})).status,"failed");assert.equal(calls,0);
 const sent=await run(async(url,opt)=>{assert.match(url,/^https:\/\/api\.telegram\.org\/bot/);assert.equal(opt.redirect,"error");assert.equal(JSON.parse(opt.body).parse_mode,undefined);assert.equal(JSON.parse(opt.body).chat_id,chatId);return resp({ok:true,result:receipt});});
 assert.deepEqual(sent,{status:"sent",messageId:1});
 for(const patch of [{message_id:0},{message_id:-1},{chat:{type:"private",id:2}},{from:{id:5,is_bot:true}},{chat:null}])
  assert.equal((await run(async()=>resp({ok:true,result:{...receipt,...patch}}))).status,"uncertain");
 assert.deepEqual(await run(async()=>resp({ok:false,parameters:{retry_after:20}},429)),{status:"retry",retryAfter:20});
 assert.equal((await run(async()=>resp({ok:false},403))).status,"failed");
 assert.equal((await run(async()=>resp({ok:false},500))).status,"uncertain");
 assert.equal((await run(async()=>{throw Error("network");})).status,"uncertain");
 assert.equal((await run(async()=>resp({ok:true}))).status,"uncertain");
});
test("report identifies snapshot and never claims today's completed count",()=>{
 const txt=formatNotification({kind:"daily_report",restaurant:"A",timezone:"Europe/Moscow",localDay:"2026-12-13",stats:{total:10,open:7,overdue:2,done:3,createdToday:4}});
 assert.match(txt,/Выполнено \(текущий статус\): 3/);assert.match(txt,/Просрочено: 2/);
 assert.match(formatNotification(data),new RegExp(taskId));
});
test("worker uses scoped vault, revalidates immediately before sending and cancels revoked delivery",async()=>{
 for(const revoked of [false,true]){
 const envelope=vaultFor(env).seal(scope,{token}),claim={tenantId:scope.tenantId,id:randomUUID(),claimId:randomUUID()};
 let claims=0,reads=0,sends=0,finished;
 const payload={scope,envelope,botId,chatId,data};
 const pool={query:async(sql,args)=>{let result;if(sql.includes("notify_plan"))result=1;else if(sql.includes("notify_claim"))result=claims++?null:claim;else if(sql.includes("notify_payload"))result=++reads===2&&revoked?null:payload;else if(sql.includes("notify_finish")){finished=args;result=true;}else throw Error(sql);return {rows:[{result}]};}};
 const counts=await runConnectedNotifications({pool,env,fetchImpl:async()=>{sends++;return resp({ok:true,result:receipt});}});
 assert.equal(sends,revoked?0:1);assert.equal(finished[5],revoked?null:1);assert.equal(finished[3],revoked?"cancelled":"sent");assert.equal(counts[revoked?"cancelled":"sent"],1);
 }
 await assert.rejects(runConnectedNotifications({pool:{},env:{...env,DUMICH_DEPLOYMENT_ENV:"production"}}),/feature_disabled/);
});

test("director notification distinguishes submitted reports, completion and acceptance",()=>{
 const d={kind:"daily_report",restaurant:"Fixture",localDay:"2026-12-15",timezone:"Europe/Moscow",
  stats:{total:10,open:2,overdue:1,done:8,createdToday:0},flow:{completed:2,accepted:1,submitted:3,returned:1}};
 assert.match(formatNotification(d),/Переходов в выполненные: 2 · из них принято: 1/);
 assert.throws(()=>formatNotification({...d,flow:{...d.flow,accepted:3}}));
});
