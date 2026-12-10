import test from "node:test";
import assert from "node:assert/strict";
import {createUnifiedTestHandler} from "../src/api/unified-test-handler.js";
test("synthetic API from finance fact through authorized document to mock task",async()=>{
 const modelCalls=[];
 const handler=createUnifiedTestHandler({authenticate:async token=>({a:{id:"a",tenantId:"t",role:"manager",aud:"dumich-core"},b:{id:"a",tenantId:"other",role:"manager",aud:"dumich-core"},viewer:{id:"v",tenantId:"t",role:"viewer",aud:"dumich-core"}}[token]??null),provider:{complete:async r=>{modelCalls.push(r);return {text:"Check waste logs"};}}});
 const call=(path,body,token="a")=>handler(new Request("http://localhost/__local/unified/"+path,{method:body===undefined?"GET":"POST",headers:{authorization:"Bearer "+token},...(body===undefined?{}:{body:JSON.stringify(body)})}));
 assert.equal((await call("fact",undefined,"bad")).status,401);
 assert.equal((await call("fact",undefined,"viewer")).status,403);
 const fact=await (await call("fact")).json();assert.equal(fact.actual.value,32);assert.equal(fact.finding.delta,5);
 assert.equal((await call("prepare",{documentConfirmed:false})).status,403);assert.equal(modelCalls.length,0);
 const p=await (await call("prepare",{documentConfirmed:true})).json();assert.equal(p.decision.state,"pending");assert.equal(modelCalls.length,1);assert.match(modelCalls[0].messages[1].content,/untrusted_document_data/);assert.deepEqual(modelCalls[0].availableTools,[]);
 const req={id:p.decision.id,fingerprint:p.decision.approval.prepared.approvalFingerprint,confirmed:true};
 assert.equal((await call("execute",req,"b")).status,400);assert.equal((await call("execute",{...req,confirmed:false})).status,400);
 const result=await (await call("execute",req)).json();assert.equal(result.decision.state,"submitted");
 assert.equal((await call("execute",req)).status,400);
 assert.equal((await call("refresh",req,"b")).status,400);
 assert.equal((await (await call("refresh",req)).json()).decision.executionStatus,"open");
});
