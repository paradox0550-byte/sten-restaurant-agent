// Server-only adapter. lookup must return independently authenticated, durable human approval evidence.
export function createDelegationVerifier({lookup,authorizeExecutor,authorizeApprover,clock=Date.now}={}){
 if([lookup,authorizeExecutor,authorizeApprover].some(x=>typeof x!=="function"))throw new TypeError("Trusted adapters required");
 return async(scope,evidence)=>{
 if(typeof evidence!=="string"||!evidence.trim()||evidence.length>200)return false;
 const record=await lookup(scope.tenantId,evidence);
 if(!record||record.status!=="approved"||record.kind!=="human_confirmation"||typeof record.approverId!=="string"||!record.approverId.trim()||record.approverId===scope.executorId)return false;
 if(!["tenantId","requesterId","executorId","approvalId","approvedFingerprint"].every(k=>typeof scope[k]==="string"&&scope[k]&&record[k]===scope[k]))return false;
 const now=clock();if(!Number.isFinite(now)||!Number.isFinite(record.expiresAt)||record.expiresAt<=now)return false;
 return await authorizeExecutor(scope)===true&&await authorizeApprover(scope,record.approverId)===true;
 };
}
