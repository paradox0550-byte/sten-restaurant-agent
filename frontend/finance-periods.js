// Shared accounting period contract. Amounts are in major currency units; expenses positive, credit/reversal negative.
export const FINANCE_GROUPS=Object.freeze({revenue:"Выручка",cost:"Себестоимость",labor:"ФОТ",rent:"Аренда",other:"Прочие операционные расходы (включая амортизацию)",nonOperatingIncome:"Внереализационные доходы",nonOperatingExpense:"Внереализационные расходы",incomeTax:"Налог на прибыль"});
export const PERIOD_LABELS=Object.freeze({current:"Текущий месяц",waiting:"Ожидаем бухгалтерию",received:"Получен бухгалтерский отчёт",approved:"Утверждённые показатели"});
export const COMPARABLE_KEYS=["revenue","cost","labor","rent","other","operatingProfit"];
export const FINANCE_LABELS={...FINANCE_GROUPS,operatingProfit:"Операционная прибыль",netProfit:"Чистая прибыль"};
export const validMonth=v=>typeof v==="string"&&/^\d{4}-(0[1-9]|1[0-2])-01$/.test(v)&&v>="2000-01-01"&&v<="2100-12-01";
export function monthEnd(month){return new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);}
export function monthList(from,to){if(!validMonth(from)||!validMonth(to)||to<from)throw Error("invalid_filter");const result=[];let m=from;while(m<=to){if(result.length===120)throw Error("invalid_filter");result.push(m);const d=new Date(m);d.setUTCMonth(d.getUTCMonth()+1);m=d.toISOString().slice(0,10);}return result;}
export function moscowMonth(now=new Date()){const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit"}).formatToParts(now);return parts.find(x=>x.type==="year").value+"-"+parts.find(x=>x.type==="month").value+"-01";}
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const clean=(v,max)=>{if(typeof v!=="string"||!v.trim()||v.trim().length>max)throw Error("invalid_report");return v.trim();};
export function validateAccountingReport(p){
 if(!obj(p)||Object.keys(p).some(k=>!["currency","taxBasis","source","documentRef","lines"].includes(k))||!["RUB","USD","EUR","GBP"].includes(p.currency)||!["С НДС","Без НДС"].includes(p.taxBasis)||!Array.isArray(p.lines)||p.lines.length<8||p.lines.length>200)throw Error("invalid_report");
 const seen=new Set(),groups=new Set();
 const lines=p.lines.map(l=>{if(!obj(l)||Object.keys(l).some(k=>!["group","article","amount"].includes(k))||!Object.hasOwn(FINANCE_GROUPS,l.group)||typeof l.amount!=="number"||!Number.isFinite(l.amount)||Math.abs(l.amount)>1e10||Number(l.amount.toFixed(2))!==l.amount)throw Error("invalid_report");const article=clean(l.article,200),key=l.group+":"+article.toLowerCase();if(seen.has(key))throw Error("duplicate_article");seen.add(key);groups.add(l.group);return {group:l.group,article,amount:l.amount};});
 if(Object.keys(FINANCE_GROUPS).some(g=>!groups.has(g)))throw Error("missing_group");
 return {currency:p.currency,taxBasis:p.taxBasis,source:clean(p.source,300),documentRef:clean(p.documentRef,500),lines};
}
export function validatePeriodAction(b){if(!obj(b)||Object.keys(b).some(k=>!["objectId","month","action","expectedRevision","report","note"].includes(k))||typeof b.objectId!=="string"||!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(b.objectId)||!validMonth(b.month)||!["import","reconcile","approve"].includes(b.action)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||b.expectedRevision>=2147483647||(b.action!=="import"&&b.report!=null))throw Error("invalid_record");return {objectId:b.objectId,month:b.month,action:b.action,expectedRevision:b.expectedRevision,report:b.action==="import"?validateAccountingReport(b.report):null,note:clean(b.note,2000)};}
export function parseAccountingLines(text){
 if(typeof text!=="string"||text.length>80000)throw Error("invalid_report");
 const rows=text.replace(/^\uFEFF/,"").trim().split(/\r?\n/);if(rows[0]?.trim().toLowerCase()==="group;article;amount")rows.shift();
 return rows.filter(r=>r.trim()).map(row=>{const cols=row.split(";");if(cols.length!==3)throw Error("invalid_report");const [group,article,raw]=cols.map(v=>v.trim());const value=raw.replace(/\s/g,"").replace(",",".");if(!/^-?\d+(?:\.\d{1,2})?$/.test(value))throw Error("invalid_report");return {group,article,amount:Number(value)};});
}
export function comparison(report,op){
 const compatible=!!op&&op.currency===report?.currency&&op.taxBasis===report?.taxBasis;
 const complete=compatible&&op.days===op.expectedDays;
 return {compatible,complete,days:op?.days??0,expectedDays:op?.expectedDays??null,rows:COMPARABLE_KEYS.map(key=>{const book=report?.totals?.[key]??null,daily=op?.totals?.[key]??null,delta=complete&&typeof book==="number"&&typeof daily==="number"?Math.round((book-daily)*100)/100:null;return {key,book,daily,delta,relative:delta!==null&&book!==0?delta/Math.abs(book)*100:null};})};
}
// An accounting interval is never filled by estimates or unapproved reports.
export function summarizeApprovedPeriods(data,{objectId,start,end}){
 const result={finance:null,reason:"empty",days:0,records:0};
 if(!objectId||!validMonth(start)||!validMonth(end?.slice(0,8)+"01")||end!==monthEnd(end.slice(0,8)+"01"))return {...result,reason:"whole_months"};
 let months;try{months=monthList(start,end.slice(0,8)+"01");}catch{return {...result,reason:"whole_months"};}
 if(data?.objectId!==objectId||!data?.objects?.some(o=>o.id===objectId)||!Array.isArray(data.periods)||data.periods.length!==months.length||new Set(data.periods.map(p=>p.month)).size!==months.length||!months.every(m=>data.periods.some(p=>p.month===m)))return {...result,reason:"scope"};
 if(data.periods.some(p=>!p.approved))return {...result,reason:"not_approved"};
 const revisions=data.periods.map(p=>p.approved),first=revisions[0];
 if(!["RUB","USD","EUR","GBP"].includes(first.currency)||!["С НДС","Без НДС"].includes(first.taxBasis)||revisions.some(p=>p.currency!==first.currency||p.taxBasis!==first.taxBasis))return {...result,reason:"basis"};
 function sum(key){let total=0n;for(const p of revisions){const v=p.totals?.[key];if(typeof v!=="number"||!Number.isFinite(v)||!Number.isSafeInteger(Math.round(v*100)))return null;total+=BigInt(Math.round(v*100));}return total>BigInt(Number.MAX_SAFE_INTEGER)||total<BigInt(Number.MIN_SAFE_INTEGER)?null:Number(total)/100;}
 const totals=Object.fromEntries([...Object.keys(FINANCE_GROUPS),"operatingProfit","netProfit"].map(k=>[k,sum(k)]));
 const ratio=v=>v!==null&&totals.revenue>0?v/totals.revenue*100:null;
 return {...result,reason:"ok",records:months.length,days:months.reduce((n,m)=>n+Number(monthEnd(m).slice(-2)),0),pendingCorrections:data.periods.filter(p=>p.status!=="approved").length,finance:{...totals,source:"approved_accounting",objectId,period:{start,end},currency:first.currency,taxBasis:first.taxBasis,payroll:totals.labor,otherExpenses:totals.other,foodCost:ratio(totals.cost),laborCost:ratio(totals.labor)}};
}

/** Deterministic, comparable quarter/year totals; incomplete groups remain marked unavailable. */
export function approvedHistory(data,objectId){
 const months=[...(data?.periods||[])].sort((a,b)=>a.month.localeCompare(b.month));
 const rollup=(keys,span)=>[...new Set(months.map(p=>keys(p.month)))].map(start=>{
  const d=new Date(start);d.setUTCMonth(d.getUTCMonth()+span-1);
  const end=monthEnd(d.toISOString().slice(0,10)),periods=months.filter(p=>p.month>=start&&p.month<=end);
  const sum=summarizeApprovedPeriods({...data,periods},{objectId,start,end});
  const f=sum.finance;
  return {start,end,reason:sum.reason,approvedMonths:periods.filter(p=>p.approved).length,totals:f?Object.fromEntries([...COMPARABLE_KEYS,"netProfit"].map(k=>[k,f[k]])):null,currency:f?.currency??null,taxBasis:f?.taxBasis??null};
 });
 const keys=["revenue","cost","labor","rent","other","operatingProfit","netProfit"];
 return {months:months.map(p=>{const a=p.approved;return {month:p.month,status:p.status,revision:a?.revision??null,currency:a?.currency??null,taxBasis:a?.taxBasis??null,totals:a?Object.fromEntries(keys.map(k=>[k,a.totals[k]??null])):null,accuracy:a?comparison(a,a.operational):null};}),
 quarters:rollup(m=>m.slice(0,4)+"-"+String(1+3*Math.floor((Number(m.slice(5,7))-1)/3)).padStart(2,"0")+"-01",3),
 years:rollup(m=>m.slice(0,4)+"-01-01",12)};
}
export const FINANCE_RETENTION=Object.freeze({dailyYears:5,monthlyPnlYears:null,annualYears:null,accountingReportMinimumYears:5,correctionsYears:5,planFactYears:null,autoDelete:false});

// Preview only: plan is not persisted and is never substituted for missing actuals.
// Amounts are normalized signed amounts, not raw source values.
export function compareArticlePlanFact(plan,report){
 const actual=validateAccountingReport(report).lines;
 if(!Array.isArray(plan)||plan.length>200)throw Error("invalid_plan");
 const key=l=>l.group+":"+l.article.trim().toLowerCase();
 const p=new Map(),a=new Map(actual.map(l=>[key(l),l]));
 for(const l of plan){
  if(!obj(l)||!Object.hasOwn(FINANCE_GROUPS,l.group)||typeof l.amount!=="number"||!Number.isFinite(l.amount)||Math.abs(l.amount)>1e10||Number(l.amount.toFixed(2))!==l.amount)throw Error("invalid_plan");
  const article=clean(l.article,200),k=key({...l,article});if(p.has(k))throw Error("duplicate_article");p.set(k,{group:l.group,article,amount:l.amount});
 }
 return [...new Set([...a.keys(),...p.keys()])].map(k=>{
  const x=p.get(k),y=a.get(k),l=y||x,planned=x?.amount??null,fact=y?.amount??null;
  const income=["revenue","nonOperatingIncome"].includes(l.group);
  const variance=planned===null||fact===null?null:(((income?1:-1)*(Math.round(fact*100)-Math.round(planned*100)))/100 || 0);
  return {group:l.group,article:l.article,plan:planned,fact,variance,variancePct:variance===null||planned===0?null:variance/Math.abs(planned)*100};
 });
}
