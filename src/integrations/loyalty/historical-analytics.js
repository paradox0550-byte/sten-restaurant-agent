// Internal analytics: no guest identifiers in returned aggregates.
export const visitMethod="distinct-day.v1";
function add(a,b){
 if(!Number.isSafeInteger(a+b))throw Error("invalid_history_amount");
 return a+b;
}
export function historicalAnalytics({records,covered,start,end,verifiedCoverage=true}){
 const day=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 const diff=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
 if(!day(start)||!day(end)||diff(end,start)<0||diff(end,start)>364||!Array.isArray(records)||!Array.isArray(covered))throw Error("invalid_history");
 const coverage=new Set(covered.filter(d=>day(d)&&d>=start&&d<=end)),complete=verifiedCoverage&&coverage.size===diff(end,start)+1;
 const gaps=verifiedCoverage?[]:null;
 if(verifiedCoverage){
  let open=null;
  for(let i=0;i<=diff(end,start);i++){
   const date=new Date(Date.parse(start)+i*86400000).toISOString().slice(0,10);
   if(coverage.has(date)){open=null;continue;}
   if(!open){open={start:date,end:date};gaps.push(open);}
   open.end=date;
  }
 }
 const daily=new Map();
 for(const date of coverage)daily.set(date,{date,receipts:0,identifiedReceipts:0,amountCents:0});
 const guests=new Map(),ids=new Map();let duplicates=0,sales=0,identified=0,total=0;
 for(const r of records){
 if(!day(r.date)||r.date<start||r.date>end||!coverage.has(r.date)||!Number.isSafeInteger(r.amountCents)||typeof r.purchaseId!=="string"||!r.purchaseId||(r.guestId!=null&&(typeof r.guestId!=="string"||!r.guestId)))throw Error("invalid_history_record");
 const signature=JSON.stringify([r.date,r.guestId,r.amountCents]);
 if(ids.has(r.purchaseId)){
  if(ids.get(r.purchaseId)!==signature)throw Error("conflicting_history_record");
  duplicates++;continue;
 }
 ids.set(r.purchaseId,signature);sales++;total=add(total,r.amountCents);
 const d=daily.get(r.date);d.receipts++;d.amountCents=add(d.amountCents,r.amountCents);if(r.guestId)d.identifiedReceipts++;
 if(r.guestId){identified++;const p=guests.get(r.guestId)||{dates:new Set(),receipts:0,amount:0};p.dates.add(r.date);p.receipts++;p.amount=add(p.amount,r.amountCents);guests.set(r.guestId,p);}
 }
 const profiles=[...guests.values()].map(p=>({...p,dates:[...p.dates].sort()}));
 const amounts=profiles.map(p=>p.amount).sort((a,b)=>a-b),median=amounts.length?amounts[Math.floor((amounts.length-1)/2)]:null;
 const segments={recentFrequentHigh:0,recentFrequentOther:0,recentSingle:0,older:0};let revenue=0,repeat=0,recency=0,frequency=0;
 const marketingSegments={recentSingle:0,recentRepeat:0,recentFrequentHigh:0,inactive30:0,inactive60:0,inactive90:0};
 const segmentRevenue={},cohorts=new Map(),recencyFrequency={recentRepeat:0,olderRepeat:0,recentSingle:0,olderSingle:0};
 for(const p of profiles){
 const days=diff(end,p.dates.at(-1)),visits=p.dates.length;revenue=add(revenue,p.amount);recency+=days;frequency+=visits;if(visits>1)repeat++;
 const group=(days>14?"older":"recent")+(visits>1?"Repeat":"Single");
 recencyFrequency[group]++;segmentRevenue[group]=add(segmentRevenue[group]??0,p.amount);
 if(days<=14&&visits>1&&p.amount>=median)segmentRevenue.recentFrequentHigh=add(segmentRevenue.recentFrequentHigh??0,p.amount);
 for(const cutoff of [30,60,90])if(days>=cutoff)segmentRevenue["inactive"+cutoff]=add(segmentRevenue["inactive"+cutoff]??0,p.amount);
 if(days<=14){if(visits===1)marketingSegments.recentSingle++;else{marketingSegments.recentRepeat++;if(p.amount>=median)marketingSegments.recentFrequentHigh++;}}
 for(const cutoff of [30,60,90])if(days>=cutoff)marketingSegments["inactive"+cutoff]++;
 segments[days>14?"older":visits===1?"recentSingle":p.amount>=median?"recentFrequentHigh":"recentFrequentOther"]++;
 const month=p.dates[0].slice(0,7),c=cohorts.get(month)||{cohort:month,guests:0,eligible30:0,returned30:0,eligible60:0,returned60:0,eligible90:0,returned90:0};
 c.guests++;
 for(const cutoff of [30,60,90])if(verifiedCoverage&&diff(end,p.dates[0])>=cutoff&&Array.from({length:cutoff+1},(_,i)=>new Date(Date.parse(p.dates[0])+i*86400000).toISOString().slice(0,10)).every(d=>coverage.has(d))){
  c["eligible"+cutoff]++;if(p.dates.some(d=>diff(d,p.dates[0])>0&&diff(d,p.dates[0])<=cutoff))c["returned"+cutoff]++;
 }
 cohorts.set(month,c);
 }
 const n=profiles.length,rate=sales?identified/sales*100:null;
 const recommendations=[];
 if(!complete)recommendations.push({code:"HISTORY_GAPS",action:"Complete missing history before interpreting retention"});
 if(n<30)recommendations.push({code:"SMALL_SAMPLE",action:"Increase identified guest sample before evaluating campaigns"});
 if(segments.recentSingle)recommendations.push({code:"SECOND_VISIT",action:"Test a second-visit offer with a control group"});
 // Inactivity is valid only for a complete observed window covering the cutoff plus one day.
 for(const cutoff of [30,60,90])if(!complete||diff(end,start)<cutoff)marketingSegments["inactive"+cutoff]=null;
 const cohortRows=[...cohorts.values()].sort((a,b)=>a.cohort.localeCompare(b.cohort)).map(c=>({...c,...Object.fromEntries([30,60,90].map(n=>["retention"+n,c["eligible"+n]?c["returned"+n]/c["eligible"+n]*100:null]))}));
 const returnWindows=Object.fromEntries([30,60,90].map(n=>{const eligible=cohortRows.reduce((v,c)=>v+c["eligible"+n],0),returned=cohortRows.reduce((v,c)=>v+c["returned"+n],0);return [n,{eligible,returned,rate:eligible?returned/eligible*100:null}];}));
 const marketingSegmentRevenue=Object.fromEntries(["recentSingle","recentRepeat","recentFrequentHigh","olderSingle","olderRepeat","inactive30","inactive60","inactive90"].map(k=>[k,k.startsWith("inactive")&&marketingSegments[k]===null?null:(segmentRevenue[k]??0)/100]));
 return {daily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(({amountCents,...d})=>({...d,salesAmount:amountCents/100})),averageCheck:sales?total/100/sales:null,marketingSegmentRevenue,marketingSegments,marketingSegmentScope:"observed_identified_guests_not_contactable_audience",method:visitMethod,period:{start,end},coverage:{complete,gaps,coveredDays:verifiedCoverage?coverage.size:null,expectedDays:diff(end,start)+1},sourceRole:"marketing_loyalty",financialAuthority:false,salesReceipts:sales,duplicateRows:duplicates,identifiedReceipts:identified,identifiedVisitDays:frequency,identifiedGuests:n,identificationRate:rate,observedSalesAmount:total/100,rfm:{scope:"observed_period",segments,recencyFrequency,averageReceipts:n?identified/n:null,averageRecencyDays:n?recency/n:null,averageVisitDays:n?frequency/n:null,monetaryMedian:median===null?null:median/100},ltv:{scope:"observed_period",averageRevenue:n?revenue/100/n:null,totalIdentifiedRevenue:revenue/100,predictedLifetimeValue:null},retention:{scope:"first_observed_visit",visitDefinition:"distinct_calendar_day",repeatGuests:repeat,repeatRate:n?repeat/n*100:null,returnWindows,cohorts:cohortRows.map(({cohort,guests,eligible30,returned30,retention30})=>({cohort,guests,eligible30,returned30,retention30})),cohortsExtended:cohortRows},recommendations};
}
