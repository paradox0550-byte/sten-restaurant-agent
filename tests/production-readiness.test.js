import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {checkProductionReadiness} from "../scripts/check-production-readiness.js";
const current=JSON.parse(fs.readFileSync(new URL("../docs/release-gates-1.1.json",import.meta.url)));
test("current candidate is blocked until every live gate and owner approval",()=>{
 assert.equal(checkProductionReadiness(current).ready,false);
 const accepted={...current,releaseState:"GO",approvedByOwner:true,stages:current.stages.map(s=>({...s,status:"live-pass",remaining:"",evidence:["fixture only"]}))};
 assert.equal(checkProductionReadiness(accepted).ready,true);
 for(const patch of [{approvedByOwner:false},{scope:"partial"},{stages:accepted.stages.slice(1)},{stages:accepted.stages.map((s,i)=>i===1?{...s,status:"technical-pass"}:s)},{stages:accepted.stages.map((s,i)=>i===1?{...s,evidence:[]}:s)}])assert.equal(checkProductionReadiness({...accepted,...patch}).ready,false);
});
