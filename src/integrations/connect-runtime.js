import {createRemarkedPurchasesAdapter} from "./loyalty/remarked-purchases.js";
import {historicalAnalytics} from "./loyalty/historical-analytics.js";
import {nextHistoryWindow,planScheduledHistory} from "./loyalty/history-windows.js";
import {createHash,randomUUID} from "node:crypto";
import {createCredentialVault} from "./credential-vault.js";
import {createIikoAdapter} from "./iiko/cloud-adapter.js";
import {ReMarkedReadClient} from "./loyalty/remarked-client.js";

const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const text=(v,max=200)=>typeof v==="string"&&v.trim().length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
export const connectProviders=Object.freeze({
 iiko:{fields:["appId","clientSecret","apiKey"],mapping:"ID организации iiko",sync:true},
 telegram:{fields:["token"],mapping:"ID рабочей группы Telegram",sync:false},
 remarked:{fields:["purchasesToken"],mapping:"ID точки продаж ReMarked",sync:true},
 premium_bonus:{fields:[],mapping:"ID заведения Premium Bonus",sync:false,availability:"vendor_contract_required"},
 gmail:{fields:[],mapping:"Google OAuth",sync:false},
 google_drive:{fields:[],mapping:"Google OAuth",sync:false},
 google_calendar:{fields:[],mapping:"Google OAuth",sync:false}
});
function record(v){return v&&typeof v==="object"&&!Array.isArray(v);}
export function settingsOf(body){
 if(!record(body)||Object.keys(body).some(k=>!["objectId","provider","label","externalId","settings","credentials","revision"].includes(k)))throw fail("invalid_settings");
 const {provider,objectId,label,externalId,revision}=body, p=Object.hasOwn(connectProviders,provider)?connectProviders[provider]:null;
 if(!p||!p.fields.length||!uuid(objectId)||!text(label,120)||!text(externalId)||!Number.isSafeInteger(revision)||revision<0)throw fail("invalid_settings");
 if(provider==="telegram"&&!/^-[0-9]{1,20}$/.test(externalId))throw fail("invalid_mapping");
 if(provider==="iiko"&&!uuid(externalId))throw fail("invalid_mapping");
 if(provider==="remarked"&&!/^\d{1,20}$/.test(externalId))throw fail("invalid_mapping");
 const settings=body.settings??{};
 if(!record(settings)||Object.keys(settings).some(k=>provider!=="iiko"||!["currency","taxBasis"].includes(k)))throw fail("invalid_settings");
 if(provider==="iiko"&&(!/^[A-Z]{3}$/.test(settings.currency)||!["net","gross"].includes(settings.taxBasis)))throw fail("invalid_finance_settings");
 if(body.credentials!==undefined){
  if(!record(body.credentials)||Object.keys(body.credentials).length!==p.fields.length||!p.fields.every(k=>Object.hasOwn(body.credentials,k)&&text(body.credentials[k],4096)))throw fail("invalid_credentials");
  if(provider==="telegram"&&!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(body.credentials.token))throw fail("invalid_bot_token");
 }
 if(revision===0&&!body.credentials)throw fail("credential_required");
 return {provider,objectId,label:label.trim(),externalId:externalId.trim(),revision,settings};
}
export function vaultFor(env){
 try{
 const raw=JSON.parse(env.DUMICH_CONNECT_KEYS_JSON??"{}");
 if(!record(raw))throw Error();
 const keys=new Map(Object.entries(raw).map(([v,k])=>{if(!/^[a-zA-Z0-9_-]{1,40}$/.test(v)||typeof k!=="string"||! /^[0-9a-fA-F]{64}$/.test(k))throw Error();return [v,Buffer.from(k,"hex")];}));
 return createCredentialVault({keys,activeVersion:env.DUMICH_CONNECT_ACTIVE_VERSION});
 }catch{throw fail("VAULT_UNAVAILABLE",503);}
}
const scopeOf=(row)=>({tenantId:row.tenant_id,objectId:row.object_id,provider:row.provider,connectionId:row.connection_id});
export function createConnectRepository({pool,actor,worker=false}){
 if(!actor?.id||!actor.tenantId||!["owner","admin"].includes(actor.role))throw fail("forbidden",403);
 async function invoke(op,id,body={}){
 const c=await pool.connect();let discard;
 try{
 await c.query("BEGIN");
 await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
 const r=await c.query(worker?"SELECT dumich_connect.worker_manage($1,$2::uuid,$3::jsonb) AS result":"SELECT dumich_connect.manage($1,$2::uuid,$3::jsonb) AS result",[op,id,JSON.stringify(body)]);
 await c.query("COMMIT");return r.rows[0]?.result??null;
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }
 async function history(op,id,revision,period,records,claimId){
 const c=await pool.connect();let discard;
 try{
 await c.query("BEGIN");
 await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
 if(worker){
 if(!["coverage","write"].includes(op)||!uuid(claimId))throw fail("forbidden",403);
 const result=await c.query("SELECT dumich_connect.worker_history($1,$2,$3,$4,$5,$6,$7::jsonb) AS result",[op,id,revision,claimId,period.start,period.end,JSON.stringify(records??null)]);
 await c.query("COMMIT");return result.rows[0]?.result;
 }
 const args=[id,revision,period.start,period.end];
 const sql=op==="write"?"SELECT dumich_connect.history_write($1,$2,$3,$4,$5::jsonb) AS result":op==="read"?"SELECT dumich_connect.history_read($1,$2,$3,$4) AS result":"SELECT dumich_connect.history_coverage($1,$2,$3,$4) AS result";
 if(op==="write")args.push(JSON.stringify(records));
 const result=await c.query(sql,args);await c.query("COMMIT");return result.rows[0]?.result;
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }
 async function historyRequest(id,revision,period,mode,claimId){
 const c=await pool.connect();let discard;
 try{
  await c.query("BEGIN");
  await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
  const result=worker?await c.query("SELECT dumich_connect.history_requested_window($1,$2,$3) AS result",[id,revision,claimId]):await c.query("SELECT dumich_connect.history_request($1,$2,$3,$4,$5) AS result",[id,revision,period.start,period.end,mode]);
  await c.query("COMMIT");return result.rows[0]?.result??null;
 }catch(e){try{await c.query("ROLLBACK");}catch(err){discard=err;}throw e;}finally{c.release(discard);}
 }
 async function facts(filters=null){
 if(worker)throw fail("forbidden",403);
 const c=await pool.connect();let discard;
 try{
 await c.query("BEGIN READ ONLY");
 await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
 const r=await c.query("SELECT dumich_connect.connection_facts($1::jsonb) AS result",[filters?JSON.stringify(filters):null]);
 await c.query("COMMIT");return r.rows[0].result;
 }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }
 return Object.freeze({facts,history,historyRequest,invoke,list:()=>invoke("list",null),resolve:(id,purpose)=>invoke("resolve",id,{purpose})});
}
export const boundedFetch=fetchImpl=>async(url,options={})=>{
 const u=new URL(url);
 if(u.protocol!=="https:"||!["api.telegram.org","app.remarked.ru","api-ru.iiko.services"].includes(u.hostname)||u.username||u.password||u.port)throw fail("UPSTREAM_UNAVAILABLE",502);
 const response=await fetchImpl(url,{...options,redirect:"error",signal:options.signal??AbortSignal.timeout(12000)});
 if(!response.ok){try{await response.body?.cancel();}catch{}throw Object.assign(Error("upstream"),{upstreamStatus:response.status});}
 // Limit every response to 4 MiB, even adapters which use .json() or .text().
 const reader=response.body?.getReader();if(!reader)throw fail("INVALID_RESPONSE",502);
 let size=0;const chunks=[];try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4000000){await reader.cancel();throw fail("INVALID_RESPONSE",502);}chunks.push(value);}}finally{reader.releaseLock();}
 return new Response(Buffer.concat(chunks),{status:response.status,headers:{"content-type":"application/json"}});
};
export function errorCode(e){
 const s=e?.upstreamStatus??e?.status;
 if(e?.code==="VAULT_UNAVAILABLE"||e?.code==="INVALID_RESPONSE"||e?.code==="PERMISSION_UNVERIFIED")return e.code;
 return [401,403].includes(s)?"AUTH_DENIED":s===429?"RATE_LIMIT":"UPSTREAM_UNAVAILABLE";
}
export function yesterday(timezone,now=new Date()){
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const part=k=>parts.find(p=>p.type===k).value;
 const d=new Date(Date.UTC(+part("year"),+part("month")-1,+part("day")-1));return d.toISOString().slice(0,10);
}
export function createConnectedAdapters({fetchImpl=globalThis.fetch}={}){
 const guarded=boundedFetch(fetchImpl);
 const iiko=(row,credentials)=>createIikoAdapter({credentials:{...credentials,organizationId:row.external_id,currency:row.settings.currency,taxBasis:row.settings.taxBasis},fetchImpl:guarded});
 const remarked=(row,credentials)=>createRemarkedPurchasesAdapter({token:credentials.purchasesToken,point:row.external_id,fetchImpl:guarded});
 return Object.freeze({
 async organizations(credentials){return createIikoAdapter({credentials,fetchImpl:guarded}).organizations();},
 async guestSales(row,credentials,period,history=null){if(row.provider!=="remarked")throw fail("invalid_provider");return remarked(row,credentials).report(period,history);},
 async sales(row,credentials,period){if(row.provider!=="iiko")throw fail("invalid_provider");return iiko(row,credentials).sales(period);},
 async check(row,credentials){
  const provider=row.provider;
  if(provider==="iiko"){
   const day=yesterday(row.timezone||"Europe/Moscow");const report=await iiko(row,credentials).sales({start:day,end:day});
   return {verified:true,health:{authorization:"accepted",permission:"sales_report_read",mapping:"organization_matched",dataVerified:report.rows>0&&report.revenue!==null,fields:report.availableFields}};
  }
  if(provider==="telegram"){
   if(!/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(credentials.token))throw fail("AUTH_DENIED",403);
   const get=async(method,params={})=>{const r=await guarded("https://api.telegram.org/bot"+credentials.token+"/"+method+"?"+new URLSearchParams(params),{method:"GET"});const data=await r.json();if(data?.ok!==true)throw fail("INVALID_RESPONSE",502);return data.result;};
   const me=await get("getMe");
   if(me?.is_bot!==true||!Number.isSafeInteger(me.id))throw fail("INVALID_RESPONSE",502);
   const member=await get("getChatMember",{chat_id:row.external_id,user_id:String(me.id)});
   if(!["member","administrator","creator"].includes(member?.status))throw fail("PERMISSION_UNVERIFIED",403);
   return {verified:true,health:{authorization:"accepted",permission:"bot_chat_membership",mapping:"chat_membership_confirmed",messageAccess:"not_checked"}};
  }
  if(provider==="remarked"){
   if(credentials.purchasesToken){
    const day=yesterday("Europe/Moscow"),start=new Date(Date.parse(day)-6*86400000).toISOString().slice(0,10);
    let report;
    try{report=await remarked(row,credentials).report({start,end:day});}
    catch(e){
     if(![401,403].includes(e?.upstreamStatus))throw e;
     // A point-specific denial does not prove that the token is invalid.
     const to=new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
     const probe=await guarded("https://app.remarked.ru/api/v1/api",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"PurchasesApi.GetPurchasesData",params:{token:credentials.purchasesToken,from:start+" 00:00:00",to:to+" 00:00:00",order:"DESC",limit:100,offset:0,with_items:false}})});
     const p=await probe.json();
     if(p?.jsonrpc!=="2.0"||p.id!==1||p.result?.status!=="ok"||!Array.isArray(p.result.data)||p.result.data.length>100)throw fail("INVALID_RESPONSE",502);
     // Never return or persist unscoped receipts or their guest data.
     const observedPointIds=[...new Set(p.result.data.map(r=>String(r?.point??"")).filter(v=>/^\d{1,15}$/.test(v)&&Number(v)>0).map(v=>String(Number(v))))].sort((a,b)=>Number(a)-Number(b));
     return {verified:false,errorCode:"PERMISSION_UNVERIFIED",health:{authorization:"accepted",permission:"purchases_read",mapping:"point_access_denied",observedPointIds,discoveryScope:"recent_sample_not_complete"}};
    }
    return {verified:report.mapping==="point_matched",...(report.mapping==="point_matched"?{}:{errorCode:"PERMISSION_UNVERIFIED"}),health:{authorization:"accepted",permission:"purchases_read",mapping:report.mapping}};
   }
   const client=new ReMarkedReadClient({cashboxToken:credentials.cashboxToken,fetchImpl:guarded});
   await client.getCashboxConfig();
   return {verified:false,errorCode:"PERMISSION_UNVERIFIED",health:{authorization:"endpoint_responded",permission:"cashbox_config_read_unverified",mapping:"not_verified"}};
  }
  return {verified:false,errorCode:"PERMISSION_UNVERIFIED",health:{authorization:"not_checked",permission:provider==="premium_bonus"?"vendor_contract_required":"adapter_not_available",mapping:"not_verified"}};
 }
 });
}
export function createConnectRuntime({pool,actor,env=process.env,adapters=createConnectedAdapters()}){
 const repository=createConnectRepository({pool,actor,worker:env.DUMICH_WORKER_SCOPED_EXECUTION==="true"});
 const historyEnabled=env.DUMICH_REMARKED_HISTORY_ENABLED==="true";
 const localHistoryKey=typeof env.DUMICH_REMARKED_HISTORY_KEY==="string"&&/^[0-9a-fA-F]{64}$/.test(env.DUMICH_REMARKED_HISTORY_KEY);
 const historySink=(row,claimId)=>{
  const raw=env.DUMICH_REMARKED_HISTORY_KEY;
  if(typeof raw!=="string"||! /^[0-9a-fA-F]{64}$/.test(raw))throw fail("VAULT_UNAVAILABLE",503);
  return {key:Buffer.from(raw,"hex"),scope:JSON.stringify([row.tenant_id,row.object_id,row.connection_id,row.external_id]),persist:async data=>repository.history("write",row.connection_id,row.revision,data.period,data.records,claimId)};
 };
 const validateClosedPeriod=period=>{
  const {start,end}=period??{};
  const valid=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  if(!valid(start)||!valid(end)||end<start||end>yesterday("Europe/Moscow")||Date.parse(end)-Date.parse(start)>364*86400000)throw fail("invalid_period");
  return 1+(Date.parse(end)-Date.parse(start))/86400000;
 };
 async function resolve(id,purpose){
 if(!uuid(id))throw fail("invalid_connection");
 const row=await repository.resolve(id,purpose);
 if(!row||!Object.hasOwn(connectProviders,row.provider)||row.tenant_id!==actor.tenantId||row.connection_id!==id)throw fail("forbidden",403);
 let credentials;try{credentials=vaultFor(env).open(scopeOf(row),row.envelope);}catch{throw fail("VAULT_UNAVAILABLE",503);}
 return {row,credentials};
 }
 return Object.freeze({
 async overview(){
 const data=await this.list();
 const facts=await repository.facts().catch(()=>null);
 const active=new Set(data.objects.map(o=>o.id));
 return {...data,events:[],connections:data.connections.filter(c=>active.has(c.object_id)).map(c=>{
  const f=facts?.[c.connection_id];
  return {...c,facts:f&&String(c.revision)===String(f.revision)?f:null};
 })};
 },
 async events(filters){
 const rows=await repository.facts(filters);
 return {events:rows.slice(0,10),more:rows.length>10};
 },
 list:async()=>{const data=await repository.list();return {...data,connections:data.connections.filter(c=>Object.hasOwn(connectProviders,c.provider)),events:(data.events??[]).filter(e=>!e.provider||Object.hasOwn(connectProviders,e.provider))};},
 // Server-only capability. Never serialize credentials to a response.
 async withActiveConnection(id,provider,work){
  const {row,credentials}=await resolve(id,"sync");
  if(row.provider!==provider||typeof work!=="function")throw fail("invalid_provider");
  const assertCurrent=async()=>{
   const current=await repository.resolve(id,"sync");
   if(current.tenant_id!==actor.tenantId||current.provider!==provider||current.object_id!==row.object_id||String(current.revision)!==String(row.revision))throw fail("revision_changed",409);
  };
  await assertCurrent();
  const result=await work({row,credentials,assertCurrent});
  await assertCurrent();
  return result;
 },
 async probe(id,provider,revision){
  if(!["iiko","remarked"].includes(provider)||!Number.isSafeInteger(revision))throw fail("invalid_probe");
  if((provider==="iiko"?env.DUMICH_IIKO_ENABLED:env.DUMICH_CONNECT_REMARKED_ENABLED)!=="true")throw fail("feature_disabled",503);
  return this.withActiveConnection(id,provider,async({row,credentials})=>{
   if(Number(row.revision)!==revision)throw fail("revision_changed",409);
   const result=await adapters.check(row,credentials);
   return {probe:true,verified:result.verified===true,hasData:result.health?.dataVerified===true};
  });
 },
 async save(id,body){
 const settings=settingsOf(body);if(!uuid(id))throw fail("invalid_connection");
 if(settings.provider==="iiko"){
 const credentials=body.credentials??(await resolve(id,"check")).credentials;
 const options=await adapters.organizations(credentials);
 if(!options.some(o=>o.id===settings.externalId))throw fail("PERMISSION_UNVERIFIED",403);
 }
 const envelope=body.credentials?vaultFor(env).seal({tenantId:actor.tenantId,objectId:settings.objectId,provider:settings.provider,connectionId:id},body.credentials):undefined;
 return repository.invoke("save",id,{...settings,...(envelope?{envelope}:{})});
 },
 async change(id,op,body){
 if(!uuid(id)||!record(body)||!Number.isSafeInteger(body.revision)||body.revision<1)throw fail("invalid_settings");
 if(op==="check"){
  const row=await repository.resolve(id,"check");if(["gmail","google_drive","google_calendar"].includes(row.provider))throw fail("use_google_check",400);if(Number(row.revision)!==body.revision)throw fail("revision_changed",409);
  let result;try{const resolved=await resolve(id,"check");if(Number(resolved.row.revision)!==body.revision)throw fail("revision_changed",409);result=await adapters.check(resolved.row,resolved.credentials);}catch(e){result={verified:false,errorCode:errorCode(e),health:{authorization:"not_confirmed",permission:"not_confirmed",mapping:"not_confirmed"}};}
  return repository.invoke("check",id,{revision:body.revision,...result});
 }
 if(op==="schedule"){
  const row=await repository.resolve(id,"sync");
  if(row.provider==="remarked"&&env.DUMICH_CONNECT_REMARKED_ENABLED!=="true")throw fail("feature_disabled",503);
  if(typeof body.enabled!=="boolean"||!Number.isSafeInteger(body.intervalMinutes)||body.intervalMinutes<60||body.intervalMinutes>10080)throw fail("invalid_schedule");
  return repository.invoke(op,id,{revision:body.revision,enabled:body.enabled,intervalMinutes:body.intervalMinutes});
 }
 if(!["pause","resume","disconnect"].includes(op))throw fail("invalid_operation");
 if(op==="resume"){const row=await repository.resolve(id,"check");if(!Object.hasOwn(connectProviders,row.provider))throw fail("invalid_provider",403);if(row.provider==="premium_bonus")throw fail("vendor_contract_required",503);}
 return repository.invoke(op,id,{revision:body.revision});
 },
 async historicalGuestAnalytics(objectId,period){
 if(env.DUMICH_REMARKED_HISTORY_ENABLED!=="true")throw fail("feature_disabled",503);
 if(!uuid(objectId))throw fail("invalid_object");
 const list=await repository.list();
 const match=list.connections.find(c=>c.object_id===objectId&&c.provider==="remarked");
 if(!match)throw fail("integration_not_configured",503);
 const row=await repository.resolve(match.connection_id,"sync");
 if(row.object_id!==objectId||row.tenant_id!==actor.tenantId||row.provider!=="remarked")throw fail("forbidden",403);
 const data=await repository.history("read",match.connection_id,row.revision,period);
 let historyRequest=null;
 if(row.history_revision!=null&&!localHistoryKey)historyRequest=await repository.historyRequest(match.connection_id,row.revision,period,"status").catch(()=>null);
 return {objectId,historyRequest,sourceRevision:String(row.revision),sourceGeneration:String(row.history_revision??row.revision),source:"Neon ReMarked history",...historicalAnalytics({...data,...period})};
 },
 async latestGuestSales(id){
 if(!uuid(id))throw fail("invalid_connection");
 const row=await repository.resolve(id,"sync");
 if(row.provider!=="remarked"||row.tenant_id!==actor.tenantId)throw fail("forbidden",403);
 const result=await repository.invoke("snapshot",id);
 return result?{...result,report:{...result.report,objectId:row.object_id}}:null;
 },
 async guestSales(id,period){
 if(!uuid(id))throw fail("invalid_connection");
 const {row,credentials}=await resolve(id,"sync");if(row.provider!=="remarked")throw fail("invalid_provider");
 const closed=historyEnabled&&typeof period?.end==="string"&&period.end<=yesterday("Europe/Moscow");
 if(closed)validateClosedPeriod(period);
 const save=closed&&localHistoryKey;
 const report=await adapters.guestSales(row,credentials,period,save?historySink(row):null);
 const current=await repository.resolve(id,"sync");if(String(current.revision)!==String(row.revision))throw fail("revision_changed",409);
 let historyQueued=false,historyComplete=save,historyUnavailable=false;
 if(closed&&!save){
  try{const result=await repository.historyRequest(id,row.revision,period,"load");historyQueued=result?.queued===true;historyComplete=result?.coverage?.complete===true;}
  catch{historyUnavailable=true;}
 }
 return {...report,objectId:row.object_id,historySaved:historyComplete,historyQueued,historyUnavailable};
 },
 // One bounded, resumable import request. Completed (including empty) days
 // are committed before returning; the next request resumes from coverage.
 async historyStep(id,{start,end,revision,mode}={}){
  if(!historyEnabled)throw fail("feature_disabled",503);
  if(!Number.isSafeInteger(revision)||! ["load","repair","refresh"].includes(mode))throw fail("invalid_history_request");
  const period={start,end},expectedDays=validateClosedPeriod(period);
  return this.withActiveConnection(id,"remarked",async({row,credentials,assertCurrent})=>{
   if(Number(row.revision)!==revision)throw fail("revision_changed",409);
   if(!localHistoryKey){const result=await repository.historyRequest(id,revision,period,mode);if(!result?.coverage)throw fail("INVALID_RESPONSE",502);return {...result,period,window:null,source:"Neon ReMarked history"};}
   let covered=await repository.history("coverage",id,revision,period);
   if(!Array.isArray(covered))throw fail("INVALID_RESPONSE",502);
   const window=mode==="refresh"?{start:end,end}:nextHistoryWindow({closedThrough:end,covered,historyDays:expectedDays,maxDays:7});
   if(window){await adapters.guestSales(row,credentials,window,historySink(row));await assertCurrent();covered=await repository.history("coverage",id,revision,period);}
   if(!Array.isArray(covered))throw fail("INVALID_RESPONSE",502);
   return {period,window,coverage:{coveredDays:covered.length,expectedDays,complete:covered.length===expectedDays},source:"Neon ReMarked history"};
  });
 },
 async latestSales(objectId){
 if(!uuid(objectId))throw fail("invalid_object");
 const list=await repository.list();const match=list.connections.find(c=>c.object_id===objectId&&c.provider==="iiko");if(!match)throw fail("integration_not_configured",503);
 const result=await repository.invoke("snapshot",match.connection_id);return result?{...result,report:{...result.report,objectId}}:null;
 },
 async sales(objectId,period){
 if(!uuid(objectId))throw fail("invalid_object");
 const list=await repository.list();const match=list.connections.find(c=>c.object_id===objectId&&c.provider==="iiko");
 if(!match)throw fail("integration_not_configured",503);
 const {row,credentials}=await resolve(match.connection_id,"sync");
 const report=await adapters.sales(row,credentials,period);
 // Recheck state/revision before returning data: no stale results after change.
 const current=await repository.resolve(match.connection_id,"sync");
 if(String(current.revision)!==String(row.revision))throw fail("revision_changed",409);
 return {...report,objectId};
 },
 async runDue(id,now=new Date()){
 const current=await repository.resolve(id,"sync");
 if(current.provider==="remarked"&&env.DUMICH_CONNECT_REMARKED_ENABLED!=="true")return {status:"skipped"};
 const revision=Number(current.revision),claimId=randomUUID();
 const claim=await repository.invoke("claim",id,{revision,claimId});if(!claim)return {status:"skipped"};
 const day=yesterday(current.provider==="remarked"?"Europe/Moscow":claim.timezone,now);let result;
 try{
 const {row,credentials}=await resolve(id,"sync");if(Number(row.revision)!==revision)throw fail("revision_changed",409);
 let period={start:day,end:day},history=null;
 if(row.provider==="remarked"&&env.DUMICH_REMARKED_HISTORY_ENABLED==="true"){
 const historyDays=Number(env.DUMICH_REMARKED_HISTORY_DAYS??"365");
 // Backfill authorization follows the source generation, not schedule edits.
 const backfill=env.DUMICH_WORKER_SCOPED_EXECUTION==="true"&&
  env.DUMICH_REMARKED_BACKFILL_TARGET===createHash("sha256").update(JSON.stringify([row.tenant_id,id,String(row.history_revision??row.revision)])).digest("hex");
 history=historySink(row,claimId);
 // Keep the latest closed day available even while an older archive is backfilled.
 const recent=await repository.history("coverage",id,revision,{start:day,end:day},null,claimId);
 if(!Array.isArray(recent))throw fail("INVALID_RESPONSE",502);
 if(!recent.includes(day))await adapters.guestSales(row,credentials,{start:day,end:day},history);
 const pending=row.history_revision==null?null:await repository.historyRequest(id,revision,null,null,claimId);
 if(pending){
  const days=1+(Date.parse(pending.end)-Date.parse(pending.start))/86400000;
  if(!Number.isInteger(days)||days<1||days>365)throw fail("INVALID_RESPONSE",502);
  const covered=await repository.history("coverage",id,revision,{start:pending.start,end:pending.end},null,claimId);
  period=pending.mode==="refresh"?{start:pending.end,end:pending.end}:nextHistoryWindow({closedThrough:pending.end,historyDays:days,covered,maxDays:7})??{start:pending.end,end:pending.end};
 }else period=await planScheduledHistory({
  priorityFrom:backfill?env.DUMICH_REMARKED_BACKFILL_PRIORITY:undefined,
  closedThrough:day,historyDays,backfillFrom:backfill?env.DUMICH_REMARKED_BACKFILL_FROM:undefined,
  coverage:window=>repository.history("coverage",id,revision,window,null,claimId)
 });
 }
 const report=row.provider==="remarked"?await adapters.guestSales(row,credentials,period,history):await adapters.sales(row,credentials,period);
 result={...period,report};
 }catch(e){result={errorCode:errorCode(e)};}
 await repository.invoke("sync",id,{revision,claimId,...result});
 return {status:result.errorCode?"error":"success"};
 }
 });
}
export async function runConnectScheduler({schedulerPool,pool,env=process.env,adapters,limit=25,filteredDue=false}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>25)throw fail("invalid_limit");
 const due=(await (filteredDue?schedulerPool.query("SELECT * FROM dumich_connect.due_connections_v2($1,$2,$3)",[env.DUMICH_IIKO_ENABLED==="true",env.DUMICH_CONNECT_REMARKED_ENABLED==="true",limit]):schedulerPool.query("SELECT * FROM dumich_connect.due_connections()"))).rows.slice(0,limit);
 const counts={success:0,error:0,skipped:0};
 for(const item of due){
  try{const runtime=createConnectRuntime({pool,actor:{id:item.actor_id,tenantId:item.tenant_id,role:"admin"},env,adapters});const r=await runtime.runDue(item.connection_id);counts[r.status]++;}
  catch{counts.error++;}
 }
 return counts;
}
