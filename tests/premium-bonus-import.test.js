import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {analyzePremiumBonusImport} from "../frontend/premium-bonus-import.js";
import {settingsOf,createConnectedAdapters} from "../src/integrations/connect-runtime.js";
const objectId=randomUUID(),pointId="point-100",key=s=>createHash("sha256").update(s).digest("hex");
const row=(v,g,date,n)=>({visitKey:key(v),guestKey:g===null?null:key(g),pointId,date,netRevenueMinor:n});
const payload={format:"dumich.loyalty.visits.v1",provider:"premium_bonus",objectId,pointId,currency:"RUB",historyStart:"2026-01-01",historyEnd:"2026-12-12",visits:[row("1","a","2026-01-01",10000),row("2","a","2026-12-01",12345),row("3","a","2026-12-02",23456),row("4","b","2026-12-02",30000),row("5",null,"2026-12-02",10000),row("5",null,"2026-12-02",10000),row("6","c","2026-01-01",5000)]};
const args={payload,objectId,pointId,start:"2026-12-01",end:"2026-12-12",confirm:true};
test("integer-money aggregation, duplicates, anonymous visits and observation-only history",()=>{
 const r=analyzePremiumBonusImport(args);
 assert.equal(r.visits,4);assert.equal(r.revenue,758.01);assert.equal(r.identifiedGuests,2);assert.equal(r.repeatGuests,1);assert.equal(r.repeatRate,50);
 assert.equal(r.anonymousRevenue,100);assert.equal(r.duplicateRows,1);assert.equal(r.segments.atRisk,1);
 assert.equal(r.historyComplete,false);assert.ok(!JSON.stringify(r).includes(key("a")));
});
test("rejects foreign object/point, mixed point, raw PII, conflicting duplicates, invalid cents and dates",()=>{
 for(const candidate of [{...args,confirm:false},{...args,objectId:randomUUID()},{...args,pointId:"other"},
 {...args,payload:{...payload,historyStart:"2026-12-02"}},{...args,payload:{...payload,visits:[{...payload.visits[0],pointId:"other"}]}},
 {...args,payload:{...payload,visits:[{...payload.visits[0],phone:"+000000"}]}},
 {...args,payload:{...payload,visits:[{...payload.visits[0],guestKey:"phone"}]}},
 {...args,payload:{...payload,visits:[payload.visits[0],{...payload.visits[0],netRevenueMinor:99}]}},
 {...args,payload:{...payload,visits:[{...payload.visits[0],netRevenueMinor:-1}]}},
 {...args,payload:{...payload,visits:[{...payload.visits[0],netRevenueMinor:1.5}]}},
 {...args,payload:{...payload,visits:[{...payload.visits[0],date:"2026-02-30"}]}}]){
 assert.throws(()=>analyzePremiumBonusImport(candidate),/Некорректная/);
 }
});
test("Premium Bonus credential setup is closed until approved contract; no upstream request",async()=>{
 assert.throws(()=>settingsOf({provider:"premium_bonus",objectId,label:"Fixture",externalId:pointId,revision:0,credentials:{apiKey:"fixture"}}));
 const a=createConnectedAdapters({fetchImpl:()=>{throw Error("network must not be called");}});
 const r=await a.check({provider:"premium_bonus"},{apiKey:"fixture"});
 assert.equal(r.verified,false);assert.equal(r.health.permission,"vendor_contract_required");
});
test("offline repeated receipts in one day are one visit, and empty input has no inferred retention",()=>{
 const calculate=visits=>analyzePremiumBonusImport({...args,payload:{...payload,visits}});
 const r=calculate([row("1","a","2026-12-01",150),row("2","a","2026-12-01",100)]);
 assert.equal(r.repeatGuests,0);assert.equal(r.identifiedVisitDays,1);assert.equal(r.identifiedReceipts,2);assert.equal(r.rfm.segments.recentSingle,1);
 assert.equal(calculate([]).repeatRate,null);assert.equal(calculate([]).historyComplete,false);
});
import {pseudonymize} from "../scripts/pseudonymize-loyalty.js";
test("operator conversion uses domain-separated keyed references scoped to the mapped point",()=>{
 const input={...payload,format:"dumich.loyalty.mapped.v1",visits:[{pointId,receiptId:"ref-a",guestId:"ref-a",date:"2026-12-01",netRevenueMinor:155}]};
 const secret=Buffer.alloc(32,7),scope={objectId,pointId};
 const v=pseudonymize(input,secret,scope);
 assert.notEqual(v.visits[0].visitKey,v.visits[0].guestKey);
 assert.deepEqual(v,pseudonymize(input,secret,scope));
 assert.notEqual(v.visits[0].guestKey,pseudonymize(input,Buffer.alloc(32,8),scope).visits[0].guestKey);
 assert.ok(!JSON.stringify(v).includes("ref-a"));
 assert.throws(()=>pseudonymize(input,secret,{objectId,pointId:"other"}));
 assert.throws(()=>pseudonymize({...input,email:"unexpected"},secret,scope));
});
