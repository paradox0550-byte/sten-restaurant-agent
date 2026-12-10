import test from "node:test";
import assert from "node:assert/strict";
import {createDelegationVerifier} from "../src/integrations/yougile/delegation-verifier.js";
test("trusted evidence must match scope, human approver and expiry",async()=>{
 const scope={tenantId:"tenant-a",requesterId:"user-a",executorId:"worker",approvalId:"a",approvedFingerprint:"hash"};
 const valid={...scope,status:"approved",kind:"human_confirmation",approverId:"manager",expiresAt:200};
 let record=valid,allowed=true;
 const verify=createDelegationVerifier({lookup:async(t,id)=>t==="tenant-a"&&id==="proof"?record:null,authorizeExecutor:async()=>allowed,authorizeApprover:async()=>true,clock:()=>100});
 assert.equal(await verify(scope,"proof"),true);
 for(const patch of [{expiresAt:100},{approverId:"worker"},{tenantId:"tenant-b"},{approvedFingerprint:"other"},{status:"revoked"}]){record={...valid,...patch};assert.equal(await verify(scope,"proof"),false);}
 record=valid;assert.equal(await verify(scope,true),false);allowed=false;assert.equal(await verify(scope,"proof"),false);
});
