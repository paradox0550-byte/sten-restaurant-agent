import test from "node:test";
import assert from "node:assert/strict";
import {createProviderRegistry} from "../src/integrations/provider-registry.js";
test("catalog does not claim connectivity or implementation",()=>{
 const registry=createProviderRegistry();
 for(const id of ["iiko","premium_bonus","remarked","telegram","yougile"]) assert.equal(registry.catalog().find(p=>p.id===id).implemented,false);
 assert.ok(registry.catalog().every(p=>p.connectivity==="not_checked"));
});
test("registry rejects missing identity and unimplemented providers",async()=>{
 const registry=createProviderRegistry();
 await assert.rejects(registry.read({provider:"iiko"}),/Authenticated/);
 await assert.rejects(registry.read({context:{tenantId:"t",actorId:"a"},provider:"iiko"}),/not implemented/);
});
test("duplicate adapters rejected",()=>{
 const a={id:"iiko",read:async()=>{}};
 assert.throws(()=>createProviderRegistry([a,a]),/Invalid/);
});
