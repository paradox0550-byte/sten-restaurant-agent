import test from "node:test";
import assert from "node:assert/strict";
import {createPostgresTaskBoardRepository as create} from "../src/core/postgres-task-board-repository.js";
function fixture({active=true,updated=true,auditFail=false}={}){
 const calls=[];const pool={connect:async()=>({query:async(sql,args)=>{calls.push(sql);if(sql.startsWith("SELECT 1"))return {rowCount:active?1:0};if(sql.startsWith("SELECT dumich_tasks.move_task")){if(auditFail)throw Error("audit");return {rowCount:updated?1:0,rows:[{revision:"1"}]};}return {rows:[]};},release:()=>calls.push("release")})};
 return {calls,repo:create({pool,actor:{id:"a",tenantId:"t",role:"manager"}})};
}
const move={boardId:"b",taskId:"x",status:"done",revision:0};
test("move commits after audit",async()=>{const {repo,calls}=fixture();assert.equal((await repo.move(move)).status,"done");assert.ok(calls.findIndex(x=>x.startsWith("SELECT dumich_tasks.move_task"))<calls.indexOf("COMMIT"));});
test("inactive membership fails closed",async()=>{const {repo,calls}=fixture({active:false});await assert.rejects(repo.list());assert.ok(calls.includes("ROLLBACK"));assert.ok(!calls.some(x=>x.includes("dumich_tasks.boards")));});
test("stale revision rolls back",async()=>{const {repo,calls}=fixture({updated:false});await assert.rejects(repo.move(move));assert.ok(calls.includes("ROLLBACK"));});
test("audit failure rolls back move",async()=>{const {repo,calls}=fixture({auditFail:true});await assert.rejects(repo.move(move));assert.ok(calls.includes("ROLLBACK"));assert.ok(!calls.includes("COMMIT"));});

test("Action Plan import and acceptance use scoped database functions",async()=>{
 const calls=[];const pool={connect:async()=>({query:async(sql,args)=>{calls.push({sql,args});if(sql.startsWith("SELECT 1"))return {rowCount:1};if(sql.includes("import_action_plan"))return {rows:[{result:{created:1,skipped:0}}]};if(sql.includes("accept_audit_task"))return {rows:[{revision:"2"}]};return {rows:[]};},release(){}})};
 const repo=create({pool,actor:{id:"a",tenantId:"t",role:"manager"}});
 assert.deepEqual(await repo.importActionPlan({boardId:"b",rows:[{number:1}]}),{created:1,skipped:0});
 assert.equal((await repo.reviewAudit({boardId:"b",taskId:"k",revision:1,decision:"accept",evidence:"checked"})).status,"done");
 assert.equal(calls.filter(c=>c.sql==="COMMIT").length,2);
 assert.ok(calls.some(c=>c.sql.includes("import_action_plan")&&c.args[1]==='[{"number":1}]'));
});
test("decision references require own assistant message and are deduplicated across sessions",async()=>{
 let stored,plan,allowed=true,writes=0;
 const pool={connect:async()=>({release(){},async query(q,args){
  if(q.includes("dumich_conversation_messages")){
   assert.deepEqual(args,["t","a","dialog","1"]);return {rowCount:allowed?1:0};
  }
  if(q.startsWith("SELECT 1"))return {rowCount:1};
  if(q.includes("source_key=$3"))return {rows:stored?[stored]:[]};
  if(q.includes("app.task_plan"))plan=JSON.parse(args[0]);
  if(q.includes("create_task")){writes++;stored={id:args[1],digest:plan.digest,status:"new"};}
  return {rows:[]};
 }})};
 const createOne=title=>create({pool,actor:{id:"a",tenantId:"t",role:"owner"}}).createTask({title,boardId:"board",assigneeId:"chef",plan:{source:{kind:"message",conversationId:"dialog",messageId:"1"},priority:"normal",criterion:"signed",dueDate:"2026-12-15",objectId:null}});
 const first=await createOne("Report");
 assert.equal(first.id,(await createOne("Report")).id);
 assert.equal((await createOne("Different")).conflict,true);
 allowed=false;await assert.rejects(createOne("Report"));
 assert.equal(writes,1);
});

test("confirmed task and Telegram queue are committed atomically, failures roll back",async()=>{
 const calls=[];let failure=false;
 const pool={connect:async()=>({release(){},async query(q,args){calls.push(q);if(q.startsWith("SELECT 1"))return {rowCount:1};if(q.includes("source_key=$3"))return {rows:[]};if(q.includes("enqueue_board_delivery")){if(failure)throw Error("recipient unavailable");return {rows:[{state:"pending"}]};}return {rows:[]};}})};
 const repo=create({pool,actor:{id:"a",tenantId:"t",role:"owner"}});
 const input={title:"Report",boardId:"board",assigneeId:"chef",plan:{source:{kind:"manual",id:"request"},objectId:"object",dueDate:"2026-12-15",criterion:"signed",priority:"high",dispatch:{connectionId:"connection",chatId:"-123",revision:3}}};
 assert.equal((await repo.createTask(input)).delivery,"pending");
 assert.ok(calls.findIndex(q=>q.includes("create_task"))<calls.findIndex(q=>q.includes("enqueue_board_delivery")));
 assert.ok(calls.findIndex(q=>q.includes("enqueue_board_delivery"))<calls.indexOf("COMMIT"));
 calls.length=0;failure=true;await assert.rejects(repo.createTask(input));assert.ok(calls.includes("ROLLBACK"));assert.ok(!calls.includes("COMMIT"));
});

test("task API rejects unconfirmed or unavailable Telegram route without touching the database",async()=>{
 const {handleTaskBoardRequest}=await import("../src/api/task-board-handler.js");
 const boardId="60000000-0000-4000-8000-000000000001",objectId="10000000-0000-4000-8000-000000000001",connectionId="70000000-0000-4000-8000-000000000001";
 const body={title:"Fixture",assigneeId:"alice",plan:{confirm:true,objectId,source:{kind:"manual",id:"90000000-0000-4000-8000-000000000001"},criterion:"Check",priority:"normal",dueDate:"2026-12-15",dispatch:{confirm:true,connectionId,chatId:"-123",revision:3}}};
 const json=(data,status=200)=>({data,status}),pool={connect(){throw Error("unexpected database access");}};
 const req=(payload,role="owner",dispatchEnabled=true)=>handleTaskBoardRequest({request:new Request("https://example.test/tasks",{method:"POST",body:JSON.stringify(payload)}),path:"/v1/task-boards/"+boardId+"/tasks",actor:{id:"alice",tenantId:"tenant-a",role},pool,json,dispatchEnabled});
 for(const d of [{...body.plan.dispatch,confirm:false},{...body.plan.dispatch,chatId:-123},{...body.plan.dispatch,revision:-1}]){
  assert.equal((await req({...body,plan:{...body.plan,dispatch:d}})).status,400);
 }
 assert.equal((await req(body,"manager")).status,403);
 assert.equal((await req(body,"owner",false)).status,403);
});
test("result API refuses forged images, missing consent, unapproved roles and directory reads before touching PostgreSQL",async()=>{
 const {handleTaskBoardRequest}=await import("../src/api/task-board-handler.js");
 const path="/v1/task-boards/60000000-0000-4000-8000-000000000001/tasks/70000000-0000-4000-8000-000000000001/result";
 const invoke=(data,role="manager")=>handleTaskBoardRequest({path:data?path:"/v1/task-boards/employees",request:new Request("https://fixture.invalid/"+(data?"result":"people"),data?{method:"POST",body:JSON.stringify(data)}:{}),actor:{id:"actor",tenantId:"tenant",role},pool:{connect(){throw Error("unexpected SQL");}},json:(data,status)=>status});
 const body={revision:1,confirm:true,note:"Synthetic evidence"};
 for(const photo of [{width:1,height:1,rgb:"AAAA",href:"https://invalid.test"},{width:1,height:1,rgb:"!!!="},{width:385,height:1,rgb:"AAAA"}])assert.equal(await invoke({...body,photo}),400);
 assert.equal(await invoke({...body,confirm:false}),400);
 assert.equal(await invoke(body,"viewer"),403);
 assert.equal(await invoke(null),403);
});
test("invite consumption and final owner grant commit together or both roll back",async()=>{
 for(const denied of [true,false]){
  const calls=[];
  const pool={connect:async()=>({release(){},async query(q,args){
   calls.push(q);
   if(q.startsWith("SELECT 1"))return {rowCount:1};
   if(q.includes("dumich_tasks.invitation"))return {rows:[{result:{boardId:"board",actorId:"employee",role:"viewer"}}]};
   if(q.includes("manage_member")){
    assert.deepEqual(args,["board","employee","viewer"]);
    if(denied)throw Error("full");
   }
   return {};
  }})};
  const repo=create({pool,actor:{id:"owner",role:"owner",tenantId:"tenant"}});
  const result=repo.invitation({op:"confirm",token:"nonce",actorId:"forged"});
  if(denied)await assert.rejects(result,/full/);else assert.deepEqual(await result,{state:"granted"});
  assert.equal(calls.at(-1),denied?"ROLLBACK":"COMMIT");
 }
});
