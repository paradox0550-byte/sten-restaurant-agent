import test from "node:test";
import assert from "node:assert/strict";
import {handleDumichMcp} from "../src/api/dumich-mcp-handler.js";
import {createDumraufApiHandler} from "../src/api/handler.js";
import {BUSINESS_READ_SCOPE,hasBusinessReadScope,businessSpecs,summarizeTaskExecution,buildDirectorReport,safeTaskEvidence} from "../src/api/dumich-mcp-business.js";
const a="10000000-0000-4000-8000-000000000001",b="20000000-0000-4000-8000-000000000001";
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_MCP_BUSINESS_READ_ENABLED:"true",DUMICH_MCP_ACCESS_ENABLED:"true",DUMICH_ORGANIZATION_ENABLED:"true",DUMICH_BUSINESS_ENABLED:"true"};
const actor={tenantId:"tenant-a",actorId:"alice",role:"owner",businessAuthorized:true};
const args={objectId:a,start:"2026-12-01",end:"2026-12-14"};
const fixture=({foreign=false,auditFail=false,sections=["finance","operations"],revoked=false,taskRows=[],connections=[],facts=null,telegram=null,draftBoard="board-a",draftRoutes=[]}={})=>{
 const calls=[],events=[];let reads=0;
 const pool={query:async()=>({rows:[{connectivity_check:1}]}),connect:async()=>({release(){},async query(sql,values=[]){
 calls.push({sql,values});
 if(/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config)/.test(sql))return {rows:[]};
 if(sql.includes("chatgpt_permissions"))return {rows:[{result:revoked&&++reads>1?[]:[{objectId:a,sections,expiresAt:"2099-01-01"}]}]};
 if(sql.includes("FROM dumich_org.organizations"))return {rows:[{id:"tenant-a",name:"Fixture organization"}]};
 if(sql.includes("FROM dumich_org.companies"))return {rows:[{id:"company-a",name:"Fixture company"}]};
 if(sql.includes("FROM dumich_org.objects"))return {rows:[{id:a,name:"Fixture restaurant",kind:"restaurant",active:true,companyId:"company-a",timezone:"Europe/Moscow"}]};
 if(sql.includes("SELECT 1 FROM public.dumrauf_auth_memberships"))return {rowCount:1,rows:[{}]};
 if(sql.includes("FROM dumich_tasks.boards")){
  const rows=[{id:draftBoard,title:"Fixture board",objectId:a,role:"owner"},{id:"board-b",title:"Private other board",objectId:b,role:"owner"}];
  return {rowCount:values.length===3?1:rows.length,rows:values.length===3?rows.filter(x=>x.id===values[1]):rows};
 }
 if(sql.includes("FROM dumich_tasks.lifecycle_events")){
  assert.deepEqual(values,["tenant-a",a,["board-a"],"2026-12-15","Europe/Moscow","2026-12-14T22:00:00.000Z"]);
  return {rows:[{event:"created",n:3},{event:"submitted",n:2},{event:"returned",n:1}]};
 }
 if(sql.includes("FROM dumich_tasks.tasks"))return {rows:taskRows};
 if(sql.includes("FROM dumich_tasks.members"))return {rows:[]};
 if(sql.includes("dumich_connect.manage")){assert.equal(values[0],"list");return {rows:[{result:{objects:[{id:a},{id:b}],connections,events:[]}}]};}
 if(sql.includes("dumich_connect.board_delivery_status"))return {rows:[{result:{routes:draftRoutes}}]};
 if(sql.includes("dumich_connect.connection_facts"))return {rows:[{result:facts}]};
 if(sql.includes("dumich_telegram.mcp_issue_snapshot"))return {rows:[{result:telegram}]};
 if(sql.includes("dumich_business.list_records"))return {rows:[{result:{total:1,records:[{id:"record-1",objectId:foreign?b:a,workDate:"2026-12-14",status:"done",title:"PRIVATE_TITLE",payload:{revenue:6500000,cost:2100000,labor:2000000,rent:650000,other:850000,currency:"RUB",taxBasis:"Без НДС",source:"PRIVATE_NOTE",password:"PRIVATE_SECRET"}}]}}]};
 throw Error("Unexpected SQL");
 }})};
 return {pool,calls,events,audit:{async write(event){if(auditFail)throw Error("audit unavailable");events.push(event);}}};
};
const rpc=(method,params={})=>new Request("https://api.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
const invoke=async(f,method,params={},over={})=>(await (await handleDumichMcp({request:rpc(method,params),...actor,env,pool:f.pool,rawPool:f.pool,audit:f.audit,...over})).json());
const call=(f,name,arguments_,over)=>invoke(f,"tools/call",{name,arguments:arguments_},over);
const unwrap=r=>JSON.parse(r.result.content[0].text);
test("explicit scoped OAuth required; no additional tools for legacy service, manager, production or disabled feature",async()=>{
 assert.equal(hasBusinessReadScope({scope:"openid"}),false);
 assert.equal(hasBusinessReadScope({scope:"openid "+BUSINESS_READ_SCOPE}),true);
 assert.equal(hasBusinessReadScope({scope:BUSINESS_READ_SCOPE+".extra"}),false);
 for(const over of [{businessAuthorized:false},{role:"manager"},{role:"service"},{env:{...env,DUMICH_DEPLOYMENT_ENV:"production"}},{env:{...env,DUMICH_MCP_BUSINESS_READ_ENABLED:"false"}}]){
  const f=fixture(),list=await invoke(f,"tools/list",{},over);
  assert.equal(list.result.tools.some(x=>x.name==="dumich_business_list"),false);
  assert.equal((await call(f,"dumich_finance",args,over)).error.code,-32602);
  assert.equal(f.calls.length,0);
 }
 const f=fixture(),list=await invoke(f,"tools/list");
 assert.equal(list.result.tools.length,6+businessSpecs.length-2);
 assert.ok(list.result.tools.every(t=>t.annotations.readOnlyHint));
 assert.ok(list.result.tools.find(t=>t.name==="dumich_finance").securitySchemes[0].scopes.includes(BUSINESS_READ_SCOPE));
});
test("list, finance and journal access use authenticated organization and omit free text and secrets",async()=>{
 const f=fixture(),list=unwrap(await call(f,"dumich_business_list",{}));
 assert.equal(list.objects[0].id,a);
 const response=await call(f,"dumich_finance",args),r=unwrap(response);
 assert.equal(response.result.isError,false);
 assert.equal(r.object.id,a);
 assert.equal(r.total,1);
 assert.equal(r.records[0].metrics[3].value,900000);
 assert.equal(JSON.stringify(r).includes("PRIVATE_"),false);
 assert.ok(f.calls.some(c=>c.sql==="BEGIN READ ONLY"));
 assert.ok(f.calls.some(c=>c.values.includes("tenant-a")&&c.values.includes("alice")));
 assert.ok(f.calls.some(c=>c.sql.includes("list_records")&&c.values[1]===a));
 assert.equal(f.events.length,2);
 assert.equal(f.events[1].metadata.objectId,a);
 assert.ok(!JSON.stringify(f.events).includes("PRIVATE_"));
});
test("cross-tenant arguments, unknown fields, invalid periods and scope mismatch fail closed",async()=>{
 for(const bad of [{...args,tenantId:"tenant-b"},{...args,objectId:b},{...args,end:"2027-12-31"},{...args,start:"2026-02-30"}]){
  const f=fixture(),r=await call(f,"dumich_finance",bad);
  assert.equal(r.result.isError,true);
  assert.ok(!f.calls.some(c=>c.sql.includes("list_records")));
 }
 const foreign=fixture({foreign:true});
 assert.equal((await call(foreign,"dumich_finance",args)).result.isError,true);
 const failed=fixture({auditFail:true});
 assert.equal((await call(failed,"dumich_finance",args)).result.isError,true);
});
test("actual HTTP handler accepts only a correctly signed resource token carrying the read scope",async()=>{
 const issuer="https://mcp-business-auth.example/neondb/auth",audience="https://api.example/mcp";
 const pair=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
 const jwk={...await crypto.subtle.exportKey("jwk",pair.publicKey),kid:"mcp-business-fixture"};
 const encode=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const token=async(over={})=>{
  const head=encode({alg:"EdDSA",kid:jwk.kid});
  const body=encode({iss:issuer,sub:"alice",aud:audience,exp:Math.floor(Date.now()/1000)+300,scope:"openid",...over});
  const data=head+"."+body;
  return data+"."+Buffer.from(await crypto.subtle.sign("Ed25519",pair.privateKey,new TextEncoder().encode(data))).toString("base64url");
 };
 const old=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({keys:[jwk]}));
 try{
  const pool={query:async()=>({rows:[]}),connect:async()=>({release(){},async query(sql){
   if(sql.includes("FROM public.dumrauf_auth_memberships"))return {rows:[{tenant_id:"tenant-a",role:"owner"}]};
   return {rows:[]};
  }})};
  const handler=createDumraufApiHandler({pool,env:{...env,DUMRAUF_API_TOKEN:"fixture-service",DUMRAUF_TENANT_ID:"tenant-a",DUMICH_MCP_RESOURCE_URL:audience,DUMICH_MCP_AUTHORIZATION_SERVER:issuer}});
  const req=t=>new Request(audience,{method:"POST",headers:{authorization:"Bearer "+t},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})});
  for(const t of ["fixture-service",await token()]){
   const r=await handler(req(t));assert.equal(r.status,200);
   assert.equal((await r.json()).result.tools.some(x=>x.name==="dumich_business_list"),false);
  }
  const allowed=await handler(req(await token({scope:"openid "+BUSINESS_READ_SCOPE})));
  assert.equal(allowed.status,200);
  assert.ok((await allowed.json()).result.tools.some(x=>x.name==="dumich_business_list"));
  assert.equal((await handler(req(await token({aud:"dumich-core",scope:BUSINESS_READ_SCOPE})))).status,401);
 }finally{globalThis.fetch=old;}
});

test("application consent restricts sections, object lists and audit; revocation during read blocks response",async()=>{
 const f=fixture({sections:["operations"]});
 assert.equal((await call(f,"dumich_finance",args)).result.isError,true);
 assert.ok(!f.calls.some(c=>c.sql.includes("list_records")));
 const audit=unwrap(await call(f,"dumich_business_audit",args));
 assert.deepEqual(Object.keys(audit.sections),["operations"]);
 const rev=fixture({revoked:true});
 assert.equal((await call(rev,"dumich_finance",args)).result.isError,true);
 assert.equal(rev.events.length,0);
 const off=fixture();
 assert.equal((await call(off,"dumich_finance",args,{env:{...env,DUMICH_MCP_ACCESS_ENABLED:"false"}})).error.code,-32602);
});

test("task MCP exposes scoped deadlines and review counts without task text or employee identifiers",async()=>{
 const f=fixture({sections:["tasks"],taskRows:[
 {id:"task-a",title:"PRIVATE_TITLE",status:"review",assigneeId:"PRIVATE_EMPLOYEE",dueAt:"2026-12-01T20:59:59Z",auditData:{sourceStatus:"✅ Выполнена",priority:"high",criterion:"PRIVATE_CRITERION"}},
 {id:"task-b",status:"new",dueAt:null},{id:"task-c",status:"done",dueAt:"2026-12-01T20:59:59Z"}]});
 const r=unwrap(await call(f,"dumich_tasks",{objectId:a},{env:{...env,DUMICH_TASK_BOARDS_ENABLED:"true"},clock:()=>"2026-12-15T00:00:00Z"}));
 assert.equal(r.boards.length,1);assert.equal(r.boards[0].tasks[0].overdue,true);assert.equal(r.boards[0].tasks[0].reportedComplete,true);assert.equal(r.boards[0].tasks[1].overdue,null);assert.equal(r.boards[0].tasks[2].overdue,false);
 assert.equal(r.boards[0].summary.overdueAmongReturned,1);assert.equal(r.boards[0].summary.reviewAmongReturned,1);assert.ok(!JSON.stringify(r).includes("PRIVATE_"));
 assert.ok(f.events.length===1);
});
test("integration MCP returns current-revision sanitized facts; missing facts stay unknown",async()=>{
 const c={connection_id:"connection-a",object_id:a,provider:"remarked",revision:35,configured:true,enabled:true,state:"verified",external_id:"PRIVATE_POINT",schedule:{enabled:true,interval_minutes:300,failures:0}};
 const f=fixture({sections:["integrations"],connections:[c,{...c,connection_id:"connection-b",object_id:b},{...c,provider:"telegram",connection_id:"connection-c",revision:6}],facts:{"connection-a":{revision:35,syncAt:"2026-12-14T20:00:00Z",through:"2026-12-14",coverage:{recent:30,archive:60,expected:1000},lastEvent:{outcome:"success",raw:"PRIVATE_TOKEN"}},"connection-c":{revision:5,telegram:{registered:true}}}});
 const r=unwrap(await call(f,"dumich_integrations",{objectId:a},{env:{...env,DUMICH_CONNECT_ENABLED:"true"}}));
 assert.equal(r.connections.length,2);assert.equal(r.connections[0].history.recentDays,30);assert.equal(r.connections[0].lastSyncAt,"2026-12-14T20:00:00.000Z");assert.equal(r.connections[1].factsAvailable,false);assert.equal(r.connections[1].telegram,null);assert.ok(!JSON.stringify(r).includes("PRIVATE_"));
 assert.equal((await call(f,"dumich_integrations",{objectId:b},{env:{...env,DUMICH_CONNECT_ENABLED:"true"}})).result.isError,true);
});


test("task execution summary includes current workload, priorities, unknown deadlines and safe review status",async()=>{
 const f=fixture({sections:["tasks"],taskRows:[
 {id:"task-a",title:"PRIVATE_TITLE",status:"review",assigneeId:"PRIVATE_EMPLOYEE_A",dueAt:"2026-12-14T20:00:00Z",auditData:{priority:"high",sourceStatus:"✅ Выполнена"}},
 {id:"task-b",status:"new",assigneeId:"PRIVATE_EMPLOYEE_A",dueAt:null,auditData:{priority:"critical"}},
 {id:"task-c",status:"in_progress",assigneeId:"PRIVATE_EMPLOYEE_B",dueAt:"2026-12-15T12:00:00Z",auditData:{priority:"normal"}},
 {id:"task-d",status:"new",assigneeId:null,dueAt:null},
 {id:"task-e",status:"done",assigneeId:"PRIVATE_EMPLOYEE_B",dueAt:"2026-12-14T12:00:00Z",auditData:{priority:"critical"}},
 {id:"task-f",status:"unknown",assigneeId:"PRIVATE_EMPLOYEE_C"}
 ]});
 const r=unwrap(await call(f,"dumich_tasks",{objectId:a},{env:{...env,DUMICH_TASK_BOARDS_ENABLED:"true"},clock:()=>"2026-12-15T00:00:00Z"}));
 const s=r.executionSummary;
 assert.equal(s.open,4);assert.equal(s.overdue,1);assert.equal(s.awaitingReview,1);assert.equal(s.withoutDeadline,2);
 assert.equal(s.dueWithin24h,1);assert.equal(s.unassigned,1);assert.equal(s.doneAtSnapshot,1);assert.equal(s.unknownStatus,1);
 assert.equal(s.assignedPeopleAmongReturned,2);assert.deepEqual(s.workload.map(w=>w.open),[2,1]);
 assert.deepEqual(s.priorityList.map(t=>t.id),["task-b","task-a"]);
 assert.equal(JSON.stringify(r).includes("PRIVATE_"),false);
 assert.equal(JSON.stringify(f.events).includes("PRIVATE_"),false);
 assert.equal(f.events.length,1);
});
test("task execution summary handles empty, truncated, unknown clock and same assignee across boards",()=>{
 const row=(id,boardId,assigneeId)=>({boardId,assigneeId,task:{id,status:"new",assigned:true,dueAt:null,priority:null,overdue:null}});
 const s=summarizeTaskExecution([row("one","board-a","PRIVATE_A"),row("two","board-b","PRIVATE_A"),row("three","board-b","")],null,true);
 assert.equal(s.possiblyTruncated,true);assert.equal(s.open,3);assert.equal(s.overdue,null);assert.equal(s.dueWithin24h,null);
 assert.equal(s.assignedPeopleAmongReturned,1);assert.equal(s.workload[0].open,2);assert.equal(s.unresolvedAssignee,1);
 assert.equal(JSON.stringify(s).includes("PRIVATE_A"),false);
 const empty=summarizeTaskExecution([],"2026-12-15T00:00:00Z");
 assert.equal(empty.coverage,"no_returned_tasks");assert.equal(empty.open,0);assert.deepEqual(empty.priorityList,[]);
});


test("director current-day report uses same task ACL and local date, never fabricates daily flow or Telegram",async()=>{
 const f=fixture({sections:["tasks"],taskRows:[
 {id:"task-a",title:"PRIVATE_TITLE",status:"review",assigneeId:"PRIVATE_EMPLOYEE",dueAt:"2026-12-14T20:00:00Z",auditData:{priority:"critical"}},
 {id:"task-b",status:"done",dueAt:"2026-12-14T20:00:00Z"}]});
 const over={env:{...env,DUMICH_TASK_BOARDS_ENABLED:"true"},clock:()=>"2026-12-14T22:00:00Z"};
 const r=unwrap(await call(f,"dumich_daily_report",{objectId:a},over));
 assert.equal(r.kind,"director_current_snapshot");assert.equal(r.reportDate,"2026-12-15");
 assert.equal(r.executionSummary.open,1);assert.equal(r.executionSummary.overdue,1);
 assert.equal(r.executionSummary.doneAtSnapshot,1);assert.equal(r.dailyFlow.accepted,null);
 assert.equal(r.telegram.messages,null);assert.equal(r.delivery.status,"not_sent");
 assert.equal(r.coverage.completeObjectCoverageConfirmed,false);
 assert.deepEqual(r.recommendedChecks.map(x=>x.kind),["critical","overdue","review"]);
 assert.equal(JSON.stringify(r).includes("PRIVATE_"),false);
 assert.equal(f.events[0].metadata.tool,"dumich_daily_report");
 assert.equal((await call(f,"dumich_daily_report",{objectId:b},over)).result.isError,true);
 const denied=fixture({sections:["operations"]});
 assert.equal((await call(denied,"dumich_daily_report",{objectId:a},over)).result.isError,true);
 assert.ok(!denied.calls.some(c=>c.sql.includes("FROM dumich_tasks.tasks")));
 const revoked=fixture({sections:["tasks"],revoked:true});
 assert.equal((await call(revoked,"dumich_daily_report",{objectId:a},over)).result.isError,true);
 const auditFail=fixture({sections:["tasks"],auditFail:true});
 assert.equal((await call(auditFail,"dumich_daily_report",{objectId:a},over)).result.isError,true);
 const recorded=unwrap(await call(f,"dumich_daily_report",{objectId:a},{...over,env:{...over.env,DUMICH_TASK_EVENTS_ENABLED:"true"}}));
 assert.deepEqual(recorded.dailyFlow,{created:3,submitted:2,returned:1,accepted:0,completed:0,status:"observed_events",completeDayConfirmed:false});
 const disabled=unwrap(await call(f,"dumich_daily_report",{objectId:a},{env,clock:over.clock}));
 assert.equal(disabled.status,"unavailable");assert.equal(disabled.executionSummary,null);
});
test("director preview does not guess date, fabricate activity or treat unavailable boards as zero tasks",()=>{
 const r=buildDirectorReport({status:"no_data",asOf:"2026-12-15T00:00:00Z",boards:[]},"invalid/timezone");
 assert.equal(r.reportDate,null);assert.equal(r.timezone,null);assert.equal(r.executionSummary,null);
 assert.equal(r.dailyFlow.created,null);assert.deepEqual(r.recommendedChecks,[]);
});


test("task result evidence separates submitted, accepted, returned, status-only and hides content",()=>{
 const report={actor:"PRIVATE_EMPLOYEE",note:"PRIVATE_NOTE",at:"2026-12-14T10:00:00Z",revision:2,photo:true};
 const acceptance={actorId:"PRIVATE_MANAGER",decision:"accept",at:"2026-12-14T11:00:00Z",evidence:"PRIVATE_REVIEW"};
 const row={status:"review",auditData:{reports:[report]}};
 assert.equal(safeTaskEvidence(row).state,"submitted_for_review");
 assert.equal(safeTaskEvidence(row).photoReported,true);
 assert.equal(safeTaskEvidence({status:"review",auditData:{sourceStatus:"✅ Выполнена"}}).state,"review_without_report_metadata");
 assert.equal(safeTaskEvidence({status:"done"}).state,"done_without_verified_acceptance");
 const accepted=safeTaskEvidence({status:"done",auditData:{reports:[report],acceptance}});
 assert.equal(accepted.state,"accepted");assert.equal(accepted.reportCount,1);assert.equal(JSON.stringify(accepted).includes("PRIVATE_"),false);
 assert.equal(safeTaskEvidence({status:"done",auditData:{reports:[report],acceptance:{...acceptance,at:"2026-12-13T10:00:00Z"}}}).state,"done_without_verified_acceptance");
 assert.equal(safeTaskEvidence({status:"in_progress",auditData:{reports:[report],acceptance:{...acceptance,decision:"return"}}}).state,"returned");
});
test("Telegram issue metadata requires both object sections, enabled feature and audit; no raw chat information",async()=>{
 const board="60000000-0000-4000-8000-000000000001",task="90000000-0000-4000-8000-000000000001";
 const data={activeGroups:1,truncated:false,items:[{receivedAt:"2026-12-14T10:00:00Z",department:"kitchen",priority:"urgent",reviewStatus:"accepted",boardId:board,taskId:task,taskStatus:"review",messageText:"PRIVATE_TEXT",chatId:"PRIVATE_CHAT"}]};
 const over={telegramAuthorized:true,env:{...env,DUMICH_MCP_TELEGRAM_METADATA_ENABLED:"true",DUMICH_CONNECT_ENABLED:"true",DUMICH_CONNECT_TELEGRAM_ENABLED:"true",DUMICH_TELEGRAM_ENABLED:"true"}};
 const f=fixture({sections:["tasks","communications"],telegram:data});
 const r=unwrap(await call(f,"dumich_telegram_issues",args,over));
 assert.equal(r.status,"available");assert.equal(r.summary.linkedTasks,1);assert.equal(r.items[0].taskId,task);
 assert.equal(r.messageTextAvailable,false);assert.equal(r.employeeRepliesAvailable,false);assert.equal(JSON.stringify(r).includes("PRIVATE_"),false);
 assert.equal(f.events[0].metadata.tool,"dumich_telegram_issues");
 for(const sections of [["tasks"],["communications"],[]]){
  const denied=fixture({sections,telegram:data});assert.equal((await call(denied,"dumich_telegram_issues",args,over)).result.isError,true);
  assert.ok(!denied.calls.some(c=>c.sql.includes("mcp_issue_snapshot")));
 }
 const off=fixture({sections:["tasks","communications"],telegram:data});
 assert.ok((await call(off,"dumich_telegram_issues",args)).error);
 assert.equal(unwrap(await call(off,"dumich_telegram_issues",args,{telegramAuthorized:true})).status,"unavailable");
 assert.ok(!off.calls.some(c=>c.sql.includes("mcp_issue_snapshot")));
 for(const bad of [{...args,objectId:b},{...args,end:"2027-01-15"}])assert.equal((await call(f,"dumich_telegram_issues",bad,over)).result.isError,true);
 const revoked=fixture({sections:["tasks","communications"],telegram:data,revoked:true});
 assert.equal((await call(revoked,"dumich_telegram_issues",args,over)).result.isError,true);
 const corrupt=fixture({sections:["tasks","communications"],telegram:{...data,items:[{...data.items[0],taskId:null}]}});
 assert.equal((await call(corrupt,"dumich_telegram_issues",args,over)).result.isError,true);
});

test("Telegram task draft requires linked identity, object grants and owned board; does not write or send",async()=>{
 const boardId="30000000-0000-4000-8000-000000000001";
 const f=fixture({sections:["tasks","communications"],draftBoard:boardId,draftRoutes:[{chatId:"PRIVATE_CHAT",connectionId:"PRIVATE_CONNECTION",revision:4}]});
 const flags={...env,DUMICH_TASK_BOARDS_ENABLED:"true",DUMICH_MCP_TELEGRAM_DRAFT_ENABLED:"true"};
 const over={env:flags,telegramAuthorized:true,stillLinked:async()=>true};
 const args={objectId:a,boardId,title:"Check <equipment>",criterion:"Report to manager",dueDate:"2026-12-17",priority:"high"};
 const name="dumich_prepare_telegram_task";
 for(const o of [{...over,telegramAuthorized:false},{...over,stillLinked:null},{...over,env:{...flags,DUMICH_MCP_TELEGRAM_DRAFT_ENABLED:"false"}}]){
  assert.ok(!(await invoke(f,"tools/list",{},o)).result.tools.some(t=>t.name===name));
  assert.equal((await call(f,name,args,o)).error.code,-32602);
 }
 const answer=await call(f,name,args,over),value=unwrap(answer);
 assert.equal(answer.result.isError,false);assert.equal(value.status,"draft_only");assert.equal(value.availableRouteCount,1);
 const url=new URL(value.reviewUrl);assert.equal(url.origin,"https://app.dumrauf.online");assert.equal(url.pathname,"/tasks");
 assert.deepEqual(JSON.parse(new URLSearchParams(url.hash.slice(1)).get("taskDraft")),value.draft);
 assert.ok(!JSON.stringify(value).includes("PRIVATE_"));
 assert.ok(!f.calls.some(c=>/create_task|enqueue_board_delivery|sendMessage/.test(c.sql)));
 for(const bad of [{...args,boardId:b},{...args,objectId:b},{...args,dueDate:"2026-02-30"},{...args,assigneeId:"unauthorized"}])assert.equal((await call(f,name,bad,over)).result.isError,true);
 const denied=fixture({sections:["tasks"],draftBoard:boardId,draftRoutes:[{}]});
 assert.equal((await call(denied,name,args,over)).result.isError,true);
 const revoked=fixture({sections:["tasks","communications"],revoked:true,draftBoard:boardId,draftRoutes:[{}]});
 assert.equal((await call(revoked,name,args,over)).result.isError,true);
 const missing=fixture({sections:["tasks","communications"],draftBoard:boardId});
 assert.equal((await call(missing,name,args,over)).result.isError,true);
});
