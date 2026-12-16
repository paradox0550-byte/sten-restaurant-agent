import {createHash,randomBytes,randomUUID} from "node:crypto";
import {parseSelectedDrive,selectedGmailText} from "./google-selected-content.js";
import {vaultFor,createConnectRepository,errorCode} from "./connect-runtime.js";
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const clean=(v,n=8192)=>typeof v==="string"&&v.length>0&&v.length<=n&&!/[\x00-\x20\x7f]/.test(v);
const digest=v=>createHash("sha256").update(v).digest("hex");
const challenge=v=>createHash("sha256").update(v).digest("base64url");
export const googleScopes=Object.freeze({
 gmail:Object.freeze(["openid","https://www.googleapis.com/auth/gmail.metadata"]),
 google_drive:Object.freeze(["openid","https://www.googleapis.com/auth/drive.metadata.readonly"]),
 google_calendar:Object.freeze(["openid","https://www.googleapis.com/auth/calendar.calendarlist.readonly","https://www.googleapis.com/auth/calendar.events.readonly"])
});
export const isGoogleProvider=p=>Object.hasOwn(googleScopes,p);
const contentScopes={gmail:["openid","https://www.googleapis.com/auth/gmail.readonly"],google_drive:["openid","https://www.googleapis.com/auth/drive.readonly"]};
export const googleContentModes=env=>Object.fromEntries(Object.keys(contentScopes).map(p=>[p,env.DUMICH_DEPLOYMENT_ENV==="dev"&&env.DUMICH_CONNECT_GOOGLE_ENABLED==="true"&&env["DUMICH_GOOGLE_"+(p==="gmail"?"GMAIL":"DRIVE")+"_CONTENT_ENABLED"]==="true"]));
const selectedScopes=(p,mode="metadata")=>mode==="content"?contentScopes[p]:googleScopes[p];
const scopeText=(p,mode="metadata")=>selectedScopes(p,mode)?.join(" ");
function contentAllowed(env,p,mode){if(mode==="metadata")return;if(mode!=="content"||!googleContentModes(env)[p])throw fail("feature_disabled",503);}
function credentialMode(env,p,value){
 const mode=value===scopeText(p)?"metadata":value===scopeText(p,"content")?"content":null;
 if(!mode)throw fail("PERMISSION_UNVERIFIED",403);contentAllowed(env,p,mode);return mode;
}
export function googleConfig(env,p){
 if(!isGoogleProvider(p))throw fail("invalid_provider");
 if(env.DUMICH_CONNECT_GOOGLE_ENABLED!=="true")throw fail("feature_disabled",503);
 const prefix="DUMICH_GOOGLE_"+({gmail:"GMAIL",google_drive:"DRIVE",google_calendar:"CALENDAR"}[p]);
 const clientId=env[prefix+"_CLIENT_ID"],clientSecret=env[prefix+"_CLIENT_SECRET"];
 let redirect;
 try{redirect=new URL(env.DUMICH_GOOGLE_REDIRECT_URI);}catch{throw fail("google_not_configured",503);}
 if(!clean(clientId,512)||!clientId.endsWith(".apps.googleusercontent.com")||!clean(clientSecret,512)||redirect.protocol!=="https:"||redirect.username||redirect.password||redirect.port||redirect.search||redirect.hash||!redirect.pathname.endsWith("/"))throw fail("google_not_configured",503);
 return {clientId,clientSecret,redirectUri:redirect.href};
}
function validateScopes(p,value,mode="metadata"){
 if(typeof value!=="string")throw fail("PERMISSION_UNVERIFIED",403);
 const actual=new Set(value.trim().split(/\s+/)),expected=selectedScopes(p,mode);
 if(actual.size!==expected.length||!expected.every(s=>actual.has(s)))throw fail("PERMISSION_UNVERIFIED",403);
}
// Server-only authorization. Workspace selections are never taken from an HTTP request.
function authorizedSelections(env,actor,row){
 let rules;
 try{rules=JSON.parse(env.DUMICH_GOOGLE_READ_SELECTIONS||"[]");}catch{throw fail("invalid_policy",503);}
 if(!Array.isArray(rules)||rules.length>200)throw fail("invalid_policy",503);
 return rules.filter(p=>p&&p.tenant===actor.tenantId&&p.actor===actor.id&&p.object===row.object_id&&
  p.connection===row.connection_id&&p.revision===Number(row.revision)&&p.subject===row.external_id&&
  p.provider===row.provider&&Number.isFinite(Date.parse(p.expires))&&Date.parse(p.expires)>Date.now()&&
  /^[a-z0-9_-]{1,36}$/.test(p.alias)&&typeof p.label==="string"&&p.label.length>0&&p.label.length<=80);
}
const dateOnly=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const supportedDrive=Object.freeze({
 "application/pdf":"PDF","application/vnd.openxmlformats-officedocument.wordprocessingml.document":"DOCX",
 "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"XLSX",
 "application/vnd.google-apps.document":"Документы Google","application/vnd.google-apps.spreadsheet":"Таблицы Google"
});
export async function readGoogleSelection({provider,rule,get,now=new Date(),state=null,content=false,download,parse}){
 const deny=()=>{throw fail("PERMISSION_UNVERIFIED",403);};
 const bad=()=>{throw fail("INVALID_RESPONSE",502);};
 if(!clean(rule?.id,256)||provider!==rule.provider||!Number.isFinite(Date.parse(rule.expires))||Date.parse(rule.expires)<=now.getTime())deny();
 const scope=digest(JSON.stringify([provider,rule.tenant,rule.object,rule.actor,rule.subject,rule.connection,rule.revision,rule.id,rule.senders,rule.subjects,content]));
 if(content&&rule.allowContent!==true)deny();
 const request=async(base,params)=>{
  const result=await get(base+"?"+new URLSearchParams(params));
  if(!result||typeof result!=="object"||Array.isArray(result))bad();
  return result;
 };
 if(provider==="google_drive"){
  if(!/^[a-zA-Z0-9_-]{8,180}$/.test(rule.id))deny();
  const file=await request("https://www.googleapis.com/drive/v3/files/"+rule.id,{fields:"id,name,mimeType,version,size,modifiedTime,trashed,driveId,shortcutDetails",supportsAllDrives:"false"});
  if(file.id!==rule.id||file.trashed!==false||file.driveId||file.shortcutDetails||!Object.hasOwn(supportedDrive,file.mimeType)||!/^\d+$/.test(file.version)||typeof file.name!=="string")deny();
  const bytes=file.size==null?null:Number(file.size);
  if(bytes!==null&&(!Number.isSafeInteger(bytes)||bytes<0||bytes>10000000))deny();
  const item={name:file.name.slice(0,180),type:supportedDrive[file.mimeType],version:file.version,bytes,modified:file.modifiedTime,fingerprint:digest(scope+":"+file.version),link:"https://drive.google.com/open?id="+rule.id};
  if(content){
   if(typeof download!=="function")deny();
   const selected=await parseSelectedDrive({fileId:rule.id,mimeType:file.mimeType,download,parse});
   const again=await request("https://www.googleapis.com/drive/v3/files/"+rule.id,{fields:"id,mimeType,version,trashed,driveId,shortcutDetails",supportsAllDrives:"false"});
   if(again.id!==file.id||again.version!==file.version||again.mimeType!==file.mimeType||again.trashed!==false||again.driveId||again.shortcutDetails)deny();
   Object.assign(item,selected);
  }
  return {source:provider,contentRead:content,items:[item]};
 }
 if(provider==="gmail"){
  // A dedicated label and exact sender/subject are all required. No q with gmail.metadata.
  if(!/^Label_\d{1,32}$/.test(rule.id)||!Array.isArray(rule.senders)||!rule.senders.length||!Array.isArray(rule.subjects)||!rule.subjects.length)deny();
  const base="https://gmail.googleapis.com/gmail/v1/users/me/messages";
  const seen=new Set(),items=[],matches=[];let contentReads=0;
  // History is a hint, never a permission grant. Intersect changed and previously
  // matched IDs with the current bounded label listing, then verify every match.
  let pageToken,historyId=null,changes=null;
  if(state?.scope===scope&&/^\d{1,24}$/.test(state.historyId)&&Array.isArray(state.matches)){
   try{
    const changed=new Set(state.matches);
    for(let page=0;page<3;page++){
     const delta=await request("https://gmail.googleapis.com/gmail/v1/users/me/history",{
      labelId:rule.id,startHistoryId:state.historyId,maxResults:50,fields:"history(messages(id)),historyId,nextPageToken",...(pageToken?{pageToken}:{})});
     if(!Array.isArray(delta.history??[])||!/^\d{1,24}$/.test(delta.historyId)||BigInt(delta.historyId)<BigInt(state.historyId))bad();
     for(const row of delta.history||[]){
      if(!Array.isArray(row.messages))bad();
      for(const m of row.messages){if(!/^[a-f0-9]{1,32}$/.test(m.id))bad();changed.add(m.id);}
     }
     pageToken=delta.nextPageToken;
     if(!pageToken){historyId=delta.historyId;changes=changed;break;}
     if(!clean(pageToken,2048))bad();
    }
   }catch(e){if(e?.upstreamStatus!==404)throw e;}
   pageToken=undefined;
  }
  for(let page=0;page<3;page++){
   const list=await request(base,{labelIds:rule.id,maxResults:10,fields:"messages(id),nextPageToken",...(pageToken?{pageToken}:{})});
   if(!Array.isArray(list.messages??[])||(list.messages?.length||0)>10)bad();
   for(const hit of list.messages||[]){
    if(!/^[0-9a-f]{1,32}$/.test(hit?.id))bad();
    if(seen.has(hit.id))continue;seen.add(hit.id);
    if(changes&&!changes.has(hit.id)&&state.seen?.includes(hit.id))continue;
    const m=await request(base+"/"+hit.id,[["format","metadata"],["metadataHeaders","From"],["metadataHeaders","Subject"],["fields","id,historyId,internalDate,labelIds,payload(headers)"]]);
    if(m.id!==hit.id||!Array.isArray(m.labelIds)||!m.labelIds.includes(rule.id)||m.labelIds.some(x=>["SPAM","TRASH","DRAFT","SENT","CATEGORY_PROMOTIONS","CATEGORY_SOCIAL"].includes(x)))continue;
    const time=Number(m.internalDate);
    if(!Number.isSafeInteger(time)||time>now.getTime()||time<now.getTime()-7*86400000)continue;
    const field=name=>{const h=(m.payload?.headers||[]).filter(x=>x.name?.toLowerCase()===name);return h.length===1?String(h[0].value).trim():"";};
    const sender=field("from").match(/^(?:[^<>,\r\n]+<([^<>\s,]+@[^<>\s,]+)>|([^<>\s,]+@[^<>\s,]+))$/);
    if(!sender||!rule.senders.includes((sender[1]||sender[2]).toLowerCase()))continue;
    const match=rule.subjects.find(x=>x.title===field("subject")&&["opening","closing","safety","service","equipment","staff","audit"].includes(x.category));
    if(!match)continue;
    if(!changes&&/^\d{1,24}$/.test(m.historyId)&&(!historyId||BigInt(m.historyId)<BigInt(historyId)))historyId=m.historyId;
    matches.push(m.id);
    const item={key:digest(scope+":"+m.id),category:match.category,received:new Date(time).toISOString(),status:"metadata_only"};
    if(content&&contentReads<5){
     contentReads++;
     const full=await request(base+"/"+hit.id,{format:"full",fields:"id,historyId,internalDate,labelIds,payload(mimeType,filename,headers,body,parts)"});
     // Fail closed on metadata changes between the two requests.
     const field2=name=>{const h=(full.payload?.headers||[]).filter(x=>x.name?.toLowerCase()===name);return h.length===1?String(h[0].value).trim():"";};
     if(full.id!==m.id||full.historyId!==m.historyId||String(full.internalDate)!==String(m.internalDate)||!Array.isArray(full.labelIds)||!full.labelIds.includes(rule.id)||full.labelIds.some(x=>["SPAM","TRASH","DRAFT","SENT","CATEGORY_PROMOTIONS","CATEGORY_SOCIAL"].includes(x))||field2("from")!==field("from")||field2("subject")!==field("subject"))continue;
     const text=selectedGmailText(full.payload);
     if(text!==null){item.text=text;item.status="selected_plain_text";}
     else item.status="unsupported_body";
    }
    items.push(item);
   }
   pageToken=list.nextPageToken;if(!pageToken)break;
   if(!clean(pageToken,2048))bad();
  }
  return {source:provider,contentRead:items.some(i=>i.status==="selected_plain_text"),items,truncated:!!pageToken||content&&items.length>5,checkpoint:content?null:{scope,historyId,matches,seen:[...seen]}};
 }
 if(provider!=="google_calendar"||!/^[-a-zA-Z0-9._+%]+@[-a-zA-Z0-9.]+$/.test(rule.id))deny();
 const base="https://www.googleapis.com/calendar/v3/calendars/"+encodeURIComponent(rule.id)+"/events";
 const start=rule.start,end=rule.end;
 if(!dateOnly(start)||!dateOnly(end)||start>=end||Date.parse(end)-Date.parse(start)>31*86400000)deny();
 const range=scope+":"+start+":"+end;
 const sync=async previous=>{
  const incremental=previous?.scope===range&&clean(previous.syncToken,4096);
  const items=new Map(incremental?previous.items.map(e=>[e.key,e]):[]);
  let pageToken;
  for(let page=0;page<10;page++){
   const data=await request(base,{singleEvents:true,showDeleted:true,maxResults:100,
    fields:"nextPageToken,nextSyncToken,items(id,status,summary,start,end,visibility,recurringEventId)",
    ...(incremental?{syncToken:previous.syncToken}:{timeMin:start+"T00:00:00Z",timeMax:end+"T00:00:00Z"}),...(pageToken?{pageToken}:{})});
   if(!Array.isArray(data.items??[])||(data.items?.length||0)>100)bad();
   for(const event of data.items||[]){
    if(!clean(event.id,1024))bad();
    const key=digest(scope+":"+event.id);items.delete(key);
    if(!["confirmed","tentative"].includes(event.status)||["private","confidential"].includes(event.visibility))continue;
    const allDay=!!event.start?.date,from=allDay?event.start.date:event.start?.dateTime,to=allDay?event.end?.date:event.end?.dateTime;
    if(!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to))||Date.parse(from)>=Date.parse(to))bad();
    if(Date.parse(to)<=Date.parse(start)||Date.parse(from)>=Date.parse(end))continue;
    const eventKey=digest(JSON.stringify(["google-calendar-occurrence-v1",rule.tenant,rule.id,event.id]));
    items.set(key,{key,eventKey,from,to,allDay,title:String(event.summary||"Событие").slice(0,140),recurring:!!event.recurringEventId});
   }
   if(!data.nextPageToken){
    if(!clean(data.nextSyncToken,4096))bad();
    return {source:provider,items:[...items.values()].sort((a,b)=>Date.parse(a.from)-Date.parse(b.from)),checkpoint:{scope:range,syncToken:data.nextSyncToken}};
   }
   if(!clean(data.nextPageToken,4096))bad();
   pageToken=data.nextPageToken;
  }
  throw fail("page_limit",503);
 };
 try{return await sync(state);}catch(e){if(e?.upstreamStatus!==410||state?.scope!==range)throw e;return sync(null);}
}

export function createGoogleAuthorization({provider,config,fetchImpl=globalThis.fetch,mode="metadata"}){
 if(!isGoogleProvider(provider)||!selectedScopes(provider,mode))throw fail("invalid_provider");
 async function call(url,options={}){
  // Every URL below is fixed by this adapter, never supplied by a caller.
  const r=await fetchImpl(url,{...options,redirect:"error",signal:AbortSignal.timeout(12000)});
  if(!r.ok){
   try{await r.body?.cancel();}catch{}
   throw Object.assign(Error("google_upstream"),{upstreamStatus:r.status});
  }
  const reader=r.body?.getReader();if(!reader)throw fail("INVALID_RESPONSE",502);
  const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>262144){await reader.cancel();throw fail("INVALID_RESPONSE",502);}chunks.push(value);}}finally{reader.releaseLock();}
  try{return JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw fail("INVALID_RESPONSE",502);}
 }
 async function token(params){
  const r=await call("https://oauth2.googleapis.com/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,...params}).toString()});
  if(!clean(r?.access_token)||String(r.token_type).toLowerCase()!=="bearer"||!Number.isFinite(r.expires_in)||r.expires_in<=0)throw fail("INVALID_RESPONSE",502);
  return r;
 }
 async function identity(accessToken,expectedSubject=null){
  const headers={Authorization:"Bearer "+accessToken,Accept:"application/json"};
  const who=await call("https://openidconnect.googleapis.com/v1/userinfo",{headers});
  if(!clean(who?.sub,200)||!/^[A-Za-z0-9_-]+$/.test(who.sub)||(expectedSubject!==null&&who.sub!==expectedSubject))throw fail("PERMISSION_UNVERIFIED",403);
  return {who,headers};
 }
 async function probe(accessToken,expectedSubject=null){
  const {who,headers}=await identity(accessToken,expectedSubject);
  let url,field,permission;
  if(provider==="gmail"){url="https://gmail.googleapis.com/gmail/v1/users/me/labels?fields=labels(id)";field="labels";permission="gmail_metadata_read";}
  else if(provider==="google_drive"){url="https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)&q=trashed%20%3D%20false";field="files";permission="drive_metadata_read";}
  else{url="https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1&fields=items(id)";field="items";permission="calendar_list_read";}
  const data=await call(url,{headers});
  if(!data||typeof data!=="object"||Array.isArray(data)||(data[field]!==undefined&&!Array.isArray(data[field])))throw fail("INVALID_RESPONSE",502);
  return {subject:who.sub,health:{authorization:"accepted",permission,mapping:"google_subject_verified",scopes:selectedScopes(provider,mode),contentAccess:"not_tested"}};
 }
 return Object.freeze({
 authorize(state,verifier){
  const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search=new URLSearchParams({client_id:config.clientId,redirect_uri:config.redirectUri,response_type:"code",scope:scopeText(provider,mode),state,code_challenge:challenge(verifier),code_challenge_method:"S256",access_type:"offline",prompt:"consent select_account",include_granted_scopes:"false"}).toString();
  return url.href;
 },
 async exchange(code,verifier){
  const r=await token({grant_type:"authorization_code",code,code_verifier:verifier,redirect_uri:config.redirectUri});
  validateScopes(provider,r.scope,mode);
  if(!clean(r.refresh_token))throw fail("PERMISSION_UNVERIFIED",403);
  const result=await probe(r.access_token);
  return {...result,refreshToken:r.refresh_token};
 },
 async refresh(refreshToken){
  const r=await token({grant_type:"refresh_token",refresh_token:refreshToken});
  if(r.scope!==undefined)validateScopes(provider,r.scope,mode);
  if(r.refresh_token!==undefined&&!clean(r.refresh_token))throw fail("INVALID_RESPONSE",502);
  return {accessToken:r.access_token,refreshToken:r.refresh_token??refreshToken};
 },
 async readSelection(accessToken,rule,assertCurrent,state,content=false){
  if(content&&(mode!=="content"||rule.allowContent!==true))throw fail("forbidden",403);
  const {headers}=await identity(accessToken,rule.subject);
  const get=async url=>{
   await assertCurrent();
   if(Date.parse(rule.expires)<=Date.now())throw fail("forbidden",403);
   return call(url,{headers});
  };
  const download=async(url,mime)=>{
   await assertCurrent();if(Date.parse(rule.expires)<=Date.now())throw fail("forbidden",403);
   const r=await fetchImpl(url,{headers,redirect:"error",signal:AbortSignal.timeout(15000)});
   if(!r.ok||r.headers.get("content-type")?.split(";")[0]!==mime||Number(r.headers.get("content-length"))>10000000){try{await r.body?.cancel();}catch{}throw fail("INVALID_RESPONSE",502);}
   const reader=r.body?.getReader();if(!reader)throw fail("INVALID_RESPONSE",502);
   const chunks=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>10000000){await reader.cancel();throw fail("INVALID_RESPONSE",502);}chunks.push(value);}}finally{reader.releaseLock();}
   return Buffer.concat(chunks);
  };
  return readGoogleSelection({provider,rule,get,state,content,download});
 },
 probe
 });
}
export function createGoogleRepository({pool,actor}){
 if(!actor?.id||!actor.tenantId||!["owner","admin"].includes(actor.role))throw fail("forbidden",403);
 async function tx(sql,params){
  const c=await pool.connect();let discard;
  try{await c.query("BEGIN");await c.query("SELECT set_config('app.tenant_id',$1,true),set_config('app.actor_id',$2,true)",[actor.tenantId,actor.id]);
   const result=await c.query(sql,params);await c.query("COMMIT");return result.rows[0]?.result;
  }catch(e){try{await c.query("ROLLBACK");}catch(r){discard=r;}throw e;}finally{c.release(discard);}
 }
 return Object.freeze({
 flow:(op,hash,body={})=>tx("SELECT dumich_connect.google_flow($1,$2,$3::jsonb) AS result",[op,hash,JSON.stringify(body)]),
 check:(id,body)=>tx("SELECT dumich_connect.google_check($1::uuid,$2::jsonb) AS result",[id,JSON.stringify(body)])
 });
}
const credentialScope=(tenantId,objectId,provider,connectionId)=>({tenantId,objectId,provider,connectionId});
export function createGoogleConnect({pool,actor,env,fetchImpl=globalThis.fetch,repository=createGoogleRepository({pool,actor}),connections=createConnectRepository({pool,actor})}){
 const adapter=(p,mode="metadata")=>{contentAllowed(env,p,mode);return createGoogleAuthorization({provider:p,config:googleConfig(env,p),fetchImpl,mode});};
 return Object.freeze({
 async workspace(runtime,id,{provider,revision,alias,confirm,cursor,content=false}){
  if(env.DUMICH_CONNECT_GOOGLE_ENABLED!=="true"||!isGoogleProvider(provider)||!uuid(id)||!Number.isSafeInteger(revision))throw fail("feature_disabled",503);
  return runtime.withActiveConnection(id,provider,async({row,credentials,assertCurrent})=>{
   if(String(revision)!==String(row.revision)||credentials.subject!==row.external_id||typeof content!=="boolean")throw fail("PERMISSION_UNVERIFIED",403);
   const mode=credentialMode(env,provider,credentials.scopes);
   const rules=authorizedSelections(env,actor,row);
   if(alias===undefined)return {options:rules.map(r=>({alias:r.alias,label:r.label,contentAvailable:mode==="content"&&r.allowContent===true}))};
   const matches=rules.filter(r=>r.alias===alias);
   if(confirm!==true||matches.length!==1)throw fail("forbidden",403);
   const rule=matches[0];
   if(content&&(mode!=="content"||rule.allowContent!==true||cursor))throw fail("forbidden",403);
   const scope=credentialScope(actor.tenantId,row.object_id,"workspace."+provider,digest(JSON.stringify(rule)));
   const vault=vaultFor(env);
   let state=null;
   if(cursor){
    // Session-local, authenticated and encrypted. Never treat a cursor as consent.
    try{
     const cached=vault.open(scope,cursor);
     if(Number(cached.until)>Date.now())state=JSON.parse(cached.data);
    }catch{throw fail("invalid_cursor",400);}
   }
   const google=adapter(provider,mode),fresh=await google.refresh(credentials.refreshToken);
   if(fresh.refreshToken!==credentials.refreshToken)throw fail("refresh_changed",409);
   const result=await google.readSelection(fresh.accessToken,rule,assertCurrent,state,content);
   await assertCurrent();
   let next=null;
   if(result.checkpoint&&!result.truncated){
    const data=JSON.stringify({...result.checkpoint,...(provider==="google_calendar"?{items:result.items}:{})});
    const cache={data,until:String(Math.min(Date.parse(rule.expires),Date.now()+300000))};
    if(Buffer.byteLength(JSON.stringify(cache))<=16384)next=vault.seal(scope,cache);
   }
   if(!authorizedSelections(env,actor,row).some(r=>r.alias===alias&&JSON.stringify(r)===JSON.stringify(rule)))throw fail("forbidden",403);
   return {provider,cursor:content?null:next,items:result.items,contentRead:result.contentRead===true,truncated:!!result.truncated,asOf:new Date().toISOString()};
  });
 },
 async begin({objectId,provider,confirm,mode="metadata"}={}){
  if(!uuid(objectId)||!isGoogleProvider(provider)||confirm!==true)throw fail("invalid_request");
  const google=adapter(provider,mode),vault=vaultFor(env),attemptId=randomUUID();
  const state=randomBytes(32).toString("base64url"),verifier=randomBytes(48).toString("base64url");
  const envelope=vault.seal(credentialScope(actor.tenantId,objectId,provider,attemptId),{verifier,...(mode==="content"?{mode}:{})});
  await repository.flow("begin",digest(state),{objectId,provider,attemptId,envelope});
  return {authorizationUrl:google.authorize(state,verifier),expiresIn:600};
 },
 async finish({state,code}={}){
  if(typeof state!=="string"||! /^[A-Za-z0-9_-]{43}$/.test(state)||!clean(code,4096))throw fail("invalid_request");
  const hash=digest(state),vault=vaultFor(env);
  const q=await repository.flow("consume",hash);
  if(!q||!uuid(q.attemptId)||!uuid(q.objectId)||!uuid(q.connectionId)||!isGoogleProvider(q.provider))throw fail("forbidden",403);
  const {verifier,mode="metadata"}=vault.open(credentialScope(actor.tenantId,q.objectId,q.provider,q.attemptId),q.envelope);
  if(!clean(verifier,128))throw fail("VAULT_UNAVAILABLE",503);
  const grant=await adapter(q.provider,mode).exchange(code,verifier);
  const envelope=vault.seal(credentialScope(actor.tenantId,q.objectId,q.provider,q.connectionId),{refreshToken:grant.refreshToken,subject:grant.subject,scopes:scopeText(q.provider,mode)});
  return repository.flow("complete",hash,{subject:grant.subject,health:grant.health,envelope});
 },
 async check(id,revision){
  if(!uuid(id)||!Number.isSafeInteger(revision)||revision<1)throw fail("invalid_request");
  const row=await connections.resolve(id,"check");
  if(!row||row.tenant_id!==actor.tenantId||row.connection_id!==id||!isGoogleProvider(row.provider))throw fail("forbidden",403);
  if(Number(row.revision)!==revision)throw fail("revision_changed",409);
  let envelope,result;
  try{
   const scope=credentialScope(actor.tenantId,row.object_id,row.provider,id),vault=vaultFor(env);
   const credentials=vault.open(scope,row.envelope);
   if(credentials.subject!==row.external_id||!clean(credentials.refreshToken))throw fail("PERMISSION_UNVERIFIED",403);
   const mode=credentialMode(env,row.provider,credentials.scopes);
   const google=adapter(row.provider,mode),fresh=await google.refresh(credentials.refreshToken);
   if(fresh.refreshToken!==credentials.refreshToken)envelope=vault.seal(scope,{...credentials,refreshToken:fresh.refreshToken});
   const current=await google.probe(fresh.accessToken,credentials.subject);
   result={verified:true,health:current.health};
  }catch(e){result={verified:false,errorCode:e?.upstreamStatus===400?"AUTH_DENIED":errorCode(e),health:{authorization:"not_confirmed",permission:"not_confirmed",mapping:"not_confirmed"}};}
  return repository.check(id,{revision,...result,...(envelope?{envelope}:{})});
 }
 });
}
