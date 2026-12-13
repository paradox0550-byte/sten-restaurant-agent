import {randomUUID} from "node:crypto";
// Local synthetic decision-center fixture only. Never calls a remote task provider.
const nonEmpty = (v, n) => { if (typeof v !== "string" || !v.trim()) throw new TypeError(n + " is required"); return v.trim(); };
const stable = (v) => Array.isArray(v) ? "[" + v.map(stable).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}" : JSON.stringify(v);
export function createNativeFixtureTaskRouter({ client }) {
  if (!client || typeof client.createTask !== "function") throw new TypeError("client.createTask is required");
  function prepareTask({ title, description, destination, assigned, deadline }) {
    const target = Object.freeze({ projectId: nonEmpty(destination?.projectId, "destination.projectId"), boardId: nonEmpty(destination?.boardId, "destination.boardId"), columnId: nonEmpty(destination?.columnId, "destination.columnId") });
    const task = Object.freeze({ title: nonEmpty(title, "title"), ...(typeof description === "string" && description.trim() ? { description: description.trim() } : {}), columnId: target.columnId, ...(Array.isArray(assigned) && assigned.length ? { assigned: assigned.map(id => nonEmpty(id, "assigned[]")) } : {}), ...(deadline ? { deadline } : {}) });
    return Object.freeze({ action: "native.task.create", destination: target, task, approvalFingerprint: stable({ destination: target, task }), status: "awaiting_human_approval" });
  }
  async function executeApproved(prepared, approval) {
    if (!prepared || prepared.action !== "native.task.create") throw new TypeError("A prepared native fixture task is required");
    if (!approval || approval.approved !== true) throw new Error("Human approval is required before creating a native fixture task");
    if (approval.approvalFingerprint !== prepared.approvalFingerprint) throw new Error("Approval does not match the exact task and destination");
    const actorId = nonEmpty(approval.actorId, "approval.actorId");
    const result = await client.createTask(prepared.task);
    return Object.freeze({ status: "created", actorId, destination: prepared.destination, task: result });
  }
  return Object.freeze({ prepareTask, executeApproved });
}

// Reference service: process-local state only. No live client configured here.
export function createTaskApprovalService({client,authorize,audit,clock=Date.now}){
 const router=createNativeFixtureTaskRouter({client}), pending=new Map();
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
