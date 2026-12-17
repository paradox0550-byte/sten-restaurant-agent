import test from "node:test";
import assert from "node:assert/strict";
import {createRemarkedPurchasesAdapter} from "../src/integrations/loyalty/remarked-purchases.js";
import {historicalAnalytics} from "../src/integrations/loyalty/historical-analytics.js";
import {nextHistoryWindow} from "../src/integrations/loyalty/history-windows.js";
const day=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
test("Each fully paginated window is persisted, including days with no receipts",async()=>{
 const saved=[];
 const adapter=createRemarkedPurchasesAdapter({token:"fixture",point:"42",fetchImpl:async(_url,options)=>{
  const b=JSON.parse(options.body),date=b.params.from.slice(0,10);
  return new Response(JSON.stringify({jsonrpc:"2.0",id:b.id,result:{status:"ok",data:date==="2025-01-01"?[{point:42,id:"raw-1",date:date+" 10:00:00",order_type:"sales",guest:{id:"raw-guest"},order_sum:"100.00",discount_sum:"0",increase_sum:"0"}]:[]}}));
 }});
 const report=await adapter.report({start:"2025-01-01",end:"2025-02-05"},{key:Buffer.alloc(32,7),scope:"fixture-scope",persist:async d=>saved.push(d)});
 assert.equal(saved.length,2);
 assert.deepEqual(saved.map(x=>x.period),[{start:"2025-01-01",end:"2025-01-31"},{start:"2025-02-01",end:"2025-02-05"}]);
 assert.equal(saved[1].records.length,0);
 assert.equal(report.salesReceipts,1);
 assert.match(saved[0].records[0].guestId,/^[a-f0-9]{64}$/);
 assert.ok(!JSON.stringify(saved).includes("raw-guest"));
});
test("A failed window cannot mark missing dates as covered",async()=>{
 const saved=[];
 const adapter=createRemarkedPurchasesAdapter({token:"fixture",point:"42",fetchImpl:async(_url,options)=>{
  const b=JSON.parse(options.body);
  return new Response(JSON.stringify(b.params.from.startsWith("2025-01")?{jsonrpc:"2.0",id:b.id,result:{status:"ok",data:[]}}:{jsonrpc:"2.0",id:b.id,result:{status:"error",data:[]}}));
 }});
 await assert.rejects(adapter.report({start:"2025-01-01",end:"2025-02-05"},{key:Buffer.alloc(32,7),scope:"fixture",persist:async d=>saved.push(d)}),/INVALID_RESPONSE/);
 assert.equal(saved.length,1);
 assert.deepEqual(nextHistoryWindow({closedThrough:"2025-02-05",historyDays:36,covered:Array.from({length:31},(_,i)=>day("2025-01-01",i))}),{start:"2025-02-01",end:"2025-02-05"});
});
test("Cohort windows are coverage-aware; revenue is observed and no ids are returned",()=>{
 const start="2025-01-01",end="2025-04-15",covered=Array.from({length:105},(_,i)=>day(start,i));
 const records=[{purchaseId:"r1",guestId:"g1",date:start,amountCents:10000},{purchaseId:"r2",guestId:"g1",date:day(start,20),amountCents:20000},{purchaseId:"r3",guestId:"g2",date:end,amountCents:5000}];
 const a=historicalAnalytics({records,covered,start,end});
 assert.equal(a.coverage.complete,true);
 assert.equal(a.retention.returnWindows[90].rate,100);
 assert.equal(a.ltv.averageRevenue,175);
 assert.equal(a.ltv.predictedLifetimeValue,null);
 assert.equal(a.daily.length,105);
 assert.equal(a.marketingSegmentRevenue.olderRepeat,300);
 assert.ok(!JSON.stringify(a).includes('"g1"'));
 const partial=historicalAnalytics({records,covered:covered.filter(d=>d!==day(start,40)),start,end});
 assert.equal(partial.retention.returnWindows[30].rate,100);
 assert.equal(partial.retention.returnWindows[60].rate,null);
 assert.equal(partial.marketingSegments.inactive30,null);
});
