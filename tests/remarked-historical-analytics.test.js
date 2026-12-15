import test from "node:test";
import assert from "node:assert/strict";
import {historicalAnalytics} from "../src/integrations/loyalty/historical-analytics.js";
test("observed revenue and distinct visit days; incomplete coverage suppresses cohort retention",()=>{
 const records=[{purchaseId:"a",guestId:"g",date:"2026-12-01",amountCents:10000},{purchaseId:"b",guestId:"g",date:"2026-12-02",amountCents:20000}];
 const r=historicalAnalytics({records,covered:["2026-12-01","2026-12-02"],start:"2026-12-01",end:"2026-12-31"});
 assert.equal(r.ltv.averageRevenue,300);assert.equal(r.retention.repeatRate,100);assert.equal(r.coverage.complete,false);assert.equal(r.retention.cohorts[0].retention30,null);
 const again={records:[...records,records[0]],covered:["2026-12-01","2026-12-02"],start:"2026-12-01",end:"2026-12-31"};
 assert.equal(historicalAnalytics(again).salesReceipts,2);
 assert.throws(()=>historicalAnalytics({...again,records:[...records,{...records[0],amountCents:0}]}),/conflicting/);
});
const days=Array.from({length:32},(_,i)=>new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10));
const stat=(rows,covered=days)=>historicalAnalytics({start:days[0],end:days.at(-1),covered,records:rows.map(([guestId,i,amountCents],n)=>({guestId,date:days[i],amountCents,purchaseId:"row"+n}))});
test("distinct-day v1: exact 14 days recent, lower median, ties, receipts and anonymous sales",()=>{
 const r=stat([["a",0,50],["a",17,50],["b",16,100],["c",28,100],["c",28,100],["d",19,25],["d",30,25],[null,21,500]]);
 assert.equal(r.method,"distinct-day.v1");
 assert.deepEqual(r.rfm.segments,{recentFrequentHigh:1,recentFrequentOther:1,recentSingle:1,older:1});
 assert.deepEqual([r.identifiedGuests,r.identifiedReceipts,r.identifiedVisitDays,r.retention.repeatRate,r.rfm.monetaryMedian],[4,7,6,50,1]);
 assert.equal(stat([["a",16,100],["b",16,200]]).rfm.monetaryMedian,1);
 assert.equal(stat([[null,0,45]]).retention.repeatRate,null);assert.equal(stat([]).identificationRate,null);
 assert.equal(stat([["a",16,-150]]).ltv.averageRevenue,-1.5);
 assert.throws(()=>stat([["a",1,Number.MAX_SAFE_INTEGER],["a",1,1]]));
});
test("first observed day and complete forward days 1..30 qualify, day 31 is too late",()=>{
 const rows=[["a",0,5],["a",30,5],["b",0,5],["b",31,5],["c",1,5],["d",2,5]];
 assert.deepEqual(stat(rows).retention.cohorts[0],{cohort:"2026-01",guests:4,eligible30:3,returned30:1,retention30:1/3*100});
 assert.equal(stat(rows,days.filter((_,i)=>i!==10)).retention.cohorts[0].retention30,null);
 assert.equal(stat([["a",1,5],["a",2,3]],days.slice(1)).retention.cohorts[0].retention30,100);
});
