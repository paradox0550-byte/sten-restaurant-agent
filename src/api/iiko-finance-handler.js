import {createConnectRuntime,errorCode} from "../integrations/connect-runtime.js";
import {createIikoAdapter} from "../integrations/iiko/cloud-adapter.js";
import {createOrganizationRepository} from "../core/postgres-organization-repository.js";
export async function handleIikoFinance({request,path,pool,actor,env,json,readJson}){
 if(!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
 if(env.DUMICH_IIKO_ENABLED!=="true")return json({error:"feature_disabled"},503);
 if(request.method==="GET"&&path==="/v1/finance/iiko/latest"&&env.DUMICH_CONNECT_ENABLED==="true"){
 try{return json({snapshot:await createConnectRuntime({pool,actor,env}).latestSales(new URL(request.url).searchParams.get("objectId"))});}
 catch(e){return json({error:"snapshot_unavailable"},e?.code==="42501"?403:e?.status===400?400:503);}
 }
 if(request.method!=="POST"||path!=="/v1/finance/iiko/sales")return json({error:"not_found"},404);
 const b=await readJson(request,4096);
 if(!b||typeof b.objectId!=="string")return json({error:"invalid_object"},400);
 if(env.DUMICH_CONNECT_ENABLED==="true"){
 try{
 const report=await createConnectRuntime({pool,actor,env}).sales(b.objectId,{start:b.start,end:b.end});
 return json({report});
 }catch(e){return json({error:e?.status===400?"invalid_request":e?.status===409?"connection_changed":e?.status===403||e?.code==="42501"?"forbidden":"iiko_connection_unavailable",diagnostic:errorCode(e)},e?.status===400?400:e?.status===409?409:e?.status===403||e?.code==="42501"?403:503);}
 }
 // Single explicitly provisioned tenant/object binding for initial deployment; never use shared fallback.
 if(actor.tenantId!==env.DUMICH_IIKO_TENANT_ID||b.objectId!==env.DUMICH_IIKO_OBJECT_ID)return json({error:"integration_not_configured"},503);
 const registry=await createOrganizationRepository({pool,actor}).list();
 if(!registry.objects.some(o=>o.id===b.objectId&&o.active))return json({error:"forbidden"},403);
 try{
 const adapter=createIikoAdapter({credentials:{appId:env.DUMICH_IIKO_APP_ID,clientSecret:env.DUMICH_IIKO_CLIENT_SECRET,apiKey:env.DUMICH_IIKO_API_KEY,organizationId:env.DUMICH_IIKO_ORGANIZATION_ID,currency:env.DUMICH_IIKO_CURRENCY,taxBasis:env.DUMICH_IIKO_TAX_BASIS}});
 const report=await adapter.sales({start:b.start,end:b.end});
 return json({report:{...report,objectId:b.objectId}});
 }catch(e){return json({error:"iiko_report_unavailable",upstreamStatus:e.upstreamStatus??null},502);}
}
