import {timingSafeEqual} from "node:crypto";
import {boundedFetch,createConnectRuntime} from "./connect-runtime.js";
import {createYouGileClient} from "./yougile/client.js";
import {createYouGilePostgresStore} from "./yougile/postgres-store.js";
import {createApprovedYouGileTaskService} from "./yougile/approved-task-service.js";
import {createTenantScopedPool} from "../runtime/tenant-scoped-pool.js";
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const text=(v,max=200)=>typeof v==="string"&&v.trim()&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
function secureEqual(a,b){if(typeof a!=="string"||typeof b!=="string"||!a||!b)return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
const publicItem=x=>({id:String(x.id),title:typeof x.title==="string"?x.title.slice(0,200):""});
export function createScopedYouGile({apiKey,projectId,assertCurrent,fetchImpl=globalThis.fetch}){
 const guarded=boundedFetch(fetchImpl);
 const client=createYouGileClient({apiKey,fetchImpl:guarded});
 async function project(){
  await assertCurrent();const rows=await client.listProjects({maxPages:5});
  const match=rows.find(p=>String(p.id)===projectId);if(!match)throw fail("project_not_accessible",403);return match;
 }
 async function boards(){
  await project();const rows=await client.listBoards({maxPages:5});
  return rows.filter(x=>String(x.projectId)===projectId&&text(String(x.id)));
 }
 async function columns(boardId){
  if(!text(boardId)||!(await boards()).some(x=>String(x.id)===boardId))throw fail("board_not_accessible",403);
  const rows=await client.listColumns(boardId,{maxPages:5});
  // Fail closed on ambiguous vendor responses. No assumption that server filtering was enforced.
  return rows.filter(x=>String(x.boardId)===boardId&&text(String(x.id)));
 }
 async function authorizeDestination(target){
  if(target.projectId!==projectId||!(await columns(target.boardId)).some(x=>String(x.id)===target.columnId))throw fail("column_not_accessible",403);
  await assertCurrent();
 }
 return Object.freeze({
  project:async()=>publicItem(await project()),boards:async()=>(await boards()).map(publicItem),
  columns:async id=>(await columns(id)).map(publicItem),authorizeDestination,
  // One write only; do not retry an uncertain create-task outcome.
  async createTask(task){
   await assertCurrent();
   const response=await guarded("https://yougile.com/api-v2/tasks",{method:"POST",headers:{Authorization:"Bearer "+apiKey,"content-type":"application/json"},body:JSON.stringify(task)});
   const result=await response.json();if(!text(String(result?.id??"")))throw fail("task_create_unconfirmed",502);
   return {id:String(result.id)};
  }
 });
}
export async function handleConnectedYouGile({request,operation,pool,actor,env,id,json,readJson,runtime=createConnectRuntime({pool,actor,env}),fetchImpl=globalThis.fetch,clock=()=>new Date()}){
 if(env.DUMICH_CONNECT_YOUGILE_ENABLED!=="true")return json({error:"feature_disabled"},503);
 if(!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
 try{
 const isRead=request.method==="GET"&&["project","boards","columns"].includes(operation);
 const isWrite=request.method==="POST"&&["prepare","execute"].includes(operation);
 if(!isRead&&!isWrite)return json({error:"not_found"},404);
 if(operation==="execute"&&!secureEqual(request.headers.get("x-dumrauf-approval-token"),env.DUMRAUF_YOUGILE_APPROVAL_TOKEN))return json({error:"explicit_host_approval_required"},403);
 const body=isWrite?await readJson(request,12000):null;
 if(isWrite&&(!body||typeof body!=="object"||Array.isArray(body)))return json({error:"invalid_request"},400);
 return json(await runtime.withActiveConnection(id,"yougile",async({row,credentials,assertCurrent})=>{
  const client=createScopedYouGile({apiKey:credentials.apiKey,projectId:row.external_id,assertCurrent,fetchImpl});
  if(operation==="project")return {project:await client.project()};
  if(operation==="boards")return {boards:await client.boards()};
  if(operation==="columns")return {columns:await client.columns(new URL(request.url).searchParams.get("boardId"))};
  const connectionScope={connectionId:id,objectId:row.object_id,projectId:row.external_id,revision:Number(row.revision)};
  const store=createYouGilePostgresStore({pool:createTenantScopedPool({pool,getTenantId:()=>actor.tenantId}),clock});
  const service=createApprovedYouGileTaskService({client,store,clock,connectionScope,authorizeDestination:client.authorizeDestination});
  if(operation==="prepare"){
   if(!text(body.title)||!text(body.boardId)||!text(body.columnId)||(body.description!==undefined&&(typeof body.description!=="string"||body.description.length>4000)))throw fail("invalid_request",400);
   // No arbitrary assignees or cross-project selectors accepted at this stage.
   if(Object.keys(body).some(k=>!["title","description","boardId","columnId"].includes(k)))throw fail("invalid_request",400);
   return {...await service.prepare({tenantId:actor.tenantId,actorId:actor.id,title:body.title,description:body.description,destination:{projectId:row.external_id,boardId:body.boardId,columnId:body.columnId}}),confirmationRequired:true};
  }
  if(!text(body.approvalId)||!text(body.fingerprint)||Object.keys(body).some(k=>!["approvalId","fingerprint"].includes(k)))throw fail("invalid_request",400);
  return service.executeApproved({tenantId:actor.tenantId,actorId:actor.id,approvalId:body.approvalId,approvedFingerprint:body.fingerprint});
 }));
 }catch(e){const status=e?.code==="42501"?403:e?.code==="40001"?409:[400,403,409,413,503].includes(e?.status)?e.status:502;
 return json({error:status===403?"forbidden":status===409?"connection_changed":status===400?"invalid_request":"yougile_operation_unconfirmed"},status);}
}
