import {historicalAnalytics} from "../src/integrations/loyalty/historical-analytics.js";
// DUMICH exchange format (not a Premium Bonus API or official export format).
// No network, persistent storage, raw PII or cross-provider identity matching.
const fail=()=>{throw Error("Некорректная или несогласованная выгрузка Premium Bonus");};
const record=v=>v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v,fields)=>record(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
const day=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const point=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(v);
const cents=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000000000;
function add(a,b){const n=a+b;if(!Number.isSafeInteger(n))fail();return n;}
export function analyzePremiumBonusImport({payload,objectId,pointId,start,end,confirm}){
 if(confirm!==true||!uuid(objectId)||!point(pointId)||!day(start)||!day(end)||start>end)fail();
 if(!exact(payload,["format","provider","objectId","pointId","currency","historyStart","historyEnd","visits"])||
 payload.format!=="dumich.loyalty.visits.v1"||payload.provider!=="premium_bonus"||payload.objectId!==objectId||payload.pointId!==pointId||
 payload.currency!=="RUB"||!day(payload.historyStart)||!day(payload.historyEnd)||payload.historyStart>start||payload.historyEnd<end||
 !Array.isArray(payload.visits)||payload.visits.length>20000)fail();
 const records=[],seen=new Map(),guests=new Map();let duplicateRows=0,anonymousVisits=0,visits=0,revenue=0,anonymousRevenue=0;
 for(const v of payload.visits){
  if(!exact(v,["visitKey","guestKey","pointId","date","netRevenueMinor"])||!hash(v.visitKey)||(v.guestKey!==null&&!hash(v.guestKey))||v.pointId!==pointId||!day(v.date)||v.date<payload.historyStart||v.date>payload.historyEnd||!cents(v.netRevenueMinor))fail();
  const normalized=[v.guestKey,v.date,v.netRevenueMinor].join("|");
  if(seen.has(v.visitKey)){if(seen.get(v.visitKey)!==normalized)fail();duplicateRows++;continue;}
  seen.set(v.visitKey,normalized);
  if(v.date>end)continue;
  const inPeriod=v.date>=start;
  if(inPeriod){records.push({date:v.date,purchaseId:v.visitKey,guestId:v.guestKey,amountCents:v.netRevenueMinor});visits++;revenue=add(revenue,v.netRevenueMinor);}
  if(v.guestKey===null){if(inPeriod){anonymousVisits++;anonymousRevenue=add(anonymousRevenue,v.netRevenueMinor);}continue;}
  let g=guests.get(v.guestKey);if(!g){g={last:v.date,first:v.date,dates:new Set(),frequency:0,monetary:0,observed:0};guests.set(v.guestKey,g);}
  if(v.date>g.last)g.last=v.date;if(v.date<g.first)g.first=v.date;g.observed=add(g.observed,v.netRevenueMinor);
  if(inPeriod){g.dates.add(v.date);g.frequency=g.dates.size;g.monetary=add(g.monetary,v.netRevenueMinor);}
 }
 const active=[...guests.values()].filter(g=>g.frequency>0);
 const stats=historicalAnalytics({start,end,records,covered:records.map(r=>r.date),verifiedCoverage:false});
 const repeat=stats.retention.repeatGuests;
 const observed=[...guests.values()].reduce((s,g)=>add(s,g.observed),0);
 const segments={frequent:0,oneVisit:0,twoVisits:0,atRisk:0,inactiveInPeriod:0};
 for(const g of guests.values()){
  const recency=(Date.parse(end)-Date.parse(g.last))/86400000;
  if(recency>90)segments.atRisk++;else if(g.frequency>=3)segments.frequent++;else if(g.frequency===2)segments.twoVisits++;else if(g.frequency===1)segments.oneVisit++;else segments.inactiveInPeriod++;
 }
 return {source:"premium_bonus_manual",method:stats.method,rfm:stats.rfm,identifiedVisitDays:stats.identifiedVisitDays,identifiedReceipts:stats.identifiedReceipts,objectId,pointId,start,end,historyStart:payload.historyStart,currency:"RUB",visits,revenue:revenue/100,identifiedGuests:active.length,repeatGuests:repeat,repeatRate:active.length?repeat/active.length*100:null,anonymousVisits,anonymousRevenue:anonymousRevenue/100,observedRevenuePerGuest:stats.ltv.averageRevenue,segments,duplicateRows,historyComplete:false,mapping:"operator_confirmed_not_vendor_verified"};
}
