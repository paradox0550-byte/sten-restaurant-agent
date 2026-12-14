import test from "node:test";
import assert from "node:assert/strict";
import {handleDumichMcp} from "../src/api/dumich-mcp-handler.js";
import {createDumraufApiHandler} from "../src/api/handler.js";
import {BUSINESS_READ_SCOPE,hasBusinessReadScope,businessSpecs} from "../src/api/dumich-mcp-business.js";
const a="10000000-0000-4000-8000-000000000001",b="20000000-0000-4000-8000-000000000001";
const env={DUMICH_DEPLOYMENT_ENV:"dev",DUMICH_MCP_BUSINESS_READ_ENABLED:"true",DUMICH_MCP_ACCESS_ENABLED:"true",DUMICH_ORGANIZATION_ENABLED:"true",DUMICH_BUSINESS_ENABLED:"true"};
const actor={tenantId:"tenant-a",actorId:"alice",role:"owner",businessAuthorized:true};
const args={objectId:a,start:"2026-12-01",end:"2026-12-14"};
const fixture=({foreign=false,auditFail=false,sections=["finance","operations"],revoked=false}={})=>{
 const calls=[],events=[];let reads=0;
 const pool={query:async()=>({rows:[{connectivity_check:1}]}),connect:async()=>({release(){},async query(sql,values=[]){
 calls.push({sql,values});
 if(/^(BEGIN|COMMIT|ROLLBACK|SELECT set_config)/.test(sql))return {rows:[]};
 if(sql.includes("chatgpt_permissions"))return {rows:[{result:revoked&&++reads>1?[]:[{objectId:a,sections,expiresAt:"2099-01-01"}]}]};
 if(sql.includes("FROM dumich_org.organizations"))return {rows:[{id:"tenant-a",name:"Fixture organization"}]};
 if(sql.includes("FROM dumich_org.companies"))return {rows:[{id:"company-a",name:"Fixture company"}]};
 if(sql.includes("FROM dumich_org.objects"))return {rows:[{id:a,name:"Fixture restaurant",kind:"restaurant",active:true,companyId:"company-a",timezone:"Europe/Moscow"}]};
 if(sql.includes("dumich_business.list_records"))return {rows:[{result:{total:1,records:[{id:"record-1",objectId:foreign?b:a,workDate:"2026-12-14",status:"done",title:"PRIVATE_TITLE",payload:{revenue:6500000,cost:2100000,labor:2000000,rent:650000,other:850000,currency:"RUB",taxBasis:"Без НДС",source:"PRIVATE_NOTE",password:"PRIVATE_SECRET"}}]}}]};
 throw Error("Unexpected SQL");
 }})};
 return {pool,calls,events,audit:{async write(event){if(auditFail)throw Error("audit unavailable");events.push(event);}}};
};
const rpc=(method,params={})=>new Request("https://api.example/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
const invoke=async(f,method,params={},over={})=>(await (await handleDumichMcp({request:rpc(method,params),...actor,env,pool:f.pool,rawPool:f.pool,audit:f.audit,...over})).json());
const call=(f,name,arguments_,over)=>invoke(f,"tools/call",{name,arguments:arguments_},over);
const unwrap=r=>JSON.parse(r.result.content[0].text);
test("explicit scoped OAuth required; no additional tools for legacy service, manager, production or disabled feature",async()=>{
 assert.equal(hasBusinessReadScope({scope:"openid"}),false);
 assert.equal(hasBusinessReadScope({scope:"openid "+BUSINESS_READ_SCOPE}),true);
 assert.equal(hasBusinessReadScope({scope:BUSINESS_READ_SCOPE+".extra"}),false);
 for(const over of [{businessAuthorized:false},{role:"manager"},{role:"service"},{env:{...env,DUMICH_DEPLOYMENT_ENV:"production"}},{env:{...env,DUMICH_MCP_BUSINESS_READ_ENABLED:"false"}}]){
  const f=fixture(),list=await invoke(f,"tools/list",{},over);
  assert.equal(list.result.tools.some(x=>x.name==="dumich_business_list"),false);
  assert.equal((await call(f,"dumich_finance",args,over)).error.code,-32602);
  assert.equal(f.calls.length,0);
 }
 const f=fixture(),list=await invoke(f,"tools/list");
 assert.equal(list.result.tools.length,6+businessSpecs.length);
 assert.ok(list.result.tools.every(t=>t.annotations.readOnlyHint));
 assert.ok(list.result.tools.find(t=>t.name==="dumich_finance").securitySchemes[0].scopes.includes(BUSINESS_READ_SCOPE));
});
test("list, finance and journal access use authenticated organization and omit free text and secrets",async()=>{
 const f=fixture(),list=unwrap(await call(f,"dumich_business_list",{}));
 assert.equal(list.objects[0].id,a);
 const response=await call(f,"dumich_finance",args),r=unwrap(response);
 assert.equal(response.result.isError,false);
 assert.equal(r.object.id,a);
 assert.equal(r.total,1);
 assert.equal(r.records[0].metrics[3].value,900000);
 assert.equal(JSON.stringify(r).includes("PRIVATE_"),false);
 assert.ok(f.calls.some(c=>c.sql==="BEGIN READ ONLY"));
 assert.ok(f.calls.some(c=>c.values.includes("tenant-a")&&c.values.includes("alice")));
 assert.ok(f.calls.some(c=>c.sql.includes("list_records")&&c.values[1]===a));
 assert.equal(f.events.length,2);
 assert.equal(f.events[1].metadata.objectId,a);
 assert.ok(!JSON.stringify(f.events).includes("PRIVATE_"));
});
test("cross-tenant arguments, unknown fields, invalid periods and scope mismatch fail closed",async()=>{
 for(const bad of [{...args,tenantId:"tenant-b"},{...args,objectId:b},{...args,end:"2027-12-31"},{...args,start:"2026-02-30"}]){
  const f=fixture(),r=await call(f,"dumich_finance",bad);
  assert.equal(r.result.isError,true);
  assert.ok(!f.calls.some(c=>c.sql.includes("list_records")));
 }
 const foreign=fixture({foreign:true});
 assert.equal((await call(foreign,"dumich_finance",args)).result.isError,true);
 const failed=fixture({auditFail:true});
 assert.equal((await call(failed,"dumich_finance",args)).result.isError,true);
});
test("actual HTTP handler accepts only a correctly signed resource token carrying the read scope",async()=>{
 const issuer="https://mcp-business-auth.example/neondb/auth",audience="https://api.example/mcp";
 const pair=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
 const jwk={...await crypto.subtle.exportKey("jwk",pair.publicKey),kid:"mcp-business-fixture"};
 const encode=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const token=async(over={})=>{
  const head=encode({alg:"EdDSA",kid:jwk.kid});
  const body=encode({iss:issuer,sub:"alice",aud:audience,exp:Math.floor(Date.now()/1000)+300,scope:"openid",...over});
  const data=head+"."+body;
  return data+"."+Buffer.from(await crypto.subtle.sign("Ed25519",pair.privateKey,new TextEncoder().encode(data))).toString("base64url");
 };
 const old=globalThis.fetch;globalThis.fetch=async()=>new Response(JSON.stringify({keys:[jwk]}));
 try{
  const pool={query:async()=>({rows:[]}),connect:async()=>({release(){},async query(sql){
   if(sql.includes("FROM public.dumrauf_auth_memberships"))return {rows:[{tenant_id:"tenant-a",role:"owner"}]};
   return {rows:[]};
  }})};
  const handler=createDumraufApiHandler({pool,env:{...env,DUMRAUF_API_TOKEN:"fixture-service",DUMRAUF_TENANT_ID:"tenant-a",DUMICH_MCP_RESOURCE_URL:audience,DUMICH_MCP_AUTHORIZATION_SERVER:issuer}});
  const req=t=>new Request(audience,{method:"POST",headers:{authorization:"Bearer "+t},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})});
  for(const t of ["fixture-service",await token()]){
   const r=await handler(req(t));assert.equal(r.status,200);
   assert.equal((await r.json()).result.tools.some(x=>x.name==="dumich_business_list"),false);
  }
  const allowed=await handler(req(await token({scope:"openid "+BUSINESS_READ_SCOPE})));
  assert.equal(allowed.status,200);
  assert.ok((await allowed.json()).result.tools.some(x=>x.name==="dumich_business_list"));
  assert.equal((await handler(req(await token({aud:"dumich-core",scope:BUSINESS_READ_SCOPE})))).status,401);
 }finally{globalThis.fetch=old;}
});

test("application consent restricts sections, object lists and audit; revocation during read blocks response",async()=>{
 const f=fixture({sections:["operations"]});
 assert.equal((await call(f,"dumich_finance",args)).result.isError,true);
 assert.ok(!f.calls.some(c=>c.sql.includes("list_records")));
 const audit=unwrap(await call(f,"dumich_business_audit",args));
 assert.deepEqual(Object.keys(audit.sections),["operations"]);
 const rev=fixture({revoked:true});
 assert.equal((await call(rev,"dumich_finance",args)).result.isError,true);
 assert.equal(rev.events.length,0);
 const off=fixture();
 assert.equal((await call(off,"dumich_finance",args,{env:{...env,DUMICH_MCP_ACCESS_ENABLED:"false"}})).error.code,-32602);
});
