import {historicalAnalytics} from "../src/integrations/loyalty/historical-analytics.js";
// Single legacy local ReMarked export. Premium Bonus has its own point-bound v1 decoder.
export function analyzeGuests({sources,start,end,currency}){
 const day=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 if(!day(start)||!day(end)||start>end||!(/^[A-Z]{3}$/).test(currency)||!Array.isArray(sources)||sources.length!==1)throw Error("Выберите один источник и корректный период");
 const [source]=sources;
 if(source?.provider!=="remarked"||source.currency!==currency||!Array.isArray(source.visits)||source.visits.length>20000)throw Error("Несовместимый источник или валюта");
 const seen=new Map(),records=[],campaigns=new Map();
 for(const v of source.visits){
  const cents=Math.round(v?.netRevenue*100);
  if(!day(v?.date)||typeof v.guestKey!=="string"||!v.guestKey||typeof v.visitKey!=="string"||!v.visitKey||!Number.isSafeInteger(cents)||cents<0||cents/100!==v.netRevenue||(v.campaign!=null&&typeof v.campaign!=="string"))throw Error("Некорректная запись посещения");
  const sig=JSON.stringify([v.guestKey,v.date,cents,v.campaign]);
  if(seen.has(v.visitKey)){
   if(seen.get(v.visitKey)!==sig)throw Error("Конфликт дублей в файле");
   continue;
  }
  seen.set(v.visitKey,sig);
  if(v.date<start||v.date>end)continue;
  records.push({date:v.date,purchaseId:v.visitKey,guestId:v.guestKey,amountCents:cents});
  if(v.campaign){
   const c=campaigns.get(v.campaign)??{campaign:v.campaign,receipts:0,cents:0};
   c.receipts++;c.cents+=cents;campaigns.set(v.campaign,c);
  }
 }
 const s=historicalAnalytics({records,start,end,covered:records.map(r=>r.date),verifiedCoverage:false});
 return {currency,start,end,guests:s.identifiedGuests,visits:s.identifiedVisitDays,receipts:s.salesReceipts,revenue:s.observedSalesAmount,repeatGuests:s.retention.repeatGuests,repeatRate:s.retention.repeatRate,observedLtv:s.ltv.averageRevenue,completeHistory:false,segments:s.rfm.segments,campaigns:[...campaigns.values()].map(({campaign,receipts,cents})=>({campaign,receipts,revenue:cents/100}))};
}
