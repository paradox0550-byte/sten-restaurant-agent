import {historicalAnalytics} from "./historical-analytics.js";
// Official PurchasesApi JSON-RPC: https://api.remarked.ru/docs/purchases-api.html
// Read-only sales aggregation; optional internal history sink receives only pseudonymous records.
import {createHmac} from "node:crypto";
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const day=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
// Retry only a read-only provider request, never retry permission or data errors.
async function readPage(fetchImpl,body){
 for(let attempt=0;;attempt++){
  try{
   const response=await fetchImpl("https://app.remarked.ru/api/v1/api",{method:"POST",headers:{"content-type":"application/json"},redirect:"error",signal:AbortSignal.timeout(12000),body});
   if(!response.ok)throw Object.assign(Error("upstream"),{upstreamStatus:response.status});
   return await response.json();
  }catch(e){
   if(attempt>=1||!([429,502,503,504].includes(e?.upstreamStatus)||["TimeoutError","AbortError"].includes(e?.name)||e instanceof TypeError))throw e;
   await new Promise(resolve=>setTimeout(resolve,300));
  }
 }
}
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
  const ids=new Map();let total=0,identifiedAmount=0,sales=0,unclassified=0,anonymous=0;
  const daily=new Map();
  const limit=500;
  let requests=0;
  for(let from=start;from<endExclusive;){
   const to=shift(from,31)<endExclusive?shift(from,31):endExclusive;
   const windowRecordStart=records.length;
   let complete=false;
   for(let page=0;page<20;page++){
   if(++requests>240)throw fail("INVALID_RESPONSE",502);
   const id=requests;
   const payload=await readPage(fetchImpl,JSON.stringify({jsonrpc:"2.0",id,method:"PurchasesApi.GetPurchasesData",params:{token,point:pointNumber,from:from+" 00:00:00",to:to+" 00:00:00",order:"ASC",limit,offset:page*limit,with_items:false}}));
   if(payload?.jsonrpc!=="2.0"||payload.id!==id||payload.result?.status!=="ok"||!Array.isArray(payload.result.data)||payload.result.data.length>limit)throw fail("INVALID_RESPONSE",502);
   for(const r of payload.result.data){
    // Strict fail-closed point isolation; no aggregation if the API ignores the requested point.
    if(!/^\d+$/.test(String(r?.point))||Number(r.point)!==pointNumber)throw fail("PERMISSION_UNVERIFIED",403);
    if(typeof r.id!=="string"||!r.id||typeof r.date!=="string"||!day(r.date.slice(0,10))||r.date<from+" 00:00:00"||r.date>=to+" 00:00:00")throw fail("INVALID_RESPONSE",502);
    const signature=JSON.stringify([r.date,r.order_type,r.guest?.id,r.order_sum,r.discount_sum,r.increase_sum]);
    if(ids.has(r.id)){
     if(ids.get(r.id)!==signature)throw fail("INVALID_RESPONSE",502);
     continue;
    }
    ids.set(r.id,signature);
    if(r.order_type!=="sales"){unclassified++;continue;}
    const amount=cents(r.order_sum)-cents(r.discount_sum)+cents(r.increase_sum);
    total+=amount;if(!Number.isSafeInteger(total))throw fail("INVALID_RESPONSE",502);
    sales++;
    const date=r.date.slice(0,10),d=daily.get(date)||{date,receipts:0,amount:0,identifiedReceipts:0};d.receipts++;d.amount+=amount;if(!Number.isSafeInteger(d.amount))throw fail("INVALID_RESPONSE",502);daily.set(date,d);
    const g=r.guest?.id;
    records.push({purchaseId:history?pseudonym("purchase",r.id):r.id,guestId:typeof g==="string"&&g?(history?pseudonym("guest",g):g):null,date,amountCents:amount});
    if(typeof g==="string"&&g){d.identifiedReceipts++;identifiedAmount+=amount;if(!Number.isSafeInteger(identifiedAmount))throw fail("INVALID_RESPONSE",502);}else anonymous++;
   }
   if(payload.result.data.length<limit){complete=true;break;}
   }
   if(!complete)throw fail("INVALID_RESPONSE",502);
   if(history)await history.persist({point,period:{start:from,end:shift(to,-1)},records:records.slice(windowRecordStart)});
   from=to;
  }
    const stats=historicalAnalytics({records,covered:[...daily.keys()],start,end,verifiedCoverage:false});
    const {identifiedGuests:n,rfm:details,retention}=stats;
    const rfm=details.recencyFrequency,parts=details.segments;
    const observedRfm={recentFrequentHigh:parts.recentFrequentHigh,recentFrequentOther:parts.recentFrequentOther,other:parts.recentSingle+parts.older};
    const segments={oneVisit:rfm.recentSingle+rfm.olderSingle,repeatRecent:rfm.recentRepeat,repeatOlder:rfm.olderRepeat};
    const intelligence={observedRfm:{scope:"selected_period_only",recencyDays:14,frequencyMinimum:2,monetaryMedian:details.monetaryMedian,segments:observedRfm},averageCheck:sales?total/100/sales:null,identificationRate:sales?(sales-anonymous)/sales*100:null,identifiedRevenueShare:total>0&&identifiedAmount>=0&&identifiedAmount<=total?identifiedAmount/total*100:null,daily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(d=>({date:d.date,receipts:d.receipts,salesAmount:d.amount/100,identifiedReceipts:d.identifiedReceipts})),recencyFrequency:{thresholdDays:14,segments:rfm},sampleWarning:n<30,scope:"observed_period_only"};
    const marketing={intelligence,scope:"selected_period_identified_sales_only",observedRevenuePerGuest:n?identifiedAmount/100/n:null,averageReceiptsPerGuest:n?(sales-anonymous)/n:null,averageRecencyDays:details.averageRecencyDays,segments,historyComplete:false,lifetimeValue:null,churnProbability:null,campaignROI:null,recommendations:[...(segments.oneVisit?["Test a second-visit offer with a control group"]:[]),...(segments.repeatOlder?["Test a return-visit campaign; older receipts are not proof of churn"]:[])]};
    return {source:"ReMarked PurchasesApi",point,period:{start,end},salesReceipts:sales,salesAmount:total/100,identifiedGuestSalesAmount:identifiedAmount/100,anonymousSalesAmount:(total-identifiedAmount)/100,sourceRole:"marketing_loyalty",financialAuthority:false,coverage:"unverified",bonusRedemption:"unknown",marketing,method:stats.method,identifiedGuests:n,identifiedReceipts:stats.identifiedReceipts,identifiedVisitDays:stats.identifiedVisitDays,repeatGuests:retention.repeatGuests,repeatRate:retention.repeatRate,anonymousReceipts:anonymous,excludedOtherOrderTypes:unclassified,mapping:ids.size?"point_matched":"no_rows_mapping_unverified",scope:"sales_only_period_not_lifetime"};
 }});
}
