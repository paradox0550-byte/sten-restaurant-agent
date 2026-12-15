import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {createGoogleAuthorization,createGoogleConnect,googleConfig,googleScopes} from "../src/integrations/connect-google.js";
import {vaultFor} from "../src/integrations/connect-runtime.js";
const objectId=randomUUID(),connectionId=randomUUID(),actor={id:"alice",tenantId:"tenant-a",role:"owner"};
const provider="gmail";
const env={DUMICH_CONNECT_GOOGLE_ENABLED:"true",DUMICH_GOOGLE_GMAIL_CLIENT_ID:"fixture.apps.googleusercontent.com",DUMICH_GOOGLE_GMAIL_CLIENT_SECRET:"fixture-secret",DUMICH_GOOGLE_REDIRECT_URI:"https://fixture.example/",DUMICH_CONNECT_ACTIVE_VERSION:"v1",DUMICH_CONNECT_KEYS_JSON:JSON.stringify({v1:randomBytes(32).toString("hex")})};
const response=d=>new Response(JSON.stringify(d),{status:200});
const token=(p=provider)=>({access_token:"fixture-access",refresh_token:"fixture-refresh",scope:googleScopes[p].join(" "),token_type:"Bearer",expires_in:3600});
test("Google authorization uses PKCE S256 and exact least-privilege service scopes",()=>{
 const a=createGoogleAuthorization({provider,config:googleConfig(env,provider)});
 const verifier=randomBytes(48).toString("base64url"),state=randomBytes(32).toString("base64url");
 const u=new URL(a.authorize(state,verifier));
 assert.equal(u.origin,"https://accounts.google.com");
 assert.equal(u.searchParams.get("state"),state);
 assert.equal(u.searchParams.get("scope"),googleScopes.gmail.join(" "));
 assert.equal(u.searchParams.get("code_challenge_method"),"S256");
 assert.equal(u.searchParams.get("code_challenge"),createHash("sha256").update(verifier).digest("base64url"));
 assert.equal(u.searchParams.get("access_type"),"offline");
 assert.ok(!u.href.includes("fixture-secret"));assert.ok(!u.href.includes(verifier));
 assert.throws(()=>googleConfig({...env,DUMICH_GOOGLE_REDIRECT_URI:"http://fixture.example/"},provider),/google_not_configured/);
 assert.throws(()=>googleConfig(env,"google_drive"),/google_not_configured/);
});
test("exchange rejects incomplete or excessive grants, missing refresh token, and checks exact account",async()=>{
 const a=createGoogleAuthorization({provider,config:googleConfig(env,provider),fetchImpl:async(url,options)=>{
  if(url.endsWith("/token"))return response(token());
  if(url.endsWith("/userinfo"))return response({sub:"account1",email:"never-saved@example.test"});
  assert.match(url,/gmail\/v1\/users\/me\/labels/);assert.equal(options.headers.Authorization,"Bearer fixture-access");return response({labels:[{id:"INBOX"}]});
 }});
 const r=await a.exchange("code","verifier");assert.equal(r.subject,"account1");assert.equal(r.refreshToken,"fixture-refresh");
 assert.ok(!JSON.stringify(r).includes("never-saved"));
 await assert.rejects(a.probe("fixture-access","other"),/PERMISSION_UNVERIFIED/);
 for(const bad of [{...token(),scope:"openid"},{...token(),scope:token().scope+" https://www.googleapis.com/auth/gmail.modify"},{...token(),refresh_token:undefined}]){
 const b=createGoogleAuthorization({provider,config:googleConfig(env,provider),fetchImpl:async()=>response(bad)});
 await assert.rejects(b.exchange("code","verifier"),/PERMISSION_UNVERIFIED/);
 }
});
test("Drive and Calendar health request only fixed read endpoints and never return resource contents",async()=>{
 for(const p of ["google_drive","google_calendar"]){
 const calls=[];const a=createGoogleAuthorization({provider:p,config:{clientId:"fixture",clientSecret:"fixture",redirectUri:"https://fixture.example/"},fetchImpl:async(url,options)=>{
 calls.push(url);return response(url.endsWith("/token")?token(p):url.endsWith("/userinfo")?{sub:"account"}:p==="google_drive"?{files:[{id:"secret-file"}]}:{items:[{id:"secret-calendar"}]});
 }});
 const r=await a.exchange("code","verifier");assert.equal(r.subject,"account");assert.equal(calls.length,3);
 assert.match(calls[2],p==="google_drive"?/drive\/v3\/files/:/calendar\/v3\/users\/me\/calendarList/);
 assert.ok(!JSON.stringify(r).includes("secret-file"));assert.ok(!JSON.stringify(r).includes("secret-calendar"));
 }
});
test("flow stores encrypted verifier, consumes state once, stores only encrypted refresh grant",async()=>{
 let pending,complete,consumed=false;const hashes=[];
 const repository={flow:async(op,h,b)=>{hashes.push(h);if(op==="begin"){pending=b;return {ok:true};}if(op==="consume"){if(consumed)throw Error("used");consumed=true;return {...pending,connectionId};}complete=b;return {ok:true,connectionId};}};
 const google=createGoogleConnect({actor,env,repository,connections:{},fetchImpl:async(url)=>response(url.endsWith("/token")?token():url.endsWith("/userinfo")?{sub:"account"}:{labels:[]})});
 const start=await google.begin({objectId,provider,confirm:true});
 const url=new URL(start.authorizationUrl),state=url.searchParams.get("state");
 assert.equal(hashes[0],createHash("sha256").update(state).digest("hex"));
 assert.equal(pending.envelope.keyVersion,"v1");assert.equal(pending.verifier,undefined);
 const done=await google.finish({state,code:"fixture-code"});assert.equal(done.connectionId,connectionId);
 assert.ok(!JSON.stringify(complete).includes("fixture-refresh"));assert.ok(!JSON.stringify(complete).includes("fixture-access"));
 assert.deepEqual(vaultFor(env).open({tenantId:actor.tenantId,objectId,provider,connectionId},complete.envelope),{refreshToken:"fixture-refresh",subject:"account",scopes:googleScopes.gmail.join(" ")});
 await assert.rejects(google.finish({state,code:"fixture-code"}),/used/);
 await assert.rejects(google.begin({objectId,provider,confirm:false}),/invalid_request/);
});
test("refresh checks subject, rotates encrypted refresh token without persisting access token",async()=>{
 const scope={tenantId:actor.tenantId,objectId,provider,connectionId};
 const envelope=vaultFor(env).seal(scope,{refreshToken:"fixture-old",subject:"account",scopes:googleScopes.gmail.join(" ")});
 let check;
 const google=createGoogleConnect({actor,env,repository:{check:async(id,b)=>{check=b;return {ok:true};}},connections:{resolve:async()=>({tenant_id:actor.tenantId,object_id:objectId,provider,connection_id:connectionId,revision:4,external_id:"account",envelope})},fetchImpl:async(url)=>response(url.endsWith("/token")?{...token(),refresh_token:"fixture-rotated"}:url.endsWith("/userinfo")?{sub:"account"}:{labels:[]})});
 await google.check(connectionId,4);
 assert.equal(check.verified,true);assert.equal(check.revision,4);assert.ok(!JSON.stringify(check).includes("fixture-access"));
 assert.equal(vaultFor(env).open(scope,check.envelope).refreshToken,"fixture-rotated");
 await assert.rejects(google.check(connectionId,3),/revision_changed/);
});

import {readGoogleSelection} from "../src/integrations/connect-google.js";
const now=new Date("2026-03-30T10:00:00Z");
const selected=(provider,rule,get,state)=>readGoogleSelection({provider,rule:{provider,expires:"2026-05-01T10:00:00Z",...rule},get,state,now});
test("Drive reads selected metadata only, stable fingerprint, rejects foreign files, shortcuts and oversized documents",async()=>{
 const rule={id:"work_file_A"},file={id:rule.id,trashed:false,version:"2",name:"Inspection",mimeType:"application/pdf",size:"10584"};
 const read=async f=>selected("google_drive",rule,async url=>{
  assert.match(url,/drive\/v3\/files\/work_file_A\?/);assert.doesNotMatch(url,/alt=media|export/);return f;
 });
 const res=await read(file);assert.equal(res.contentRead,false);
 assert.equal(res.items[0].fingerprint,(await read({...file})).items[0].fingerprint);
 assert.notEqual(res.items[0].fingerprint,(await read({...file,version:"3"})).items[0].fingerprint);
 for(const variation of [{id:"foreign_file"},{shortcutDetails:{}},{trashed:true},{size:"10000001"},{driveId:"other"}])await assert.rejects(read({...file,...variation}));
});
test("Gmail metadata checks exact subject, sender, age and label, drops promotions and duplicates without q or message body",async()=>{
 const rule={id:"Label_3",senders:["form@example.test"],subjects:[{title:"Shift",category:"opening"}]};
 const r=await selected("gmail",rule,async url=>{
  const u=new URL(url);assert.equal(u.searchParams.has("q"),false);
  if(u.pathname.endsWith("/messages")){
   assert.equal(u.searchParams.get("labelIds"),rule.id);
   return u.searchParams.has("pageToken")?{messages:[{id:"a"}]}:{messages:["a","b","c","d","e","f"].map(id=>({id})),nextPageToken:"continue"};
  }
  assert.equal(u.searchParams.get("format"),"metadata");
  const id=u.pathname.split("/").at(-1);
  return {id,internalDate:id==="e"?"1000":String(+now),historyId:"12",labelIds:id==="c"?[rule.id,"CATEGORY_PROMOTIONS"]:id==="d"?[]:[rule.id],
   payload:{headers:[{name:"From",value:id==="b"?"form@example.test.bad":"form@example.test"},{name:"Subject",value:id==="f"?"private":"Shift"}]}};
 });
 assert.equal(r.items.length,1);assert.equal(r.items[0].category,"opening");
 assert.doesNotMatch(JSON.stringify(r),/example\.test|Shift|private/);
 await assert.rejects(selected("gmail",{...rule,id:"INBOX"},async()=>assert.fail()));
});
test("Calendar handles DST, all-day series, pagination, cancellation and scoped 410 recovery",async()=>{
 const rule={id:"work@example.test",start:"2026-03-01",end:"2026-04-01"};
 const event={id:"first",status:"confirmed",summary:"Check",start:{dateTime:"2026-03-29T01:30:00+01:00"},end:{dateTime:"2026-03-29T03:30:00+02:00"}};
 const r=await selected("google_calendar",rule,async url=>url.includes("pageToken")?{items:[{...event,id:"all",recurringEventId:"series",start:{date:rule.start},end:{date:"2026-03-02"}}],nextSyncToken:"abc"}:{items:[event,{...event,id:"secret",visibility:"private"}],nextPageToken:"two"});
 assert.equal(r.items.length,2);assert.equal(r.items[0].allDay,true);assert.equal(r.items[0].recurring,true);
 const state={...r.checkpoint,items:r.items};
 const next=await selected("google_calendar",rule,async url=>{assert.match(url,/syncToken=abc/);assert.doesNotMatch(url,/timeMin|timeMax/);return {items:[{id:"first",status:"cancelled"}],nextSyncToken:"def"};},state);
 assert.equal(next.items.length,1);
 let requests=0;
 const restored=await selected("google_calendar",rule,async url=>{requests++;if(url.includes("syncToken"))throw Object.assign(Error(),{upstreamStatus:410});return {items:[event],nextSyncToken:"new"};},state);
 assert.equal(requests,2);assert.equal(restored.items.length,1);
 await selected("google_calendar",{...rule,id:"other@example.test"},async url=>{assert.doesNotMatch(url,/syncToken/);return {items:[],nextSyncToken:"other"};},state);
 await assert.rejects(selected("google_calendar",{...rule,expires:"2026-01-01"},async()=>assert.fail()));
});
test("Gmail cursor revalidates the label, handles incremental changes and falls back on 404 within the same scope",async()=>{
 const rule={id:"Label_3",senders:["form@example.test"],subjects:[{title:"Shift",category:"opening"}]};
 let gone=false,phase=0,history=0;
 const get=async url=>{
  const u=new URL(url);
  if(u.pathname.endsWith("/history")){
   history++;assert.equal(u.searchParams.get("labelId"),rule.id);
   if(gone)throw Object.assign(Error(),{upstreamStatus:404});
   assert.equal(u.searchParams.get("startHistoryId"),"12");
   return {history:[{messages:[{id:"b"}]}],historyId:"23"};
  }
  if(u.pathname.endsWith("/messages"))return {messages:[{id:"a"},{id:"b"}]};
  const id=u.pathname.split("/").at(-1);
  return {id,internalDate:String(+now),historyId:"12",labelIds:phase===1&&id==="a"?[]:[rule.id],
   payload:{headers:[{name:"From",value:"form@example.test"},{name:"Subject",value:id==="b"&&!phase?"Other":"Shift"}]}};
 };
 const a=await selected("gmail",rule,get);assert.equal(a.items.length,1);
 phase=1;const b=await selected("gmail",rule,get,a.checkpoint);assert.equal(b.items.length,1);assert.notEqual(b.items[0].key,a.items[0].key);
 gone=true;const c=await selected("gmail",rule,get,b.checkpoint);assert.deepEqual(c.items,b.items);
 await selected("gmail",{...rule,object:"different"},get,a.checkpoint);
 assert.equal(history,2);
});
test("Workspace cursors expire, are sealed to the actor and rule, and require fresh consent",async()=>{
 const rule={id:"team@example.test",provider:"google_calendar",alias:"work",label:"Work",subject:"account",revision:4,actor:actor.id,tenant:actor.tenantId,object:objectId,connection:connectionId,expires:"2099-01-01",start:"2026-03-01",end:"2026-03-31"};
 const flags={...env,DUMICH_GOOGLE_READ_SELECTIONS:JSON.stringify([rule]),DUMICH_GOOGLE_CALENDAR_CLIENT_ID:env.DUMICH_GOOGLE_GMAIL_CLIENT_ID,DUMICH_GOOGLE_CALENDAR_CLIENT_SECRET:"fixture"};
 const sent=[];
 const google=createGoogleConnect({actor,env:flags,repository:{},connections:{},fetchImpl:async url=>{
  if(url.endsWith("/token"))return response(token(rule.provider));
  if(url.endsWith("/userinfo"))return response({sub:rule.subject});
  sent.push(url);return response({items:[],nextSyncToken:"hidden-test-cursor"});
 }});
 const runtime={withActiveConnection:async(id,p,work)=>work({row:{connection_id:id,external_id:"account",revision:4,provider:p,object_id:objectId},
 credentials:{subject:"account",scopes:googleScopes[p].join(" "),refreshToken:"fixture-refresh"},assertCurrent:async()=>{}})};
 const read=changes=>google.workspace(runtime,connectionId,{provider:rule.provider,revision:4,alias:"work",confirm:true,...changes});
 const {cursor}=await read();assert.ok(cursor);assert.doesNotMatch(JSON.stringify(cursor),/hidden-test-cursor/);
 await read({cursor});assert.match(sent[1],/syncToken=hidden-test-cursor/);
 await assert.rejects(read({cursor,confirm:false}),/forbidden/);
 const expired=vaultFor(flags).seal({tenantId:actor.tenantId,objectId,provider:"workspace."+rule.provider,connectionId:createHash("sha256").update(JSON.stringify(rule)).digest("hex")},{until:"1",data:"invalid"});
 await read({cursor:expired});assert.doesNotMatch(sent.at(-1),/syncToken/);
 flags.DUMICH_GOOGLE_READ_SELECTIONS=JSON.stringify([{...rule,id:"different@example.test"}]);
 await assert.rejects(read({cursor}),/invalid_cursor/);
 flags.DUMICH_GOOGLE_READ_SELECTIONS=JSON.stringify([{...rule,actor:"foreign"}]);
 await assert.rejects(read({cursor}),/forbidden/);
});

import {parseSelectedDrive,selectedGmailText} from "../src/integrations/google-selected-content.js";
test("content grants are separate and disabled by default; exact scopes remain mandatory",async()=>{
 const p="gmail",calls=[];
 const a=createGoogleAuthorization({provider:p,config:{clientId:"fixture",clientSecret:"fixture",redirectUri:"https://fixture.example/"},mode:"content",fetchImpl:async url=>{
 calls.push(url);return response(url.endsWith("/token")?{...token(),scope:"openid https://www.googleapis.com/auth/gmail.readonly"}:url.endsWith("/userinfo")?{sub:"account"}:{labels:[]});
 }});
 assert.match(new URL(a.authorize("s","v")).searchParams.get("scope"),/gmail\.readonly/);
 assert.equal((await a.exchange("code","verifier")).subject,"account");
 const google=createGoogleConnect({actor,env,repository:{},connections:{}});
 await assert.rejects(google.begin({objectId,provider:p,confirm:true,mode:"content"}),/feature_disabled/);
});
test("Drive selected content uses official export, validates version after read and denies missing approval",async()=>{
 const file={id:"work_file_A",trashed:false,version:"2",name:"Inspection",mimeType:"application/vnd.google-apps.document"};
 const rule={id:file.id,provider:"google_drive",expires:"2026-05-01",allowContent:true};
 let metadata=0,downloads=0;
 const read=(r=rule,changed=false)=>readGoogleSelection({provider:"google_drive",rule:r,content:true,now,get:async()=>({...file,version:changed&&++metadata>1?"3":"2"}),download:async(url,mime)=>{downloads++;assert.match(url,/work_file_A\/export\?/);assert.equal(mime,"application/pdf");return Buffer.from("fixture");},parse:async()=>({blocks:[{source:"page:1",text:"Sample"}]})});
 assert.equal((await read()).items[0].preview.blocks[0].text,"Sample");
 await assert.rejects(read({...rule,allowContent:false}));assert.equal(downloads,1);
 await assert.rejects(read(rule,true));
 await assert.rejects(parseSelectedDrive({fileId:"../secret",mimeType:"application/pdf",download:async()=>assert.fail()}));
});
test("Gmail content fetched only after metadata match, rechecked before release; no HTML/attachments",async()=>{
 const rule={id:"Label_3",provider:"gmail",expires:"2026-05-01",allowContent:true,senders:["form@example.test"],subjects:[{title:"Shift",category:"opening"}]};
 const calls=[];
 const res=await readGoogleSelection({provider:"gmail",rule,content:true,now,get:async url=>{
  const u=new URL(url);if(u.pathname.endsWith("/messages"))return {messages:[{id:"a"},{id:"b"}]};
  const id=u.pathname.split("/").at(-1),format=u.searchParams.get("format");calls.push([id,format]);
  return {id,internalDate:String(+now),historyId:"12",labelIds:[rule.id],payload:{headers:[{name:"From",value:"form@example.test"},{name:"Subject",value:id==="a"?"Shift":"Personal"}],...(format==="full"?{mimeType:"text/plain",body:{data:Buffer.from("Opening checked").toString("base64url")}}:{})}};
 }});
 assert.deepEqual(calls,[["a","metadata"],["a","full"],["b","metadata"]]);assert.equal(res.items[0].text,"Opening checked");assert.equal(res.checkpoint,null);
 assert.equal(selectedGmailText({mimeType:"text/html",body:{data:"aA"}}),null);
 assert.equal(selectedGmailText({mimeType:"text/plain",filename:"x",body:{data:"aA"}}),null);
});

test("Drive Google Sheets exports bounded PDF; native XLSX remains unavailable to server preview",async()=>{
 const result=await parseSelectedDrive({fileId:"work_sheet_A",mimeType:"application/vnd.google-apps.spreadsheet",download:async(url,mime)=>{assert.match(url,/\/export\?/);assert.equal(mime,"application/pdf");return Buffer.from("fixture");},parse:async(b,format)=>({format})});
 assert.equal(result.preview.format,"pdf");
 await assert.rejects(parseSelectedDrive({fileId:"work_sheet_A",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",download:async()=>assert.fail("XLSX must not download")}));
});
