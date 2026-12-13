import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {secureDevHealth} from "../src/integrations/secure-dev-health.js";
test("secure dev runtime uses configured vault and restricted role, never returns test value or key",async()=>{
 const key=randomBytes(32).toString("hex"),env={DUMICH_CONNECT_KEYS_JSON:JSON.stringify({v1:key}),DUMICH_CONNECT_ACTIVE_VERSION:"v1"};
 const pool={query:async()=>({rows:[{restricted:true,acl:true}]})};
 const r=await secureDevHealth({pool,env});
 assert.equal(r.ready,true);assert.equal(r.scopeIsolation,true);assert.ok(!JSON.stringify(r).includes(key));
 assert.equal((await secureDevHealth({pool,env:{}})).ready,false);
 assert.equal((await secureDevHealth({pool:{query:async()=>({rows:[{restricted:false,acl:true}]})},env})).ready,false);
});
