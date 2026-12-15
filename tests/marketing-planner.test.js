import test from "node:test";
import assert from "node:assert/strict";
import {historicalAnalytics} from "../src/integrations/loyalty/historical-analytics.js";
import {campaignEconomics,campaignScenarios,evaluateCampaign,buildMarketingStrategy,observedSegment,validateMarketingPlan,journalStatus,MARKETING_METHOD} from "../src/integrations/loyalty/marketing-planner.js";
import {validateBusinessRecord} from "../frontend/business-workspaces.js";
const days=Array.from({length:101},(_,i)=>new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10));
const stat=covered=>historicalAnalytics({start:days[0],end:days.at(-1),covered,records:[["a",0],["b",40],["c",70],["d",95],["e",96],["e",97]].map(([guestId,i],n)=>({guestId,purchaseId:"p"+n,date:days[i],amountCents:10000}))});
test("observed segments respect coverage and thresholds without exposing identifiers",()=>{
 const r=stat(days);assert.deepEqual(r.marketingSegments,{recentSingle:1,recentRepeat:1,recentFrequentHigh:1,inactive30:3,inactive60:2,inactive90:1});
 assert.equal(observedSegment(r,"birthday"),null);assert.equal(observedSegment(r,"return60"),2);
 const gap=stat(days.filter((_,i)=>i!==10));assert.equal(gap.marketingSegments.inactive30,null);
 const strategy=buildMarketingStrategy(r,{horizon:90,start:"2026-04-12"});
 assert.equal(strategy.actions.length,9);assert.equal(strategy.eligibleAudience,null);assert.equal(strategy.end,"2026-07-10");
 assert.ok(!JSON.stringify(strategy).includes("guestId"));
});
const assumptions={audience:200,deliveryPct:80,baselinePct:2,campaignPct:8,netCheck:3500,variableCostPct:35,budget:2500};
test("scenario economics avoid double counted discounts and preserve missing inputs",()=>{
 const r=campaignEconomics(assumptions);assert.ok(Math.abs(r.incrementalVisits-9.6)<1e-8);assert.ok(Math.abs(r.incrementalMargin-19340)<1e-8);assert.equal(campaignEconomics({...assumptions,budget:null}).status,"incomplete");
 assert.equal(campaignEconomics({...assumptions,budget:0}).romiPct,null);
 assert.ok(campaignScenarios(assumptions).low.incrementalMargin<r.incrementalMargin);
 assert.throws(()=>campaignEconomics({...assumptions,deliveryPct:101}));
});
test("manual effect uses assigned groups, no causal claim or zero denominator",()=>{
 const r=evaluateCampaign({source:"report",start:"2026-05-01",end:"2026-05-30",assignedTest:100,assignedControl:100,visitedTest:15,visitedControl:5,netMarginTest:15000,netMarginControl:5000,spend:2000,attributedRevenue:30000});
 assert.ok(Math.abs(r.incrementalVisits-10)<1e-8);assert.equal(r.incrementalMargin,8000);assert.equal(r.romiPct,400);assert.equal(r.causalEffectConfirmed,false);
 assert.equal(evaluateCampaign({source:"report",start:"2026-05-01",end:"2026-05-30",assignedTest:10,assignedControl:0,visitedTest:1,visitedControl:0}).incrementalVisits,null);
 assert.throws(()=>evaluateCampaign({assignedTest:2,visitedTest:3}));
});
const plan={method:MARKETING_METHOD,goal:"second",state:"draft",start:"2026-05-01",end:"2026-05-30",channel:"ReMarked",offer:"Комплимент",message:"Приглашение",criterion:"Повтор",ownerRole:"Маркетолог",frequencyCap:1,source:{start:"2026-01-01",end:"2026-04-10",revision:"35"},assumptions,externalRef:"",result:null};
test("journal stores plans without granting dispatch or accepting foreign fields",()=>{
 const entry={id:null,objectId:"10000000-0000-4000-8000-000000000001",title:"Test",workDate:plan.start,status:"open",revision:0,payload:{category:"Кампания",channel:"ReMarked",currency:"RUB",spend:null,revenue:null,visits:null,action:"",plan}};
 assert.equal(validateBusinessRecord("marketing",entry).payload.plan.goal,"second");
 assert.throws(()=>validateMarketingPlan({...plan,recipientIds:["x"]}));assert.throws(()=>validateMarketingPlan({...plan,state:"handoff"}));assert.throws(()=>validateBusinessRecord("marketing",{...entry,status:"done"}));assert.equal(journalStatus("evaluated"),"done");
 assert.throws(()=>validateMarketingPlan({...plan,source:{...plan.source,end:plan.start}}));
});

import {checkMarketingTransition} from "../src/integrations/loyalty/marketing-planner.js";
test("campaign states require explicit order and approved plan cannot silently change",()=>{
 checkMarketingTransition(null,plan);
 assert.throws(()=>checkMarketingTransition(null,{...plan,state:"approved"}));
 const approved={...plan,state:"approved"};
 checkMarketingTransition(plan,approved);
 assert.throws(()=>checkMarketingTransition(approved,{...approved,state:"handoff",externalRef:"manual",offer:"different"}));
 const handed={...approved,state:"handoff",externalRef:"manual"};
 checkMarketingTransition(approved,handed);
 assert.throws(()=>checkMarketingTransition(handed,{...handed,state:"draft"}));
});

test("approved comparison normalizes JSONB key order and draft cannot contain fabricated facts",()=>{
 const previous={...plan,state:"approved",source:{end:plan.source.end,revision:plan.source.revision,start:plan.source.start}};
 const next={...plan,state:"handoff",externalRef:"manual"};
 checkMarketingTransition(previous,next);
 assert.throws(()=>validateMarketingPlan({...plan,externalRef:"sent"}));
 assert.throws(()=>validateMarketingPlan({...plan,result:{source:"report",start:plan.start,end:plan.end}}));
 const entry={id:null,objectId:"10000000-0000-4000-8000-000000000001",title:"Test",workDate:plan.start,status:"open",revision:0,payload:{category:"Кампания",channel:"ReMarked",currency:"RUB",spend:999,revenue:999,visits:999,action:"fake",plan}};
 const p=validateBusinessRecord("marketing",entry).payload;
 assert.deepEqual([p.spend,p.revenue,p.visits],[null,null,null]);
});
