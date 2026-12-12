// Local, pseudonymous, read-only analytics. No inferred identity matching.
export function analyzeGuests({sources,start,end,currency,completeHistory=false}){
 const day=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 if(!day(start)||!day(end)||start>end||!/^[A-Z]{3}$/.test(currency)||!Array.isArray(sources)||!sources.length)throw Error("Некорректный период или источник");
 const visits=new Map(),guests=new Map(),campaigns=new Map();let excluded=0;
 for(const source of sources){
 if(!["premium_bonus","remarked"].includes(source.provider)||source.currency!==currency||!Array.isArray(source.visits))throw Error("Несовместимый источник или валюта");
 for(const v of source.visits){
 if(!day(v.date)||typeof v.guestKey!=="string"||!v.guestKey||typeof v.visitKey!=="string"||!v.visitKey||!Number.isFinite(v.netRevenue)||v.netRevenue<0)throw Error("Некорректная запись посещения");
 if(v.date>end){excluded++;continue;}
 // Shared keys must be explicitly reconciled by the importing organization.
 const key=v.visitKey;const prev=visits.get(key);
 const normalized={guestKey:v.guestKey,date:v.date,netRevenue:v.netRevenue,campaign:v.campaign??null};
 if(prev){if(JSON.stringify(prev)!==JSON.stringify(normalized))throw Error("Конфликт дублей: "+key);continue;}
 visits.set(key,normalized);
 }
 }
 for(const v of visits.values()){
 let g=guests.get(v.guestKey);if(!g){g={last:v.date,frequency:0,monetary:0,lifetime:0};guests.set(v.guestKey,g);}
 g.lifetime+=v.netRevenue;
 if(v.date>g.last)g.last=v.date;
 if(v.date<start)continue;
 g.frequency++;g.monetary+=v.netRevenue;
 if(v.campaign){const c=campaigns.get(v.campaign)??{campaign:v.campaign,visits:0,revenue:0};c.visits++;c.revenue+=v.netRevenue;campaigns.set(v.campaign,c);}
 }
 const active=[...guests.values()].filter(g=>g.frequency>0);
 const total=active.reduce((s,g)=>s+g.monetary,0),repeat=active.filter(g=>g.frequency>=2).length;
 const segments={loyal:0,new:0,occasional:0,atRisk:0};
 for(const g of guests.values()){const recency=(Date.parse(end)-Date.parse(g.last))/86400000;if(recency>90)segments.atRisk++;else if(g.frequency>=3)segments.loyal++;else if(g.frequency===1)segments.new++;else segments.occasional++;}
 return {currency,start,end,guests:active.length,visits:active.reduce((s,g)=>s+g.frequency,0),revenue:total,repeatGuests:repeat,repeatRate:active.length?repeat/active.length*100:null,observedLtv:guests.size?[...guests.values()].reduce((s,g)=>s+g.lifetime,0)/guests.size:null,completeHistory:completeHistory===true,segments,campaigns:[...campaigns.values()],excluded,rfm:[...guests.values()].map(g=>({recency:(Date.parse(end)-Date.parse(g.last))/86400000,frequency:g.frequency,monetary:g.monetary}))};
}
