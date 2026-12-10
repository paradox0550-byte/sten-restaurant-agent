import test from "node:test";
import assert from "node:assert/strict";
import {createApprovedYouGileTaskService} from "../src/integrations/yougile/approved-task-service.js";
test("trusted delegation retains requester-bound one-time claim",async()=>{
 let row,calls=0;const events=[];
 const store={async createApproval(x){row=x},async consumeApproval(x){if(!row||!["tenantId","actorId","approvalId","fingerprint"].every(k=>row[k]===x[k]))return null;const r=row;row=null;return r},async markSucceeded(){},async markFailed(){},async appendAudit(e){events.push(e)}};
 const proof={};let expected;
 const service=createApprovedYouGileTaskService({store,client:{async createTask(){calls++;return {id:"fixture-task"}}},verifyDelegation:async(s,e)=>e===proof&&Object.keys(expected).every(k=>s[k]===expected[k])});
 const p=await service.prepare({tenantId:"tenant-a",actorId:"requester",title:"Test",destination:{projectId:"p",boardId:"b",columnId:"c"}});
 expected={tenantId:"tenant-a",requesterId:"requester",executorId:"trusted-worker",approvalId:p.approvalId,approvedFingerprint:p.fingerprint};
 for(const x of [{...expected,evidence:true},{...expected,tenantId:"tenant-b",evidence:proof},{...expected,requesterId:"other",evidence:proof},{...expected,approvedFingerprint:"wrong",evidence:proof}])await assert.rejects(service.executeDelegated(x),/Delegation denied/);
 assert.equal(calls,0);
 const results=await Promise.allSettled([service.executeDelegated({...expected,evidence:proof}),service.executeDelegated({...expected,evidence:proof})]);
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);assert.equal(calls,1);
 assert.ok(events.some(e=>e.actorId==="trusted-worker"&&e.metadata.requesterId==="requester"));
});
