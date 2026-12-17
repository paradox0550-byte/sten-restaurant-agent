// Only the disposable PostgreSQL fixture from CI. No TCP, provider or working data.
import assert from "node:assert/strict";
import {randomBytes,randomUUID,createHash,generateKeyPairSync,sign} from "node:crypto";
import pg from "pg";
import {telegramAdmin} from "../src/api/telegram-handler.js";
import {createPostgresTaskBoardRepository} from "../src/core/postgres-task-board-repository.js";
import {runTelegramDispatch} from "../src/integrations/telegram/dispatch-worker.js";
import {connectedTelegramWebhook} from "../src/integrations/connect-telegram.js";
import {captureTaskReply} from "../src/integrations/telegram/task-reply-storage.js";
import {handleGatewayFront,handleGatewayBackend,GATEWAY_BACKEND} from "../src/api/mcp-compatibility-gateway.js";
import {neonRoot} from "../src/api/mcp-delegated-auth.js";
import {handleMcpLinkAdmin} from "../src/api/mcp-delegated-link.js";
const host=process.argv[2];
assert.match(host,/^\/tmp\/tmp\.[a-zA-Z0-9]+(?:\/pg)?$/);
const cfg={host,user:"postgres",database:process.argv[3]==="cycle"?"cycle":"neondb",port:5432,ssl:false};
const db=new pg.Pool(cfg),pool=new pg.Pool({...cfg,options:"-c role=dumich_app_dev"}),enginePool=new pg.Pool({...cfg,options:"-c role=dumich_engine_worker"});
const connectionId="70000000-0000-4000-8000-000000000001",objectId="10000000-0000-4000-8000-000000000001",boardId="60000000-0000-4000-8000-000000000001";
const tenantId="tenant-a",secret=randomBytes(32).toString("base64url"),hash=createHash("sha256").update(secret).digest("hex");
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_TELEGRAM_REPLY_ACTIVE_KEY:"first",DUMICH_TELEGRAM_REPLY_KEYS_JSON:JSON.stringify({first:randomBytes(32).toString("base64"),second:randomBytes(32).toString("base64")})};
for(const flag of ["CONNECT","CONNECT_TELEGRAM","TELEGRAM","TELEGRAM_MULTI_CHAT","TELEGRAM_DISPATCH","TELEGRAM_CARDS","TELEGRAM_REPLY_STORAGE","MCP_TELEGRAM_METADATA","MCP_TELEGRAM_REPLY_READ","MCP_BUSINESS_READ","MCP_ACCESS","TASK_BOARDS","TASK_EVENTS","ORGANIZATION"])env["DUMICH_"+flag+"_ENABLED"]="true";
env.DUMICH_TELEGRAM_REPLY_PURGE_READY="true";
const admin={id:"alice",tenantId,role:"owner"},staff={id:"fixture-staff",tenantId,role:"manager"};
const manager=createPostgresTaskBoardRepository({pool,actor:admin}),employee=createPostgresTaskBoardRepository({pool,actor:staff});
const actorQuery=async(actor,sql,params=[])=>{
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[tenantId,actor.id]);
  const {rows}=await c.query(sql,params);await c.query("COMMIT");return rows[0]?.result;
 }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
};
async function testPrivateDelivery(runId){
 // Same employee on two boards. The director chooses the second group, not the bot's primary chat.
 const secondObject="10000000-0000-4000-8000-000000000002",secondBoard="60000000-0000-4000-8000-000000000002";
 await db.query("INSERT INTO dumich_tasks.members(tenant_id,board_id,actor_id,slot,role) VALUES($1,$2,$3,1,'owner')",[tenantId,secondBoard,admin.id]);
 await actorQuery(admin,"SELECT dumich_connect.notify_admin('enroll',$1,$2)",[connectionId,{digest:"e".repeat(64)}]);
 assert.ok(await actorQuery(admin,"SELECT dumich_connect.notify_private($1,$2,'111',$3,'start') result",[connectionId,hash,"e".repeat(64)]));
 await actorQuery(admin,"SELECT dumich_telegram.configure_chat('-789',true,true)");
 for(const [object,name,chat] of [[objectId,"Ресторан Тед","-123"],[secondObject,"Гранд Фуд","-789"]]){
  await db.query("UPDATE dumich_org.objects SET name=$1 WHERE tenant_id=$2 AND object_id=$3",[name,tenantId,object]);
  await actorQuery(admin,"SELECT dumich_connect.set_telegram_chat($1,5,$2,true,$3)",[connectionId,chat,object]);
  await actorQuery(admin,"SELECT dumich_connect.manage_external_contacts('save',$1,$2,'cook123','Fixture cook','kitchen')",[connectionId,chat]);
 }
 const flags={...env,DUMICH_CONNECT_NOTIFY_ENABLED:"true",DUMICH_TELEGRAM_EXTERNAL_TASKS_ENABLED:"true"};
 const webhook=update=>connectedTelegramWebhook({id:connectionId,pool,env:flags,ensureTaskDelivery:async()=>true,
  request:new Request("https://fixture.invalid/webhooks/telegram/"+connectionId,{method:"POST",headers:{"x-telegram-bot-api-secret-token":secret},body:JSON.stringify(update)}),
  readJson:r=>r.json(),json:(body,status=200)=>{assert.equal(status,200);return body;}});
 const from={id:111,is_bot:false},chat={id:111,type:"private"};
 const draft=await webhook({update_id:901,message:{message_id:91,chat,from,text:"#ГрандФуд @cook123 проверить меню завтра в 12:00"}});
 assert.equal(draft.method,"sendMessage");assert.equal(draft.chat_id,"111");
 const data=draft.reply_markup.inline_keyboard[0][0].callback_data;
 assert.match(data,/^d4:c:/);
 const click=update_id=>webhook({update_id,callback_query:{id:String(update_id),from,data,message:{message_id:92,chat,from:{id:12345,is_bot:true},text:draft.text}}});
 const tasks=async()=> (await db.query("SELECT task_id FROM dumich_tasks.tasks WHERE tenant_id=$1 AND board_id=$2 AND title=$3",[tenantId,secondBoard,"#ГрандФуд проверить меню"])).rows;
 const dispatchRows=async()=> (await db.query("SELECT task_id,chat_id,state,telegram_message_id FROM dumich_connect.telegram_task_dispatch WHERE tenant_id=$1 AND external_username='cook123'",[tenantId])).rows;
 assert.equal((await tasks()).length,0);assert.deepEqual(await dispatchRows(),[]);
 const answers=await Promise.all([click(902),click(903)]);
 for(const answer of answers)assert.equal(answer.method,"answerCallbackQuery");
 const created=await tasks();assert.equal(created.length,1);
 const expected={task_id:created[0].task_id,chat_id:"-789"};
 assert.deepEqual(await dispatchRows(),[{...expected,state:"pending",telegram_message_id:null}]);
 let sends=0;
 const dispatch=()=>runTelegramDispatch({enginePool,pool,runId,env:flags,
  runtimeFactory:()=>({withActiveConnection:async(id,provider,work)=>work({row:{tenant_id:tenantId,object_id:objectId,revision:5},credentials:{token:"12345:"+"x".repeat(30)},assertCurrent:async()=>{}})}),
  fetchImpl:async(url,init)=>{
   const body=JSON.parse(init.body);
   assert.equal(String(body.chat_id),"-789");
   if(url.endsWith("/getChatMember"))return Response.json({ok:true,result:{status:"administrator",user:{id:12345,is_bot:true}}});
   assert.ok(url.endsWith("/sendMessage"));assert.match(body.text,/@cook123/);assert.match(body.text,/Гранд Фуд/);
   sends++;return Response.json({ok:true,result:{message_id:74,chat:{id:-789}}});
  }});
 assert.equal((await dispatch()).sent,1);
 await click(902);
 assert.equal((await dispatch()).sent,0);assert.equal(sends,1);
 assert.deepEqual(await tasks(),created);
 assert.deepEqual(await dispatchRows(),[{...expected,state:"sent",telegram_message_id:"74"}]);
 console.log("PASS private Telegram confirmation, concurrent clicks, group routing and single dispatch (mock Telegram API)");
}
try{
 assert.equal((await pool.query("select current_user")).rows[0].current_user,"dumich_app_dev");
 await db.query("SELECT 1 FROM dumich_tasks.tasks WHERE task_id='90000000-0000-4000-8000-000000000001'").then(r=>assert.equal(r.rowCount,1));
 // The minimal 008 test schema omits the normal runtime membership read policy.
 await db.query(`GRANT SELECT ON public.dumrauf_auth_memberships TO dumich_app_dev;
 ALTER TABLE public.dumrauf_runtime_audit ADD COLUMN event_id uuid DEFAULT gen_random_uuid();
 GRANT INSERT,SELECT(event_id) ON public.dumrauf_runtime_audit TO dumich_app_dev;
 CREATE POLICY cycle_audit ON public.dumrauf_runtime_audit TO dumich_app_dev
 USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
 CREATE POLICY cycle_membership ON public.dumrauf_auth_memberships FOR SELECT TO dumich_app_dev
 USING(tenant_id=current_setting('app.tenant_id',true) AND auth_user_id=current_setting('app.actor_id',true));
 INSERT INTO public.dumrauf_auth_memberships VALUES ('fixture-staff','tenant-a','manager','active');`);
 await db.query("UPDATE dumich_connect.telegram_webhooks SET secret_digest=$1 WHERE connection_id=$2",[hash,connectionId]);
 await actorQuery(admin,"SELECT dumich_tasks.manage_member($1,$2,'add','editor')",[boardId,staff.id]);
 await actorQuery(staff,"SELECT dumich_connect.notify_admin('enroll',$1,$2)",[connectionId,{digest:"d".repeat(64)}]);
 assert.ok(await actorQuery(staff,"SELECT dumich_connect.notify_private($1,$2,'456',$3,'start') result",[connectionId,hash,"d".repeat(64)]));
 const consent=(actor,op,g=null)=>actorQuery(actor,"SELECT dumich_telegram.reply_consent($1,$2,'-123',$3,30) result",[op,connectionId,g]);
 await consent(admin,"enable");
 const group=(await consent(staff,"list")).groups[0].groupId;
 await consent(staff,"opt_in",group);
 await actorQuery(admin,"SELECT dumich_business.chatgpt_set_access($1,ARRAY['tasks','communications'],7)",[objectId]);
 const input={boardId,title:"Synthetic check",assigneeId:staff.id,plan:{source:{kind:"manual",id:randomUUID()},objectId,dueDate:"2029-01-01",criterion:"Inspect sample",priority:"high"}};
 const [one,two]=await Promise.all([manager.createTask(input),manager.createTask(input)]);
 assert.equal(one.id,two.id);assert.equal([one,two].filter(t=>t.duplicate).length,1);
 assert.equal((await manager.createTask({...input,title:"Changed"})).conflict,true);
 const telegram=(path,body)=>telegramAdmin({path,pool,actor:admin,connected:true,dispatch:true,readJson:r=>r.json(),json:(body,status=200)=>Response.json(body,{status}),
  request:new Request("https://fixture.invalid"+path,body?{method:"POST",body:JSON.stringify(body)}:{})});
 const choices=await (await telegram("/v1/telegram")).json();
 const choice=choices.boards.find(b=>b.board_id===boardId);
 assert.ok(choice.recipients.includes(staff.id)&&choice.destinations.some(d=>d.chatId==="-123"));
 const route=managerId=>telegram("/v1/telegram/route",{chatId:"-123",department:"kitchen",boardId,managerId});
 assert.equal((await route("other")).status,403);
 assert.equal((await route(staff.id)).status,200);
 assert.ok((await pool.query("SELECT dumich_connect.accept_telegram($1,$2,'-123','81','81','kitchen','normal') ok",[connectionId,hash])).rows[0].ok);
 const path="/v1/telegram/approve";
 const approve=overrides=>telegramAdmin({path,pool,actor:admin,connected:true,dispatch:true,readJson:r=>r.json(),json:(body,status=200)=>Response.json(body,{status}),
  request:new Request("https://fixture.invalid"+path,{method:"POST",body:JSON.stringify({chatId:"-123",messageId:"81",title:input.title,boardId,objectId,
  managerId:staff.id,connectionId,revision:5,priority:"high",dueDate:input.plan.dueDate,criterion:input.plan.criterion,send:true,confirm:true,...overrides})})});
 assert.equal((await approve({confirm:false})).status,400);
 assert.equal((await approve({managerId:"other"})).status,403);
 assert.equal((await approve({revision:4})).status,403);
 const approved=await approve({});
 assert.equal(approved.status,200);
 const {taskId,queued}=await approved.json(),runId=randomUUID();
 assert.ok(queued&&taskId);
 assert.equal((await approve({})).status,403);
 const engine=async(sql,params)=>(await enginePool.query(sql,params)).rows[0].result;
 assert.ok(await engine("SELECT dumich_connect.engine_lease('acquire',$1) result",[runId]));
 let sends=0;
 const dispatch=()=>runTelegramDispatch({enginePool,pool,runId,env,fetchImpl:()=>assert.fail("no network"),
  runtimeFactory:()=>({withActiveConnection:async(id,provider,work)=>work({row:{tenant_id:tenantId,object_id:objectId,revision:5},credentials:{token:"12345:fixture"},assertCurrent:async()=>{}})}),
  gatewayFactory:()=>({verifyTaskRecipient:async({recipientId})=>{assert.equal(recipientId,"456");return {assigneeName:"Fixture"};},
   publishApprovedTask:async d=>{assert.equal(d.id,taskId);sends++;return {messageId:71,kind:"text",late:false};}})});
 assert.equal((await dispatch()).sent,1);assert.equal((await dispatch()).sent,0);assert.equal(sends,1);
 await manager.move({boardId,taskId,status:"in_progress",revision:0});
 await new Promise(resolve=>setTimeout(resolve,1100));
 const chat={type:"supergroup",id:-123};
 const message={message_id:72,chat,from:{id:456,is_bot:false},date:Math.floor(Date.now()/1000),text:"Готово. SYNTHETIC",reply_to_message:{message_id:71,chat,from:{is_bot:true,id:12345}}};
 const capture=m=>captureTaskReply({pool,env,id:connectionId,secret,update:{update_id:333,message:m}});
 assert.equal(await capture({...message,from:{is_bot:false,id:999}}),false);
 assert.equal(await capture(message),true);assert.equal(await capture(message),false);
 await db.query(`INSERT INTO dumich_telegram.task_replies SELECT tenant_id,consent_id,connection_id,chat_id,'73',board_id,task_id,assignment_epoch,
  now()-interval '31 days',now()-interval '1 day',key_version,iv,ciphertext,tag FROM dumich_telegram.task_replies`);
 assert.equal(await engine("SELECT dumich_telegram.purge_expired_replies($1) result",[runId]),1);
 // Test the complete signed profile against PostgreSQL. The issuer, transport and actor are synthetic.
 const {publicKey,privateKey}=generateKeyPairSync("ed25519"),kid="fixture",iat=Math.floor(Date.now()/1000);
 const enc=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
 const raw=enc({alg:"EdDSA",typ:"at+jwt",kid})+"."+enc({iss:neonRoot.issuer,client_id:neonRoot.client,
  aud:neonRoot.resource,sub:"fixture-owner",scope:"openid",iat,exp:iat+600});
 const token=raw+"."+sign(null,Buffer.from(raw),privateKey).toString("base64url");
 globalThis.fetch=async url=>{
  assert.equal(String(url),neonRoot.jwks);
  return Response.json({keys:[{...publicKey.export({format:"jwk"}),alg:"EdDSA",kid}]});
 };
 Object.assign(env,{DUMICH_MCP_GATEWAY_PROFILE:"neon",DUMICH_MCP_GATEWAY_SHARED_KEY:randomBytes(32).toString("base64"),
  DUMICH_MCP_GATEWAY_CLIENT_ID:neonRoot.client,DUMICH_MCP_GATEWAY_FRONT_ENABLED:"true",DUMICH_MCP_GATEWAY_BACKEND_ENABLED:"true",
  DUMICH_MCP_EXTERNAL_ISSUER_ENABLED:"true",DUMICH_MCP_RESOURCE_URL:neonRoot.resource,DUMICH_MCP_AUTHORIZATION_SERVER:neonRoot.issuer,
  DUMICH_MCP_EXTERNAL_JWKS_URL:neonRoot.jwks,DUMICH_MCP_EXTERNAL_CLIENT_ID:neonRoot.client});
 const link=body=>handleMcpLinkAdmin({request:new Request("https://fixture.invalid/link",{method:"POST",body:JSON.stringify({confirm:true,...body})}),
  pool,actor:admin,env,json:(r,status=200)=>Response.json(r,{status}),readJson:r=>r.json()});
 let replay;
 const rpc=async(name,args)=>{
  const request=new Request(neonRoot.resource,{method:"POST",headers:{authorization:"Bearer "+token},
   body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})});
  const res=await handleGatewayFront({request,env,fetchImpl:async(url,init)=>{
   assert.equal(url,GATEWAY_BACKEND);
   replay=()=>handleGatewayBackend({request:new Request(url,init),pool,env});
   return replay();
  }});
  assert.equal(res.status,200);return res.json();
 };
 const read=async(name,args)=>{
  const body=await rpc(name,args);assert.equal(body.result?.isError,false);return JSON.parse(body.result.content[0].text);
 };
 assert.ok((await rpc("dumich_tasks",{objectId})).error);
 const {code}=await (await link({op:"issue"})).json();
 const {fingerprint}=await read("dumich_link_account",{code});
 assert.equal((await replay()).status,401);
 assert.equal((await rpc("dumich_link_account",{code})).result.isError,true);
 assert.equal((await link({op:"confirm",fingerprint})).status,400);
 assert.equal((await link({op:"confirm",fingerprint,businessRead:true,telegramRead:true})).status,200);
 env.DUMICH_TELEGRAM_REPLY_ACTIVE_KEY="second";
 const replies=()=>read("dumich_task_responses",{objectId,taskId});
 const response=(await replies()).responses[0];
 assert.equal(response.untrustedText,message.text);assert.equal(response.resultAccepted,false);
 await employee.submit({boardId,taskId,revision:1,note:"Synthetic evidence",photo:{width:1,height:1,rgb:"ABEi"}});
 await manager.reviewAudit({boardId,taskId,revision:2,decision:"return",evidence:"Repeat"});
 await employee.submit({boardId,taskId,revision:3,note:"Corrected"});
 await manager.reviewAudit({boardId,taskId,revision:4,decision:"accept",evidence:"Checked"});
 const tasks=await read("dumich_tasks",{objectId});
 assert.ok(tasks.boards.flatMap(b=>b.tasks).some(t=>t.id===taskId&&t.status==="done"));
 const today=new Date().toISOString().slice(0,10);
 const issues=await read("dumich_telegram_issues",{objectId,start:today,end:today});
 assert.ok(issues.items.some(i=>i.taskId===taskId));
 const report=await read("dumich_daily_report",{objectId});
 assert.equal(report.dailyFlow.accepted,1);assert.equal(report.dailyFlow.returned,1);
 assert.equal(report.dailyFlow.submitted,2);assert.equal(report.dailyFlow.completed,1);
 const logs=(await db.query("SELECT metadata FROM public.dumrauf_runtime_audit")).rows;
 assert.ok(logs.length>4&&!JSON.stringify(logs).includes("SYNTHETIC"));
 await db.query("REVOKE INSERT ON public.dumrauf_runtime_audit FROM dumich_app_dev");
 assert.equal((await rpc("dumich_tasks",{objectId})).result?.isError,true);
 await db.query("GRANT INSERT ON public.dumrauf_runtime_audit TO dumich_app_dev");
 await testPrivateDelivery(runId);
 await db.query("UPDATE dumich_telegram.chats SET enabled=false WHERE tenant_id=$1",[tenantId]);
 assert.equal((await replies()).responses.length,0);
 await consent(staff,"stop",group);
 assert.equal((await db.query("SELECT FROM dumich_telegram.task_replies")).rowCount,0);
 await consent(admin,"disable");
 assert.equal((await link({op:"revoke"})).status,200);
 assert.ok((await rpc("dumich_tasks",{objectId})).error);
 console.log("PASS synthetic decision, concurrent retry, worker, card reply, key rotation, MCP, return, acceptance, day events and revocation");
}finally{await Promise.all([pool.end(),db.end(),enginePool.end()]);}
