import {handleFinancePeriods} from "./finance-periods-handler.js";
import {randomUUID} from "node:crypto";
import {checkMarketingTransition} from "../integrations/loyalty/marketing-planner.js";
import {createConnectRuntime} from "../integrations/connect-runtime.js";
import {BUSINESS_MODULES,validBusinessId,validBusinessDate,validateBusinessRecord} from "../../frontend/business-workspaces.js";
export async function handleBusinessRequest({request,path,pool,actor,env,json,readJson}){
 if(env.DUMICH_DEPLOYMENT_ENV!=="dev"||env.DUMICH_BUSINESS_ENABLED!=="true")return json({error:"feature_disabled"},503);
 if(!actor?.id||!actor.tenantId||!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
 if(path==="/v1/business/finance-periods")return handleFinancePeriods({request,pool,actor,json,readJson});
 const match=/^\/v1\/business\/([a-z]+)$/.exec(path),module=match?.[1];
 if(!module||!Object.hasOwn(BUSINESS_MODULES,module))return json({error:"not_found"},404);
 let filter,record;
 if(request.method==="GET"){
  const q=new URL(request.url).searchParams,objectId=q.get("objectId"),start=q.get("start"),end=q.get("end");
  if((objectId!==null&&!validBusinessId(objectId))||!validBusinessDate(start)||!validBusinessDate(end)||end<start||(Date.parse(end)-Date.parse(start))/86400000>366)return json({error:"invalid_filter"},400);
  filter=[module,objectId,start,end];
 }else if(request.method==="POST"){
  try{record=validateBusinessRecord(module,await readJson(request,16000));}catch{return json({error:"invalid_record"},400);}
 }else return json({error:"method_not_allowed"},405);
 const plan=record?.payload?.plan;
 if(plan?.source&&["draft","approved"].includes(plan.state)){
  try{
   const report=await createConnectRuntime({pool,actor,env}).historicalGuestAnalytics(record.objectId,{start:plan.source.start,end:plan.source.end});
   if(report.objectId!==record.objectId||String(report.sourceRevision)!==plan.source.revision)return json({error:"marketing_source_changed"},409);
  }catch(e){return json({error:"marketing_source_unavailable"},e?.status===403?403:503);}
 }
 const c=await pool.connect();let discard;
 try{
  await c.query(request.method==="GET"?"BEGIN READ ONLY":"BEGIN");
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
  let result,status=200;
  if(filter){
   const r=await c.query("SELECT dumich_business.list_records($1,$2::uuid,$3::date,$4::date) AS result",filter);
   result=r.rows[0].result;
  }else{
   if(module==="marketing"&&record.payload.plan){
    let previous=null;
    if(record.revision>0){
     const prior=await c.query("SELECT dumich_business.list_records($1,$2::uuid,$3::date,$3::date) AS result",[module,record.objectId,record.workDate]);
     const row=prior.rows[0]?.result?.records?.find(r=>r.id===record.id&&r.revision===record.revision);
     if(!row?.payload?.plan)throw Object.assign(Error("marketing_record_changed"),{code:"40001"});
     previous=row.payload.plan;
     if(previous.state!=="draft"&&(row.title!==record.title||row.payload.currency!==record.payload.currency))throw Object.assign(Error("approved_plan_immutable"),{code:"22023"});
    }
    try{checkMarketingTransition(previous,record.payload.plan);}catch{throw Object.assign(Error("invalid_marketing_transition"),{code:"22023"});}
   }
   const id=record.id??randomUUID();
   const r=await c.query("SELECT dumich_business.save_record($1::uuid,$2,$3::uuid,$4,$5::date,$6,$7::jsonb,$8) AS revision",[id,module,record.objectId,record.title,record.workDate,record.status,JSON.stringify(record.payload),record.revision]);
   result={id,revision:r.rows[0].revision};status=record.revision===0?201:200;
  }
  await c.query("COMMIT");return json(result,status);
 }catch(e){
  try{await c.query("ROLLBACK");}catch(r){discard=r;}
  if(e.code==="42501")return json({error:"forbidden"},403);
  if(["40001","23505"].includes(e.code))return json({error:"record_conflict"},409);
  if(["22023","23514","22P02","22008"].includes(e.code))return json({error:"invalid_record"},400);
  throw e;
 }finally{c.release(discard);}
}
