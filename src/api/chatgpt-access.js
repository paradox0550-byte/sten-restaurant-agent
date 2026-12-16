import {createOrganizationRepository} from "../core/postgres-organization-repository.js";
import {validBusinessId} from "../../frontend/business-workspaces.js";
import {delegatedConfig} from "./mcp-delegated-auth.js";
export const CHATGPT_SECTIONS=Object.freeze(["finance","operations","people","guests","marketing","audits","communications","tasks","documents","integrations","tasks_write","calendar_sync"]);
const owner=actor=>!!actor?.id&&!!actor.tenantId&&["owner","admin"].includes(actor.role);
async function scoped(pool,actor,write,work){
 if(!owner(actor))throw Object.assign(Error("Access denied"),{code:"42501"});
 const c=await pool.connect();let discard;
 try{
  await c.query(write?"BEGIN":"BEGIN READ ONLY");
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
  const r=await work(c);await c.query("COMMIT");return r;
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
}
export async function readChatgptAccess(pool,actor){
 return scoped(pool,actor,false,async c=>{
  const d=(await c.query("SELECT dumich_business.chatgpt_permissions() AS result")).rows[0]?.result;
  if(!Array.isArray(d)||d.some(g=>!validBusinessId(g.objectId)||!Array.isArray(g.sections)||g.sections.some(s=>!CHATGPT_SECTIONS.includes(s))))throw Error("Invalid access response");
  return d;
 });
}
export function validateAccessUpdate(b){
 if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).some(k=>!["objectId","sections","days","confirm"].includes(k))||!validBusinessId(b.objectId)||!Array.isArray(b.sections)||b.sections.length>12||new Set(b.sections).size!==b.sections.length||b.sections.some(s=>!CHATGPT_SECTIONS.includes(s))||b.confirm!==true||![1,7,30].includes(b.days))throw Error("invalid_access");
 if(b.sections.includes("tasks_write")&&!b.sections.includes("tasks")||b.sections.includes("calendar_sync")&&!["tasks","tasks_write","integrations"].every(x=>b.sections.includes(x)))throw Error("invalid_access");
 return {objectId:b.objectId.toLowerCase(),sections:b.sections,days:b.days};
}
export async function handleChatgptAccess({request,path,pool,actor,env,json,readJson}){
 if(env.DUMICH_DEPLOYMENT_ENV!=="dev"||env.DUMICH_MCP_ACCESS_ENABLED!=="true")return json({error:"feature_disabled"},503);
 if(!owner(actor))return json({error:"forbidden"},403);
 if(path!=="/v1/chatgpt/access")return json({error:"not_found"},404);
 try{
  if(request.method==="GET"){
   const registry=await createOrganizationRepository({pool,actor}).list();
   return json({objects:registry.objects.filter(o=>o.active).map(({id,name})=>({id,name})),grants:await readChatgptAccess(pool,actor),businessTransportEnabled:env.DUMICH_MCP_BUSINESS_READ_ENABLED==="true"&&!!env.DUMICH_MCP_RESOURCE_URL&&!!env.DUMICH_MCP_AUTHORIZATION_SERVER&& (env.DUMICH_MCP_EXTERNAL_ISSUER_ENABLED!=="true"||!!delegatedConfig(env))});
  }
  if(request.method!=="POST")return json({error:"method_not_allowed"},405);
  let b;try{b=validateAccessUpdate(await readJson(request,4096));}catch{return json({error:"invalid_access"},400);}
  await scoped(pool,actor,true,c=>c.query("SELECT dumich_business.chatgpt_set_access($1::uuid,$2::text[],$3)",[b.objectId,b.sections,b.days]));
  return json({grants:await readChatgptAccess(pool,actor)});
 }catch(e){if(e.code==="42501")return json({error:"forbidden"},403);if(["22023","23514","22P02"].includes(e.code))return json({error:"invalid_access"},400);throw e;}
}
