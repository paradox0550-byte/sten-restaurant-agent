// Official PurchasesApi JSON-RPC: https://api.remarked.ru/docs/purchases-api.html
// Read-only sales aggregation; optional internal history sink receives only pseudonymous records.
import {createHmac} from "node:crypto";
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const day=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const cents=v=>{
 if(typeof v!=="string"||! /^-?\d{1,12}(?:\.\d{1,2})?$/.test(v))throw fail("INVALID_RESPONSE",502);
 const n=Math.round(Number(v)*100);if(!Number.isSafeInteger(n))throw fail("INVALID_RESPONSE",502);return n;
};
export function createRemarkedPurchasesAdapter({token,point,fetchImpl=globalThis.fetch}){
 if(typeof token!=="string"||!token.trim()||typeof point!=="string"||! /^\d{1,20}$/.test(point))throw fail("invalid_remarked_settings",400);
 const pointNumber=Number(point);if(!Number.isSafeInteger(pointNumber)||pointNumber<=0)throw fail("invalid_remarked_settings",400);
 const shift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
 return Object.freeze({async report({start,end},history=null){
  if(!day(start)||!day(end)||end<start||Date.parse(end)-Date.parse(start)>364*86400000)throw fail("invalid_period",400);
  if(history!==null&&(!Buffer.isBuffer(history.key)||history.key.length<32||typeof history.scope!=="string"||!history.scope||typeof history.persist!=="function"))throw fail("invalid_history_sink",400);
  const records=[];
  const pseudonym=(kind,value)=>createHmac("sha256",history.key).update(JSON.stringify([history.scope,kind,value])).digest("hex");
  const endExclusive=shift(end,1);
  const ids=new Set(),guests=new Map(),profiles=new Map();let total=0,identifiedAmount=0,sales=0,unclassified=0,anonymous=0;
  const daily=new Map();
  const limit=500;
  let requests=0;
  for(let from=start;from<endExclusive;){
   const to=shift(from,31)<endExclusive?shift(from,31):endExclusive;
   let complete=false;
   for(let page=0;page<20;page++){
   if(++requests>240)throw fail("INVALID_RESPONSE",502);
   const id=requests;
   const response=await fetchImpl("https://app.remarked.ru/api/v1/api",{method:"POST",headers:{"content-type":"application/json"},redirect:"error",signal:AbortSignal.timeout(12000),
   body:JSON.stringify({jsonrpc:"2.0",id,method:"PurchasesApi.GetPurchasesData",params:{token,point:pointNumber,from:from+" 00:00:00",to:to+" 00:00:00",order:"ASC",limit,offset:page*limit,with_items:false}})});
   if(!response.ok)throw Object.assign(Error("upstream"),{upstreamStatus:response.status});
   const payload=await response.json();
   if(payload?.jsonrpc!=="2.0"||payload.id!==id||payload.result?.status!=="ok"||!Array.isArray(payload.result.data)||payload.result.data.length>limit)throw fail("INVALID_RESPONSE",502);
   for(const r of payload.result.data){
    // Strict fail-closed point isolation; no aggregation if the API ignores the requested point.
    if(!/^\d+$/.test(String(r?.point))||Number(r.point)!==pointNumber)throw fail("PERMISSION_UNVERIFIED",403);
    if(typeof r.id!=="string"||!r.id||ids.has(r.id)||typeof r.date!=="string"||r.date<from+" 00:00:00"||r.date>=to+" 00:00:00")throw fail("INVALID_RESPONSE",502);
    ids.add(r.id);
    if(r.order_type!=="sales"){unclassified++;continue;}
    const amount=cents(r.order_sum)-cents(r.discount_sum)+cents(r.increase_sum);
    total+=amount;if(!Number.isSafeInteger(total))throw fail("INVALID_RESPONSE",502);
    sales++;
    const date=r.date.slice(0,10),d=daily.get(date)||{date,receipts:0,amount:0,identifiedReceipts:0};d.receipts++;d.amount+=amount;if(!Number.isSafeInteger(d.amount))throw fail("INVALID_RESPONSE",502);daily.set(date,d);
    const g=r.guest?.id;
    if(history)records.push({purchaseId:pseudonym("purchase",r.id),guestId:typeof g==="string"&&g?pseudonym("guest",g):null,date,amountCents:amount});
    if(typeof g==="string"&&g){d.identifiedReceipts++;guests.set(g,(guests.get(g)||0)+1);const p=profiles.get(g)||{visits:0,amount:0,last:r.date.slice(0,10)};p.visits++;p.amount+=amount;if(!Number.isSafeInteger(p.amount))throw fail("INVALID_RESPONSE",502);if(r.date.slice(0,10)>p.last)p.last=r.date.slice(0,10);profiles.set(g,p);identifiedAmount+=amount;if(!Number.isSafeInteger(identifiedAmount))throw fail("INVALID_RESPONSE",502);}else anonymous++;
   }
   if(payload.result.data.length<limit){complete=true;break;}
   }
   if(!complete)throw fail("INVALID_RESPONSE",502);
   from=to;
  }
    const repeat=[...guests.values()].filter(n=>n>1).length;
    const segments={oneReceipt:0,repeatRecent:0,repeatOlder:0};let recency=0;
    for(const p of profiles.values()){const days=(Date.parse(end)-Date.parse(p.last))/86400000;recency+=days;if(p.visits===1)segments.oneReceipt++;else if(days<=14)segments.repeatRecent++;else segments.repeatOlder++;}
    const rfm={recentRepeat:0,olderRepeat:0,recentSingle:0,olderSingle:0};
    for(const p of profiles.values()){const recent=(Date.parse(end)-Date.parse(p.last))/86400000<=14;rfm[p.visits>1?(recent?"recentRepeat":"olderRepeat"):(recent?"recentSingle":"olderSingle")]++;}
    const monetary=[...profiles.values()].map(p=>p.amount).sort((a,b)=>a-b);
    const median=monetary.length?monetary[Math.floor((monetary.length-1)/2)]:null;
    const observedRfm={recentFrequentHigh:0,recentFrequentOther:0,other:0};
    for(const p of profiles.values()){const recent=(Date.parse(end)-Date.parse(p.last))/86400000<=14;observedRfm[recent&&p.visits>1?(p.amount>=median?"recentFrequentHigh":"recentFrequentOther"):"other"]++;}
    const intelligence={observedRfm:{scope:"selected_period_only",recencyDays:14,frequencyMinimum:2,monetaryMedian:median===null?null:median/100,segments:observedRfm},averageCheck:sales?total/100/sales:null,identificationRate:sales?(sales-anonymous)/sales*100:null,identifiedRevenueShare:total>0&&identifiedAmount>=0&&identifiedAmount<=total?identifiedAmount/total*100:null,daily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(d=>({date:d.date,receipts:d.receipts,salesAmount:d.amount/100,identifiedReceipts:d.identifiedReceipts})),recencyFrequency:{thresholdDays:14,segments:rfm},sampleWarning:profiles.size<30,scope:"observed_period_only"};
    const marketing={intelligence,scope:"selected_period_identified_sales_only",observedRevenuePerGuest:profiles.size?identifiedAmount/100/profiles.size:null,averageReceiptsPerGuest:profiles.size?(sales-anonymous)/profiles.size:null,averageRecencyDays:profiles.size?recency/profiles.size:null,segments,historyComplete:false,lifetimeValue:null,churnProbability:null,campaignROI:null,recommendations:[...(segments.oneReceipt?["Test a second-visit offer with a control group"]:[]),...(segments.repeatOlder?["Test a return-visit campaign; older receipts are not proof of churn"]:[])]};
    if(history)await history.persist({point,period:{start,end},records});
    return {source:"ReMarked PurchasesApi",point,period:{start,end},salesReceipts:sales,salesAmount:total/100,identifiedGuestSalesAmount:identifiedAmount/100,anonymousSalesAmount:(total-identifiedAmount)/100,sourceRole:"marketing_loyalty",financialAuthority:false,coverage:"unverified",bonusRedemption:"unknown",marketing,identifiedGuests:guests.size,repeatGuests:repeat,repeatRate:guests.size?repeat/guests.size*100:null,anonymousReceipts:anonymous,excludedOtherOrderTypes:unclassified,mapping:ids.size?"point_matched":"no_rows_mapping_unverified",scope:"sales_only_period_not_lifetime"};
 }});
}
