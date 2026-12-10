import {randomUUID} from "node:crypto";
const keys=["scope","period","unit","currency","taxBasis"];
export function detectDeviation(actual,target){
 if(!actual||!target||target.approved!==true||actual.metric!==target.metric||!actual.metric||!actual.scope||!actual.period||!actual.unit||!actual.sourceId||!target.sourceId||!keys.every(k=>actual[k]===target[k])||actual.status!=="calculated"||!Number.isFinite(actual.value)||!Number.isFinite(target.value)||!Number.isFinite(target.tolerance)||target.tolerance<0||!["max","min"].includes(target.direction))return {status:"unavailable"};
 const delta=actual.value-target.value, adverse=target.direction==="max"?delta:-delta;
 return {status:adverse>target.tolerance?"deviation":"within_target",metric:actual.metric,scope:actual.scope,period:actual.period,unit:actual.unit,actual:actual.value,target:target.value,delta,sourceIds:[actual.sourceId,target.sourceId]};
}
export function createDecisionCenter({authorize,approvalService,audit,readTask}){
 const decisions=new Map();
 function get(actor,id){const d=decisions.get(id);if(!d||!actor?.id||d.actorId!==actor.id||d.tenantId!==actor.tenantId)throw Error("Not found");return d;}
 async function prepare(actor,actual,target,task){
 if(!actor?.id||!actor.tenantId||!await authorize(actor,actual?.scope))throw Error("Forbidden");
 const finding=detectDeviation(actual,target);if(finding.status!=="deviation")throw Error("No verified deviation");
 const approval=await approvalService.prepare(actor,task),id=randomUUID();
 const d={id,actorId:actor.id,tenantId:actor.tenantId,finding,approval,state:"pending"};
 await audit({event:"decision.prepared",id,tenantId:actor.tenantId,actorId:actor.id});decisions.set(id,structuredClone(d));return structuredClone(d);
 }
 async function execute(actor,id,confirmation){
 const d=get(actor,id);if(d.state!=="pending"||confirmation?.confirmed!==true||confirmation.fingerprint!==d.approval.prepared.approvalFingerprint)throw Error("Approval denied");
 d.state="executing";
 try{if(!await authorize(actor,d.finding.scope))throw Error("Forbidden");
 const result=await approvalService.execute(actor,{id:d.approval.id,fingerprint:confirmation.fingerprint,confirmed:true});
 if(typeof result.task?.id!=="string"||!result.task.id)throw Error("Missing task ID");
 d.taskId=result.task.id;d.state="submitted";await audit({event:"decision.submitted",id,tenantId:actor.tenantId,actorId:actor.id});return structuredClone(d);
 }catch(e){d.state="needs_reconciliation";throw e;}
 }
 async function refresh(actor,id){
 const d=get(actor,id);if(!await authorize(actor,d.finding.scope)||!d.taskId||d.state==="needs_reconciliation")throw Error("Unavailable");
 const task=await readTask(actor,d.taskId);if(task?.id!==d.taskId||!["open","in_progress","done"].includes(task.status))throw Error("Unknown task state");
 await audit({event:"decision.observed",id,status:task.status,tenantId:actor.tenantId,actorId:actor.id});d.executionStatus=task.status;return structuredClone(d);
 }
 return {prepare,execute,refresh};
}
