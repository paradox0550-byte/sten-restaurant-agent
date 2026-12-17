import test from "node:test";
import assert from "node:assert/strict";
import {FINANCE_GROUPS,validateAccountingReport,validatePeriodAction,parseAccountingLines,comparison,summarizeApprovedPeriods,monthList,monthEnd,approvedHistory,compareArticlePlanFact} from "../frontend/finance-periods.js";
import {handleFinancePeriods} from "../src/api/finance-periods-handler.js";
const objectId="10000000-0000-4000-8000-000000000001",month="2025-01-01";
const report={currency:"RUB",taxBasis:"Без НДС",source:"Fixture",documentRef:"Fixture-01",lines:Object.keys(FINANCE_GROUPS).map(group=>({group,article:group,amount:group==="revenue"?100:0}))};
test("Explicit report groups, precision, original article and negative corrections",()=>{
 assert.deepEqual(validateAccountingReport(report),report);
 assert.throws(()=>validateAccountingReport({...report,lines:report.lines.slice(1)}));
 assert.throws(()=>validateAccountingReport({...report,lines:[...report.lines,report.lines[0]]}));
 assert.throws(()=>validateAccountingReport({...report,lines:[...report.lines,{group:"cost",article:"Extra",amount:0.123}]}));
 assert.equal(parseAccountingLines("group;article;amount\ncost;Correction;-1,25")[0].amount,-1.25);
 assert.throws(()=>parseAccountingLines("cost;Missing;"));
 assert.throws(()=>validatePeriodAction({objectId,month,action:"approve",expectedRevision:2,report,note:"Invalid"}));
 assert.equal(monthEnd("2024-02-01"),"2024-02-29");
 assert.throws(()=>monthList("2000-01-01","2010-01-01"));
});
test("Partial operating journal never yields an apparent reconciliation delta",()=>{
 const book={...report,totals:{revenue:100}};
 const op={currency:"RUB",taxBasis:"Без НДС",days:1,expectedDays:31,totals:{revenue:90}};
 assert.equal(comparison(book,op).rows[0].delta,null);
 assert.equal(comparison(book,{...op,days:31}).rows[0].delta,10);
 assert.equal(comparison(book,{...op,days:31,taxBasis:"С НДС"}).rows[0].delta,null);
});
const approved={revision:3,currency:"RUB",taxBasis:"Без НДС",totals:{revenue:100,cost:20,labor:30,rent:10,other:5,operatingProfit:35,netProfit:30}};
const data={objectId,objects:[{id:objectId}],periods:[{month,status:"approved",approved}]};
const filter={objectId,start:month,end:"2025-01-31"};
test("Only approved complete months; corrections retain last approval; no fallback",()=>{
 assert.equal(summarizeApprovedPeriods(data,filter).finance.netProfit,30);
 assert.equal(summarizeApprovedPeriods(data,{...filter,end:"2025-01-15"}).reason,"whole_months");
 assert.equal(summarizeApprovedPeriods({...data,objectId:"foreign"},filter).reason,"scope");
 assert.equal(summarizeApprovedPeriods({...data,periods:[{month,status:"received"}]},filter).reason,"not_approved");
 assert.equal(summarizeApprovedPeriods({...data,periods:[{month,status:"received",approved}]},filter).pendingCorrections,1);
 const mixed={...data,periods:[...data.periods,{month:"2025-02-01",status:"approved",approved:{...approved,currency:"USD"}}]};
 assert.equal(summarizeApprovedPeriods(mixed,{...filter,end:"2025-02-28"}).reason,"basis");
});
test("Period API scope and approval role; rollback on stale version",async()=>{
 const json=(b,status=200)=>new Response(JSON.stringify(b),{status}),actor={id:"fixture",tenantId:"fixture-tenant",role:"owner"},calls=[];
 const pool={connect:async()=>({query:async(sql,args)=>{calls.push([sql,args]);if(sql.includes("finance_period_transition"))throw Object.assign(Error("conflict"),{code:"40001"});return {rows:[]};},release(){}})};
 const request=()=>new Request("https://fixture.test/v1/business/finance-periods",{method:"POST",body:JSON.stringify({objectId,month,action:"approve",expectedRevision:2,note:"Confirmed"})});
 assert.equal((await handleFinancePeriods({request:request(),pool,actor:{...actor,role:"admin"},json,readJson:r=>r.json()})).status,403);
 assert.equal(calls.length,0);
 assert.equal((await handleFinancePeriods({request:request(),pool,actor,json,readJson:r=>r.json()})).status,409);
 assert.deepEqual(calls[1][1],[actor.tenantId,actor.id]);
 assert.equal(calls.at(-1)[0],"ROLLBACK");
});

test("Quarter and year totals require every approved month",()=>{
 const periods=["01","02","03"].map(m=>({month:"2025-"+m+"-01",status:"approved",approved}));
 const h=approvedHistory({...data,periods},objectId);
 assert.equal(h.quarters[0].totals.revenue,300);
 assert.equal(h.years[0].totals,null);
 assert.equal(approvedHistory({...data,periods:periods.slice(0,2)},objectId).quarters[0].totals,null);
});

test("Article plan/fact keeps missing and zero distinct, with favorable sign for income and expense",()=>{
 const actual={...report,lines:report.lines.map(l=>({...l,amount:l.group==="revenue"?110:l.group==="cost"?30:0}))};
 const rows=compareArticlePlanFact([{group:"revenue",article:"revenue",amount:100},{group:"cost",article:"cost",amount:40},{group:"labor",article:"labor",amount:0},{group:"other",article:"unmatched",amount:12}],actual);
 assert.equal(rows.find(r=>r.group==="revenue").variance,10);
 assert.equal(rows.find(r=>r.group==="cost").variance,10);
 assert.equal(rows.find(r=>r.group==="labor").variance,0);
 assert.equal(rows.find(r=>r.group==="labor").variancePct,null);
 assert.equal(rows.find(r=>r.group==="rent").plan,null);
 assert.equal(rows.find(r=>r.article==="unmatched").fact,null);
 assert.throws(()=>compareArticlePlanFact([{group:"cost",article:"cost",amount:1},{group:"cost",article:" COST ",amount:2}],actual));
});
