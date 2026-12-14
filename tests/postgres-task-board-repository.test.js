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
