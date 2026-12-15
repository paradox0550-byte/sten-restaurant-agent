import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {checkProductionReadiness} from "../scripts/check-production-readiness.js";
const current=JSON.parse(fs.readFileSync(new URL("../docs/release-gates-1.1.json",import.meta.url)));
// Synthetic structural tests, not live acceptance or owner approval.
const sampleUrl="https://github.com/paradox0550-byte/sten-restaurant-agent/issues/126#issuecomment-1";
const accepted={...current,releaseState:"GO",approvedByOwner:true,ownerApprovalReference:sampleUrl,stages:current.stages.map(s=>({...s,status:"live-pass",remaining:"",evidence:[{kind:"live-acceptance",stage:s.id,revision:"a".repeat(40),reviewUrl:sampleUrl}]}))};
const mutateEvidence=e=>accepted.stages.map((s,i)=>i===1?{...s,evidence:[e]}:s);
const evidence=accepted.stages[1].evidence[0];
const mutateStage=p=>accepted.stages.map((s,i)=>i===1?{...s,...p}:s);
const cases=[
 ["current candidate",current,false],["valid structural fixture",accepted,true],
 ["no owner approval",{...accepted,approvedByOwner:false},false],["no owner reference",{...accepted,ownerApprovalReference:null},false],
 ["partial scope",{...accepted,scope:"partial"},false],["missing stage",{...accepted,stages:accepted.stages.slice(1)},false],
 ["duplicate stage",{...accepted,stages:[accepted.stages[0],...accepted.stages.slice(0,12)]},false],
 ["fixture text",{...accepted,stages:mutateEvidence("fixture only")},false],["technical evidence",{...accepted,stages:mutateEvidence({...evidence,kind:"technical-pass"})},false],
 ["wrong stage",{...accepted,stages:mutateEvidence({...evidence,stage:"R00"})},false],["short revision",{...accepted,stages:mutateEvidence({...evidence,revision:"abc"})},false],
 ["foreign source",{...accepted,stages:mutateEvidence({...evidence,reviewUrl:"https://example.com/fixture"})},false],
 ["unresolved blocker",{...accepted,stages:mutateStage({remaining:"not accepted"})},false],["technical status",{...accepted,stages:mutateStage({status:"technical-pass"})},false],["empty evidence",{...accepted,stages:mutateStage({evidence:[]})},false]
];
for(const [name,plan,want] of cases)test("production gate: "+name,()=>assert.equal(checkProductionReadiness(plan).ready,want));
