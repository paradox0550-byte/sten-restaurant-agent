import {validMonth,monthList,validatePeriodAction} from "../../frontend/finance-periods.js";
import {validBusinessId} from "../../frontend/business-workspaces.js";
export async function handleFinancePeriods({request,pool,actor,json,readJson}){
 let args,body;
 if(request.method==="GET"){
  const q=new URL(request.url).searchParams,o=q.get("objectId"),from=q.get("from"),to=q.get("to"),details=q.get("details")==="1",before=q.get("beforeRevision");
  try{if(o!==null&&!validBusinessId(o)||!validMonth(from)||!validMonth(to)||details&&(!o||from!==to)||before!==null&&(!details||!/^\d{1,10}$/.test(before)||Number(before)<1||Number(before)>2147483647))throw Error();monthList(from,to);}catch{return json({error:"invalid_filter"},400);}
  args=[o,from,to,details,before===null?null:Number(before)];
 }else if(request.method==="POST"){
  try{body=validatePeriodAction(await readJson(request,110000));}catch{return json({error:"invalid_record"},400);}
  if(body.action==="approve"&&actor.role!=="owner")return json({error:"forbidden"},403);
  args=[body.objectId,body.month,body.action,body.expectedRevision,body.report===null?null:JSON.stringify(body.report),body.note];
 }else return json({error:"method_not_allowed"},405);
 const c=await pool.connect();let discard;
 try{
  await c.query(request.method==="GET"?"BEGIN READ ONLY":"BEGIN");
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
  const r=await c.query(request.method==="GET"?"SELECT dumich_business.finance_periods($1::uuid,$2::date,$3::date,$4::boolean,$5::integer) AS result":"SELECT dumich_business.finance_period_transition($1::uuid,$2::date,$3,$4::integer,$5::jsonb,$6) AS revision",args);
  await c.query("COMMIT");return json(request.method==="GET"?r.rows[0].result:{revision:r.rows[0].revision},200);
 }catch(e){
  try{await c.query("ROLLBACK");}catch(err){discard=err;}
  if(e.code==="42501")return json({error:"forbidden"},403);
  if(["40001","23505"].includes(e.code))return json({error:"record_conflict"},409);
  if(["22023","23514","22P02","22008"].includes(e.code))return json({error:"invalid_record"},400);
  if(["42883","42P01"].includes(e.code))return json({error:"feature_disabled"},503);
  throw e;
 }finally{c.release(discard);}
}
