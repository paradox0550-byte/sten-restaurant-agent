import {randomUUID} from "node:crypto";
import {createYouGileTaskRouter} from "./task-router.js";
// Reference service: process-local state only. No live client configured here.
export function createTaskApprovalService({client,authorize,audit,clock=Date.now}){
 const router=createYouGileTaskRouter({client}), pending=new Map();
 const scope=(actor)=>{if(!actor?.id||!actor.tenantId)throw Error("Unauthorized");return actor;};
 async function prepare(actor,input){
 scope(actor);const prepared=router.prepareTask(input);
 if(await authorize(actor,prepared.destination,"prepare")!==true)throw Error("Forbidden");
 const id=randomUUID(),expires=clock()+300000;
 await audit({event:"task.prepared",id,tenantId:actor.tenantId,actorId:actor.id});
 pending.set(id,{prepared:structuredClone(prepared),tenantId:actor.tenantId,actorId:actor.id,expires,state:"pending"});
 return {id,expires,prepared:structuredClone(prepared)};
 }
 async function execute(actor,{id,fingerprint,confirmed}){
 scope(actor);const p=pending.get(id);
 if(!p||p.tenantId!==actor.tenantId||p.actorId!==actor.id||p.state!=="pending"||clock()>=p.expires||confirmed!==true||fingerprint!==p.prepared.approvalFingerprint)throw Error("Approval denied");
 p.state="claimed";
 try{if(await authorize(actor,p.prepared.destination,"execute")!==true)throw Error("Forbidden");
 await audit({event:"task.approved",id,tenantId:actor.tenantId,actorId:actor.id});
 const result=await router.executeApproved(p.prepared,{approved:true,actorId:actor.id,approvalFingerprint:fingerprint});
 await audit({event:"task.created",id,tenantId:actor.tenantId,actorId:actor.id});p.state="completed";return result;
 }catch(e){p.state="closed";throw e;}
 }
 return {prepare,execute};
}
