import test from "node:test";
import assert from "node:assert/strict";
import {FINANCE_GROUPS,validateAccountingReport,validatePeriodAction,parseAccountingLines,comparison,summarizeApprovedPeriods,monthList,monthEnd,approvedHistory,compareArticlePlanFact,ARTICLE_CATALOG,reviewStenRows,reportTotals,variance} from "../frontend/finance-periods.js";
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

test("Versioned articles persist explicit plan, codes and informational exclusions",()=>{
 const lines=report.lines.map(l=>({...l,planAmount:l.group==="revenue"?110:0,code:"custom."+l.group,section:"Fixture"}));
 const mapped=validateAccountingReport({...report,lines:[...lines,{group:"information",article:"Withholding",amount:null,planAmount:null,code:"labor.014",reason:"Included in gross salary"}]});
 assert.equal(reportTotals(mapped).revenue,100);
 assert.equal(reportTotals(mapped,"planAmount").revenue,110);
 assert.equal(reportTotals({...mapped,lines:mapped.lines.map(l=>l.group==="cost"?{...l,planAmount:null}:l)},"planAmount").netProfit,null);
 assert.equal(variance("revenue",110,100),-10);
 assert.equal(variance("cost",110,100),10);
 assert.deepEqual(parseAccountingLines('group;article;amount;plan;code;section;reason\ncost;"name; preserved";10;0;cost.custom;Fixture;')[0],{group:"cost",article:"name; preserved",amount:10,planAmount:0,code:"cost.custom",section:"Fixture"});
 assert.throws(()=>validateAccountingReport({...mapped,lines:[...mapped.lines,{group:"other",article:"duplicate code",amount:1,code:"custom.cost"}]}));
 assert.throws(()=>validateAccountingReport({...mapped,lines:[...mapped.lines,{group:"cost",article:"Positive surplus",amount:1,code:"cost.012"}]}));
 assert.throws(()=>validateAccountingReport({...mapped,lines:[...mapped.lines,{group:"other",article:"Old utilities",amount:5,code:"conditional.004"},{group:"other",article:"Detail",amount:5,code:"conditional.001"}]}));
});
test("Reference workbook maps detail only, keeps formula zeros and missing values unknown, requires one scope",()=>{
 assert.equal(ARTICLE_CATALOG.length,123);assert.equal(new Set(ARTICLE_CATALOG.map(x=>x.code)).size,123);
 const base={schema_version:"1.0",restaurant_code:"fixture",period:"2025-01",metric_code:"ARTICLE",section_code:"ВЫРУЧКА",article_name:"Выручка банкетов и мероприятий",fact_amount:0,factFormula:true,plan_amount:100,unit:"RUB"};
 const rows=[base,{...base,metric_code:"REVENUE_TOTAL",fact_amount:1000},{...base,article_name:"Доход от доставки",fact_amount:0,factFormula:false,plan_amount:null}];
 const review=reviewStenRows(rows,{month,currency:"RUB"});
 assert.equal(review.rows.length,2);assert.equal(review.ignored,1);assert.equal(review.rows[0].amount,null);assert.equal(review.rows[1].amount,0);assert.equal(review.rows[0].code,"revenue.003");assert.equal(review.uncertainZeros,1);
 assert.throws(()=>reviewStenRows([...rows,{...base,restaurant_code:"other"}],{month,currency:"RUB"}));
 assert.throws(()=>reviewStenRows(rows,{month,currency:"USD"}));
 assert.throws(()=>reviewStenRows([...rows,base],{month,currency:"RUB"}));
 assert.throws(()=>parseAccountingLines(review.lines)); // unconfirmed missing actual cannot be committed
});

test("Only a verified signed ZIP data descriptor is accepted by the opt-in workbook guard",async()=>{
 const {guardXlsx}=await import("../frontend/finance-input.js");
 const name=Buffer.from("a"),data=Buffer.from("abc"),crc=0x352441c2;
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(8,6);local.writeUInt16LE(name.length,26);
 const descriptor=Buffer.alloc(16);descriptor.writeUInt32LE(0x08074b50,0);descriptor.writeUInt32LE(crc,4);descriptor.writeUInt32LE(3,8);descriptor.writeUInt32LE(3,12);
 const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,6);central.writeUInt16LE(8,8);central.writeUInt32LE(crc,16);central.writeUInt32LE(3,20);central.writeUInt32LE(3,24);central.writeUInt16LE(name.length,28);
 const start=local.length+name.length+data.length+descriptor.length,end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(central.length+name.length,12);end.writeUInt32LE(start,16);
 const zip=Buffer.concat([local,name,data,descriptor,central,name,end]);const ab=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
 await assert.rejects(guardXlsx(ab(zip)));
 await guardXlsx(ab(zip),{allowDescriptors:true});
 const wrong=Buffer.from(zip);wrong.writeUInt32LE(4,local.length+name.length+data.length+8);
 await assert.rejects(guardXlsx(ab(wrong),{allowDescriptors:true}));
});
