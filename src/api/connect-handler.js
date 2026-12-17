import {createBotRegistry} from "../integrations/telegram/bot-registry.js";
import {readEngineStatus} from "../integrations/autonomous-sync.js";
import {createGoogleConnect,googleContentModes} from "../integrations/connect-google.js";
import {activateTelegramWebhook} from "../integrations/connect-telegram.js";
import {randomUUID} from "node:crypto";
import {createIikoAdapter} from "../integrations/iiko/cloud-adapter.js";
import {createConnectRuntime,connectProviders,boundedFetch,errorCode} from "../integrations/connect-runtime.js";
export async function handleConnectRequest({request,path,pool,actor,env,json,readJson}){
 if(!["owner","admin"].includes(actor.role))return json({error:"forbidden"},403);
 if(env.DUMICH_CONNECT_ENABLED!=="true")return json({error:"feature_disabled"},503);
 try{
 if(request.method==="GET"&&path==="/v1/integrations/connections/engine/status"){
  if(env.DUMICH_AUTONOMOUS_SYNC_ENABLED!=="true")return json({error:"feature_disabled"},503);
  return json(await readEngineStatus({pool,actor}));
 }
 const runtime=createConnectRuntime({pool,actor,env});
 if(request.method==="GET"&&path==="/v1/integrations/connections")return json({...await runtime.overview(),catalog:connectProviders,googleContentModes:googleContentModes(env)});
 if(request.method==="GET"&&path==="/v1/integrations/connections/history"){
  const filters=Object.fromEntries(new URL(request.url).searchParams);
  if(!/^\d{1,5}$/.test(filters.page??"0")||Number(filters.page)>10000||
   (filters.object&&!/^[0-9a-f-]{36}$/i.test(filters.object))||
   (filters.result&&!["success","error","cancelled"].includes(filters.result))||
   (filters.days&&!["1","7","30","90"].includes(filters.days))||
   Object.keys(filters).some(k=>!["object","provider","result","days","page"].includes(k)))return json({error:"invalid_filter"},400);
  return json(await runtime.events(filters));
 }
 if(request.method==="POST"&&path==="/v1/integrations/connections/iiko/organizations"){
  const {credentials}=await readJson(request,16000);
  if(!credentials||!connectProviders.iiko.fields.every(k=>typeof credentials[k]==="string"&&credentials[k].trim()&&credentials[k].length<=4096))return json({error:"invalid_credentials"},400);
  try{
   const organizations=await createIikoAdapter({credentials,fetchImpl:boundedFetch(globalThis.fetch)}).organizations();
   return json({organizations});
  }catch(e){return json({error:"iiko_discovery_failed",diagnostic:errorCode(e)},[401,403].includes(e.upstreamStatus)?403:e.upstreamStatus===429?429:503);}
 }
 const binding=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/telegram\/binding$/.exec(path);
 if(binding&&request.method==="POST"){
  if(env.DUMICH_TELEGRAM_MULTI_CHAT_ENABLED!=="true")return json({error:"feature_disabled"},503);
  const b=await readJson(request,4096);
  if(b?.confirm!==true||typeof b.enabled!=="boolean"||typeof b.chatId!=="string"||!/^-[0-9]{1,20}$/.test(b.chatId)||typeof b.objectId!=="string"||!/^[0-9a-f-]{36}$/i.test(b.objectId)||!Number.isSafeInteger(b.revision))return json({error:"invalid_binding"},400);
  if(b.enabled){
   const verified=await createBotRegistry({runtime}).verifyChat({registryConnectionId:binding[1],chatId:b.chatId,expectedBotId:b.botId});
   if(verified.tenantId!==actor.tenantId||verified.revision!==b.revision)return json({error:"connection_changed"},409);
  }
  const client=await pool.connect();let discard;
  try{
   await client.query("BEGIN");
   await client.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
   if(b.enabled&&b.notice===true)await client.query("SELECT dumich_telegram.configure_chat($1,true,true)",[b.chatId]);
   await client.query("SELECT dumich_connect.set_telegram_chat($1::uuid,$2::bigint,$3,$4,$5::uuid)",[binding[1],b.revision,b.chatId,b.enabled,b.objectId]);
   await client.query("COMMIT");return json({ok:true});
  }catch(e){try{await client.query("ROLLBACK");}catch(err){discard=err;}throw e;}finally{client.release(discard);}
 }
 const workspace=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/google\/workspace$/.exec(path);
 if(workspace&&request.method==="POST"){
  const input=await readJson(request,24576);
  if(!input||Object.keys(input).some(k=>!["provider","revision","alias","confirm","cursor","content"].includes(k)))return json({error:"invalid_selection"},400);
  try{return json(await createGoogleConnect({pool,actor,env}).workspace(runtime,workspace[1],input));}
  catch(e){if(e.upstreamStatus)return json({error:"google_unavailable"},e.upstreamStatus===429?429:[400,401,403,404].includes(e.upstreamStatus)?403:503);throw e;}
 }
 const googlePath=path==="/v1/integrations/connections/google/begin"||path==="/v1/integrations/connections/google/finish";
 const googleCheck=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/google\/check$/.exec(path);
 if(googlePath||googleCheck){
  if(env.DUMICH_CONNECT_GOOGLE_ENABLED!=="true")return json({error:"feature_disabled"},503);
  if(request.method!=="POST")return json({error:"not_found"},404);
  const body=await readJson(request,8192),google=createGoogleConnect({pool,actor,env});
  return json(googleCheck?await google.check(googleCheck[1],body?.revision):path.endsWith("/begin")?await google.begin(body):await google.finish(body));
 }
 const historical=/^\/v1\/integrations\/connections\/remarked\/analytics$/.test(path);
 if(historical&&request.method==="POST"){
 const b=await readJson(request,4096);
 return json({report:await runtime.historicalGuestAnalytics(b?.objectId,{start:b?.start,end:b?.end})});
 }
 const rm=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/remarked\/(latest|report|history-step)$/.exec(path);
 if(rm){
 if(env.DUMICH_CONNECT_REMARKED_ENABLED!=="true")return json({error:"feature_disabled"},503);
 if(request.method==="GET"&&rm[2]==="latest")return json({snapshot:await runtime.latestGuestSales(rm[1])});
 if(request.method==="POST"&&rm[2]==="history-step"){const b=await readJson(request,4096);return json(await runtime.historyStep(rm[1],b));}
 if(request.method==="POST"&&rm[2]==="report"){const b=await readJson(request,4096);return json({report:await runtime.guestSales(rm[1],{start:b?.start,end:b?.end})});}
 return json({error:"not_found"},404);
 }
 if(request.method!=="POST")return json({error:"not_found"},404);
 if(path==="/v1/integrations/connections"){
  const body=await readJson(request,24000);return json(await runtime.save(randomUUID(),body),201);
 }
 const inspect=/^\/v1\/integrations\/connections\/([0-9a-f-]{36})\/probe$/.exec(path);
 if(inspect){
  const {provider,revision}=await readJson(request,4096);
  if(provider==="telegram")return json(await activateTelegramWebhook({inspect:true,pool,actor,env,id:inspect[1],revision,runtime}));
  return json(await runtime.probe(inspect[1],provider,revision));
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
