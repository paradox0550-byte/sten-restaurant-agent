import test from "node:test";
import assert from "node:assert/strict";
import {createDocumentContextGateway} from "../src/core/security/document-context-gateway.js";
import {handleYouGileRequest} from "../src/api/yougile-handler.js";
const actor={id:"user-a",tenantId:"tenant-a",aud:"dumich-core"};
const membership={tenantId:"tenant-a",status:"active",permissions:["document.read"],clearance:"internal"};
const doc={id:"doc-a",tenantId:"tenant-a",objectId:"restaurant-a",classification:"internal",personalData:false,blocks:[{source:"page:1",text:"fixture"}]};
test("document ACL rejects malformed permissions, missing object and malformed blocks",async()=>{
 for(const [m,d] of [[{...membership,permissions:"document.read"},doc],[membership,{...doc,objectId:null}],[membership,{...doc,blocks:[null]}],[membership,{...doc,tenantId:"tenant-b"}],[membership,doc]]){
 const events=[];
 const gateway=createDocumentContextGateway({verifyJwt:async()=>actor,membership:async()=>m,document:async()=>d,objectMember:async()=>true,grant:async()=>[{tenantId:"tenant-a",scope:"document",objectId:"restaurant-a",documentId:"doc-a",principalType:"user",principalId:"user-a",permission:"document.read",classificationMax:"internal",createdAt:0,expiresAt:null,revokedAt:null}],audit:async e=>events.push(e)});
 const r=await gateway({token:"fixture",documentId:"doc-a",confirmed:true,traceId:"trace-a"});
 assert.equal(r.status,d===doc&&m===membership?200:d.tenantId!=="tenant-a"?404:403);
 assert.equal(events.length,1);
 assert.equal(events[0].event,r.status===200?"document.read":"document.access_denied");
 if(r.status!==200)assert.equal(r.context,undefined);
 }
});
test("YouGile REST refuses absent trusted actor before accessing configuration",async()=>{
 const response=await handleYouGileRequest({tenantId:"tenant-a",env:new Proxy({}, {get(){throw Error("configuration must not be read")}})});
 assert.equal(response.status,403);
 assert.equal((await response.json()).error,"actor_required");
});

test("document context requires explicit grant, confirmation and clearance",async()=>{
 for(const opts of [{grant:false},{confirmed:false},{clearance:"public"},{personalData:true},{classification:"confidential"},{objectMember:false}]){
 const events=[];
 const gateway=createDocumentContextGateway({verifyJwt:async()=>actor,membership:async()=>({...membership,clearance:opts.clearance??"internal"}),document:async()=>({...doc,personalData:opts.personalData??false,classification:opts.classification??"internal"}),objectMember:async()=>opts.objectMember??true,grant:async()=>opts.grant===false?[]:[{tenantId:"tenant-a",scope:"document",objectId:"restaurant-a",documentId:"doc-a",principalType:"user",principalId:"user-a",permission:"document.read",classificationMax:"internal",createdAt:0,expiresAt:null,revokedAt:null}],audit:async e=>events.push(e)});
 const r=await gateway({token:"fixture",documentId:"doc-a",confirmed:opts.confirmed??true,traceId:"trace-a"});
 assert.equal(r.status,403);assert.equal(r.context,undefined);assert.equal(events[0].event,"document.access_denied");
 }
});
