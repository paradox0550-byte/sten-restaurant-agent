import fs from "node:fs";
export function checkProductionReadiness(plan){
 const required=Array.from({length:13},(_,i)=>"R"+String(i).padStart(2,"0"));
 const blockers=[];
 if(!plan||plan.version!=="1.1.0"||plan.releaseState!=="GO"||plan.approvedByOwner!==true||plan.scope!=="full-master-plan")blockers.push("Owner-approved full 1.1.0 release required");
 const stages=Array.isArray(plan?.stages)?plan.stages:[];
 if(stages.length!==required.length)blockers.push("Exactly R00-R12 required");
 for(const id of required){
  const found=stages.filter(s=>s?.id===id);
  if(found.length!==1||found[0].status!=="live-pass"||!Array.isArray(found[0].evidence)||!found[0].evidence.length||found[0].evidence.some(e=>typeof e!=="string"||!e.trim())||found[0].remaining!=="")blockers.push(id+" live acceptance missing");
 }
 return {ready:blockers.length===0,blockers};
}
if(process.argv[1]&&process.argv[1].endsWith("check-production-readiness.js")){
 const plan=JSON.parse(fs.readFileSync("docs/release-gates-1.1.json","utf8")),result=checkProductionReadiness(plan);
 console.log(JSON.stringify(result,null,2));
 if(!result.ready)process.exitCode=1;
}
