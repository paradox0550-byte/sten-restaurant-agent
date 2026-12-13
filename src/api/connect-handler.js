import {readEngineStatus} from "../integrations/autonomous-sync.js";
import {createGoogleConnect} from "../integrations/connect-google.js";
import {handleConnectedYouGile} from "../integrations/connect-yougile.js";
import {activateTelegramWebhook} from "../integrations/connect-telegram.js";
import {randomUUID} from "node:crypto";
import {createConnectRuntime,connectProviders} from "../integrations/connect-runtime.js";
export async function handleConnectRequest({request,path,pool,actor,env,json,readJson}){
 if(!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
 if(env.DUMICH_CONNECT_ENABLED!=="true")return json({error:"feature_disabled"},503);
 try{
 if(request.method==="GET"&&path==="/v1/integrations/connections/engine/status"){
  if(env.DUMICH_AUTONOMOUS_SYNC_ENABLED!=="true")return json({error:"feature_disabled"},503);
  return json(await readEngineStatus({pool,actor}));
 }
 const runtime=createConnectRuntime({pool,actor,env});
 if(request.method==="GET"&&path==="/v1/integrations/connections")return json({...await runtime.list(),catalog:connectProviders});
 const googlePath=path==="/v1/integrations/connections/google/begin"||path==="/v1/integrations/connections/google/finish";
 const googleCheck=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/google\/check$/.exec(path);
 if(googlePath||googleCheck){
  if(env.DUMICH_CONNECT_GOOGLE_ENABLED!=="true")return json({error:"feature_disabled"},503);
  if(request.method!=="POST")return json({error:"not_found"},404);
  const body=await readJson(request,8192),google=createGoogleConnect({pool,actor,env});
  return json(googleCheck?await google.check(googleCheck[1],body?.revision):path.endsWith("/begin")?await google.begin(body):await google.finish(body));
 }
 const rm=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/remarked\/(latest|report)$/.exec(path);
 if(rm){
 if(env.DUMICH_CONNECT_REMARKED_ENABLED!=="true")return json({error:"feature_disabled"},503);
 if(request.method==="GET"&&rm[2]==="latest")return json({snapshot:await runtime.latestGuestSales(rm[1])});
 if(request.method==="POST"&&rm[2]==="report"){const b=await readJson(request,4096);return json({report:await runtime.guestSales(rm[1],{start:b?.start,end:b?.end})});}
 return json({error:"not_found"},404);
 }
 const yg=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/yougile\/(project|boards|columns|prepare|execute)$/.exec(path);
 if(yg)return await handleConnectedYouGile({request,operation:yg[2],id:yg[1],pool,actor,env,json,readJson,runtime});
 if(request.method!=="POST")return json({error:"not_found"},404);
 if(path==="/v1/integrations/connections"){
  const body=await readJson(request,24000);return json(await runtime.save(randomUUID(),body),201);
 }
 const telegram=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/telegram\/activate$/.exec(path);
 if(telegram){const body=await readJson(request,4096);if(body?.confirm!==true)return json({error:"explicit_confirmation_required"},400);return json(await activateTelegramWebhook({pool,actor,env,id:telegram[1],revision:body.revision,runtime}));}
 const m=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/(save|check|pause|resume|disconnect|schedule)$/.exec(path);
 if(!m)return json({error:"not_found"},404);
 const body=await readJson(request,24000);
 return json(m[2]==="save"?await runtime.save(m[1],body):await runtime.change(m[1],m[2],body));
 }catch(e){
 const status=({"42501":403,"40001":409,"23505":409,"23514":400,"22023":400,"22P02":400})[e?.code]??([400,403,409,413,503].includes(e?.status)?e.status:503);
 const error=status===403?"forbidden":status===409?"connection_changed_or_duplicate":status===400?"invalid_connection_settings":status===413?"body_too_large":"connection_unavailable";
 return json({error},status);
 }
}
