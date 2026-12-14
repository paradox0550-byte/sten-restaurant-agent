// Internal analytics: no guest identifiers in returned aggregates.
export function historicalAnalytics({records,covered,start,end}){
 const day=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 const diff=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
 if(!day(start)||!day(end)||diff(end,start)<0||diff(end,start)>364||!Array.isArray(records)||!Array.isArray(covered))throw Error("invalid_history");
 const coverage=new Set(covered.filter(d=>day(d)&&d>=start&&d<=end)),complete=coverage.size===diff(end,start)+1;
 const guests=new Map(),ids=new Set();let sales=0,identified=0,total=0;
 for(const r of records){
 if(!day(r.date)||r.date<start||r.date>end||!coverage.has(r.date)||!Number.isSafeInteger(r.amountCents)||typeof r.purchaseId!=="string"||!r.purchaseId||ids.has(r.purchaseId))throw Error("invalid_history_record");
 ids.add(r.purchaseId);sales++;total+=r.amountCents;
 if(r.guestId){identified++;const p=guests.get(r.guestId)||{dates:new Set(),receipts:0,amount:0};p.dates.add(r.date);p.receipts++;p.amount+=r.amountCents;guests.set(r.guestId,p);}
 }
 const profiles=[...guests.values()].map(p=>({...p,dates:[...p.dates].sort()}));
 const amounts=profiles.map(p=>p.amount).sort((a,b)=>a-b),median=amounts.length?amounts[Math.floor((amounts.length-1)/2)]:null;
 const segments={recentFrequentHigh:0,recentFrequentOther:0,recentSingle:0,older:0};let revenue=0,repeat=0,recency=0,frequency=0;
 const cohorts=new Map();
 for(const p of profiles){
 const days=diff(end,p.dates.at(-1)),visits=p.dates.length;revenue+=p.amount;recency+=days;frequency+=visits;if(visits>1)repeat++;
 segments[days>14?"older":visits===1?"recentSingle":p.amount>=median?"recentFrequentHigh":"recentFrequentOther"]++;
 const month=p.dates[0].slice(0,7),c=cohorts.get(month)||{cohort:month,guests:0,eligible30:0,returned30:0};
 c.guests++;if(complete&&diff(end,p.dates[0])>=30){c.eligible30++;if(p.dates.some(d=>diff(d,p.dates[0])>0&&diff(d,p.dates[0])<=30))c.returned30++;}cohorts.set(month,c);
 }
 const n=profiles.length,rate=sales?identified/sales*100:null;
 const recommendations=[];
 if(!complete)recommendations.push({code:"HISTORY_GAPS",action:"Complete missing history before interpreting retention"});
 if(n<30)recommendations.push({code:"SMALL_SAMPLE",action:"Increase identified guest sample before evaluating campaigns"});
 if(segments.recentSingle)recommendations.push({code:"SECOND_VISIT",action:"Test a second-visit offer with a control group"});
 return {period:{start,end},coverage:{complete,coveredDays:coverage.size,expectedDays:diff(end,start)+1},sourceRole:"marketing_loyalty",financialAuthority:false,salesReceipts:sales,identifiedGuests:n,identificationRate:rate,observedSalesAmount:total/100,rfm:{scope:"observed_period",segments,averageRecencyDays:n?recency/n:null,averageVisitDays:n?frequency/n:null,monetaryMedian:median===null?null:median/100},ltv:{scope:"observed_period",averageRevenue:n?revenue/100/n:null,totalIdentifiedRevenue:revenue/100,predictedLifetimeValue:null},retention:{scope:"first_observed_visit",visitDefinition:"distinct_calendar_day",repeatRate:n?repeat/n*100:null,cohorts:[...cohorts.values()].sort((a,b)=>a.cohort.localeCompare(b.cohort)).map(c=>({...c,retention30:c.eligible30?c.returned30/c.eligible30*100:null}))},recommendations};
}
