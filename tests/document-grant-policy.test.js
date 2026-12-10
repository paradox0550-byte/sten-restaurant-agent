import test from "node:test";
import assert from "node:assert/strict";
import { permitsDocumentGrant } from "../src/core/security/document-grant-policy.js";
const actor={id:"u",tenantId:"t",role:"manager"};
const document={id:"d",objectId:"o",tenantId:"t",classification:"internal"};
const record={tenantId:"t",scope:"document",objectId:"o",documentId:"d",principalType:"user",principalId:"u",permission:"document.read",classificationMax:"internal",createdAt:1,expiresAt:100,revokedAt:null};
const check=(patch={},d=document,a=actor)=>permitsDocumentGrant({actor:a,document:d,permission:"document.read",record:{...record,...patch},now:50});
test("document grant exact scope and principal",()=>{assert.equal(check(),true);for(const patch of [{tenantId:"other"},{objectId:"other"},{documentId:"other"},{principalId:"other"},{permission:"document.list"},{classificationMax:"public"},{expiresAt:50},{revokedAt:40},{createdAt:51},{scope:"tenant"},{principalType:"service"},{classificationMax:"constructor"}])assert.equal(check(patch),false);assert.equal(check({}, {...document,tenantId:"other"}),false);});
test("bounded tenant and object grants",()=>{assert.equal(check({scope:"tenant",objectId:null,documentId:null}),true);assert.equal(check({scope:"object",documentId:null}),true);assert.equal(check({principalType:"role",principalId:"manager"}),true);assert.equal(check({principalType:"role",principalId:"manager"},document,{...actor,role:"viewer"}),false);});
