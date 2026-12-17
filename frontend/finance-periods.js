import {parseCsv,guardXlsx} from "./finance-input.js";
// Shared accounting period contract. Amounts are in major currency units; expenses positive, credit/reversal negative.
export const FINANCE_GROUPS=Object.freeze({revenue:"Выручка",cost:"Себестоимость",labor:"ФОТ",rent:"Аренда",other:"Прочие операционные расходы (включая амортизацию)",nonOperatingIncome:"Внереализационные доходы",nonOperatingExpense:"Внереализационные расходы",incomeTax:"Налог на прибыль"});
export const ARTICLE_GROUPS=Object.freeze({...FINANCE_GROUPS,information:"Справочно / не включено"});
export const PERIOD_LABELS=Object.freeze({current:"Текущий месяц",waiting:"Ожидаем бухгалтерию",received:"Получен бухгалтерский отчёт",approved:"Утверждённые показатели"});
export const COMPARABLE_KEYS=["revenue","cost","labor","rent","other","operatingProfit"];
export const FINANCE_LABELS={...FINANCE_GROUPS,operatingProfit:"Операционная прибыль",netProfit:"Чистая прибыль"};
export const validMonth=v=>typeof v==="string"&&/^\d{4}-(0[1-9]|1[0-2])-01$/.test(v)&&v>="2000-01-01"&&v<="2100-12-01";
export function monthEnd(month){return new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);}
export function monthList(from,to){if(!validMonth(from)||!validMonth(to)||to<from)throw Error("invalid_filter");const result=[];let m=from;while(m<=to){if(result.length===120)throw Error("invalid_filter");result.push(m);const d=new Date(m);d.setUTCMonth(d.getUTCMonth()+1);m=d.toISOString().slice(0,10);}return result;}
export function moscowMonth(now=new Date()){const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit"}).formatToParts(now);return parts.find(x=>x.type==="year").value+"-"+parts.find(x=>x.type==="month").value+"-01";}
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const clean=(v,max)=>{if(typeof v!=="string"||!v.trim()||v.trim().length>max)throw Error("invalid_report");return v.trim();};
const validMoney=v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=1e10&&Number(v.toFixed(2))===v;
const validCode=v=>typeof v==="string"&&/^[A-Za-z0-9._-]{1,60}$/.test(v);
export function validateAccountingReport(p){
 if(!obj(p)||Object.keys(p).some(k=>!["currency","taxBasis","source","documentRef","lines"].includes(k))||!["RUB","USD","EUR","GBP"].includes(p.currency)||!["С НДС","Без НДС"].includes(p.taxBasis)||!Array.isArray(p.lines)||p.lines.length<8||p.lines.length>200)throw Error("invalid_report");
 const seen=new Set(),codes=new Set(),groups=new Set();
 const lines=p.lines.map(l=>{
  if(!obj(l)||Object.keys(l).some(k=>!["group","article","amount","planAmount","code","section","reason"].includes(k))||!Object.hasOwn(ARTICLE_GROUPS,l.group)||(!validMoney(l.amount)&&!(l.group==="information"&&l.amount===null))||("planAmount" in l&&l.planAmount!==null&&!validMoney(l.planAmount)))throw Error("invalid_report");
  const article=clean(l.article,200),key=l.group+":"+article.toLowerCase();if(seen.has(key))throw Error("duplicate_article");seen.add(key);groups.add(l.group);
  const out={group:l.group,article,amount:l.amount};
  if("planAmount" in l)out.planAmount=l.planAmount;
  if("code" in l){if(!validCode(l.code)||codes.has(l.code))throw Error("duplicate_article");codes.add(l.code);out.code=l.code;
   const catalog=ARTICLE_CATALOG.find(x=>x.code===l.code);
   if(catalog?.group==="information"&&l.group!=="information")throw Error("invalid_report");
   if(catalog?.sign===-1&&l.group!=="information"&&(l.amount>0||l.planAmount>0))throw Error("invalid_report");}
  if("section" in l)out.section=clean(l.section,160);
  if(l.group==="information")out.reason=clean(l.reason,300);
  else if("reason" in l)throw Error("invalid_report");
  return out;
 });
 if(Object.keys(FINANCE_GROUPS).some(g=>!groups.has(g)))throw Error("missing_group");
 // Do not count the legacy utility aggregate together with detailed utilities.
 for(const field of ["amount","planAmount"]){const active=lines.filter(l=>l.group!=="information"&&typeof l[field]==="number"&&l[field]!==0).map(l=>l.code);
 if(active.includes("conditional.004")&&active.some(x=>["conditional.001","conditional.002","conditional.003"].includes(x)))throw Error("duplicate_utilities");}
 return {currency:p.currency,taxBasis:p.taxBasis,source:clean(p.source,300),documentRef:clean(p.documentRef,500),lines};
}
export function validatePeriodAction(b){if(!obj(b)||Object.keys(b).some(k=>!["objectId","month","action","expectedRevision","report","note"].includes(k))||typeof b.objectId!=="string"||!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(b.objectId)||!validMonth(b.month)||!["import","reconcile","approve"].includes(b.action)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||b.expectedRevision>=2147483647||(b.action!=="import"&&b.report!=null))throw Error("invalid_record");return {objectId:b.objectId,month:b.month,action:b.action,expectedRevision:b.expectedRevision,report:b.action==="import"?validateAccountingReport(b.report):null,note:clean(b.note,2000)};}
const CSV_HEADER="group;article;amount;plan;code;section;reason";
const parseMoney=(value,nullable=false)=>{const v=String(value??"").trim().replace(/\s/g,"").replace(",",".");if(!v&&nullable)return null;if(!/^-?\d+(?:\.\d{1,2})?$/.test(v)||!validMoney(Number(v)))throw Error("invalid_report");return Number(v)||0;};
export function parseAccountingLines(text){
 if(typeof text!=="string"||text.length>80000||!text.trim())throw Error("invalid_report");
 const cleanText=text.replace(/^\uFEFF/,"").trim(),header=cleanText.split(/\r?\n/,1)[0].trim();
 const extended=header.toLowerCase()===CSV_HEADER,legacy=header.toLowerCase()==="group;article;amount";
 const rows=parseCsv(extended||legacy?cleanText:"group;article;amount\n"+cleanText);
 return rows.map(r=>{const group=String(r.group??"").trim(),article=String(r.article??"").trim();const out={group,article,amount:parseMoney(r.amount,group==="information")};
 if(extended){out.planAmount=parseMoney(r.plan,true);if(r.code?.trim())out.code=r.code.trim();if(r.section?.trim())out.section=r.section.trim();if(r.reason?.trim())out.reason=r.reason.trim();}
 return out;});
}
export function reportTotals(report,field="amount"){
 const t={};for(const k of Object.keys(FINANCE_GROUPS)){const rows=report.lines.filter(l=>l.group===k);t[k]=rows.length&&rows.every(l=>validMoney(l[field]))?rows.reduce((n,l)=>n+Math.round(l[field]*100),0):null;}
 const operating=["revenue","cost","labor","rent","other"];t.operatingProfit=operating.every(k=>t[k]!==null)?t.revenue-t.cost-t.labor-t.rent-t.other:null;
 t.netProfit=["operatingProfit","nonOperatingIncome","nonOperatingExpense","incomeTax"].every(k=>t[k]!==null)?t.operatingProfit+t.nonOperatingIncome-t.nonOperatingExpense-t.incomeTax:null;
 return Object.fromEntries(Object.entries(t).map(([k,v])=>[k,v===null?null:v/100]));
}
export function variance(group,plan,fact){return typeof plan==="number"&&typeof fact==="number"?((["revenue","nonOperatingIncome","operatingProfit","netProfit"].includes(group)?1:-1)*(Math.round(fact*100)-Math.round(plan*100))/100||0):null;}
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
  const keysToSum=[...COMPARABLE_KEYS,"netProfit"],plan=f?Object.fromEntries(keysToSum.map(k=>{const values=periods.map(p=>p.approved?.totals?.planTotals?.[k]);return [k,values.every(v=>typeof v==="number"&&Number.isSafeInteger(Math.round(v*100)))?values.reduce((n,v)=>n+Math.round(v*100),0)/100:null];})):null;
  return {start,end,plan,reason:sum.reason,approvedMonths:periods.filter(p=>p.approved).length,totals:f?Object.fromEntries([...COMPARABLE_KEYS,"netProfit"].map(k=>[k,f[k]])):null,currency:f?.currency??null,taxBasis:f?.taxBasis??null};
 });
 const keys=["revenue","cost","labor","rent","other","operatingProfit","netProfit"];
 return {months:months.map(p=>{const a=p.approved;return {month:p.month,status:p.status,revision:a?.revision??null,currency:a?.currency??null,taxBasis:a?.taxBasis??null,totals:a?Object.fromEntries(keys.map(k=>[k,a.totals[k]??null])):null,plan:a?.totals?.planTotals?Object.fromEntries(keys.map(k=>[k,a.totals.planTotals[k]??null])):null,accuracy:a?comparison(a,a.operational):null};}),
 quarters:rollup(m=>m.slice(0,4)+"-"+String(1+3*Math.floor((Number(m.slice(5,7))-1)/3)).padStart(2,"0")+"-01",3),
 years:rollup(m=>m.slice(0,4)+"-01-01",12)};
}
export const FINANCE_RETENTION=Object.freeze({dailyYears:5,monthlyPnlYears:null,annualYears:null,accountingReportMinimumYears:5,correctionsYears:5,planFactYears:null,autoDelete:false});

// Preview only: plan is not persisted and is never substituted for missing actuals.
// Amounts are normalized signed amounts, not raw source values.
export function compareArticlePlanFact(plan,report){
 const actual=validateAccountingReport(report).lines.filter(l=>l.group!=="information");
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

// Generic reference dictionary v1: labels only; no restaurant IDs or source figures. Codes are immutable.
export const ARTICLE_CATALOG=Object.freeze([["revenue.001","Выручка","Выручка","Выручка кухня","revenue",1,""],["revenue.002","Выручка","Выручка","Выручка бар","revenue",1,""],["revenue.003","Выручка","Выручка","Выручка банкетов и мероприятий","revenue",1,""],["revenue.004","Выручка","Выручка","Доход прочий","revenue",1,""],["revenue.005","Выручка","Выручка","Доход от кальяна","revenue",1,""],["revenue.006","Выручка","Выручка","Доход от доставки","revenue",1,""],["revenue.007","Выручка","Выручка","Доход от сервисного сбора","revenue",1,""],["cost.001","Себестоимость","Себестоимость — кухня","Себестоимость реализации — кухня","cost",1,""],["cost.002","Себестоимость","Себестоимость — кухня","Брак кухни","cost",1,""],["cost.003","Себестоимость","Себестоимость — кухня","Списание готовой продукции — кухня","cost",1,""],["cost.004","Себестоимость","Себестоимость — кухня","Бракераж — кухня","cost",1,""],["cost.005","Себестоимость","Себестоимость — кухня","Представительские расходы кухни","cost",1,""],["cost.006","Себестоимость","Себестоимость — кухня","Отработка кухни","cost",1,""],["cost.007","Себестоимость","Себестоимость — кухня","Эксперименты, акции и реклама — кухня","cost",1,""],["cost.008","Себестоимость","Себестоимость — кухня","Комплименты — кухня","cost",1,""],["cost.009","Себестоимость","Себестоимость — кухня","Питание персонала — кухня","cost",1,""],["cost.010","Себестоимость","Себестоимость — кухня","Сервировка столов — кухня","cost",1,""],["cost.011","Себестоимость","Себестоимость — кухня","Порча и списания — кухня","cost",1,""],["cost.012","Себестоимость","Себестоимость — кухня","Излишки инвентаризации — кухня","cost",-1,""],["cost.013","Себестоимость","Себестоимость — кухня","Недостача инвентаризации — кухня","cost",1,""],["cost.014","Себестоимость","Себестоимость — бар","Себестоимость реализации — бар","cost",1,""],["cost.015","Себестоимость","Себестоимость — бар","Брак бара","cost",1,""],["cost.016","Себестоимость","Себестоимость — бар","Списание готовой продукции — бар","cost",1,""],["cost.017","Себестоимость","Себестоимость — бар","Отработка бара","cost",1,""],["cost.018","Себестоимость","Себестоимость — бар","Комплименты — бар","cost",1,""],["cost.019","Себестоимость","Себестоимость — бар","Слив пива","cost",1,""],["cost.020","Себестоимость","Себестоимость — бар","Помол кофе","cost",1,""],["cost.021","Себестоимость","Себестоимость — бар","Брак товарный","cost",1,""],["cost.022","Себестоимость","Себестоимость — бар","Слив фритюра / масла","cost",1,""],["cost.023","Себестоимость","Себестоимость — бар","Порча и списания — бар","cost",1,""],["cost.024","Себестоимость","Себестоимость — бар","Излишки инвентаризации — бар","cost",-1,""],["cost.025","Себестоимость","Себестоимость — бар","Недостача инвентаризации — бар","cost",1,""],["labor.001","Персонал и ФОТ","Персонал","Оклад кухня","labor",1,""],["labor.002","Персонал и ФОТ","Персонал","Оклад бар","labor",1,""],["labor.003","Персонал и ФОТ","Персонал","Оклад зал","labor",1,""],["labor.004","Персонал и ФОТ","Персонал","Технический персонал — оклад","labor",1,""],["labor.005","Персонал и ФОТ","Персонал","Администрация — оклад","labor",1,""],["labor.006","Персонал и ФОТ","Персонал","Администрация — бонус","labor",1,""],["labor.007","Персонал и ФОТ","Персонал","Привлечённый персонал","labor",1,""],["labor.008","Персонал и ФОТ","Персонал","Премии и бонусы","labor",1,""],["labor.009","Персонал и ФОТ","Персонал","Дополнительные выплаты","labor",1,""],["labor.010","Персонал и ФОТ","Персонал","Расчёт при увольнении","labor",1,""],["labor.011","Персонал и ФОТ","Персонал","Оплата отпусков","labor",1,""],["labor.012","Персонал и ФОТ","Персонал","Оплата больничных","labor",1,""],["labor.013","Персонал и ФОТ","Персонал","Оплата привлечённых сотрудников","labor",1,""],["labor.014","Персонал и ФОТ","Налоги ФОТ","НДФЛ и удержания (справочно; не расход)","information",1,"Справочно: удержание из начисленной зарплаты"],["labor.015","Персонал и ФОТ","Налоги ФОТ","Страховые взносы с ФОТ","labor",1,""],["labor.016","Персонал и ФОТ","Содержание персонала","Питание персонала","labor",1,""],["labor.017","Персонал и ФОТ","Содержание персонала","Проживание персонала","labor",1,""],["labor.018","Персонал и ФОТ","Содержание персонала","Развоз / такси персонала","labor",1,""],["labor.019","Персонал и ФОТ","Содержание персонала","Медосмотр и медицинское обслуживание","labor",1,""],["labor.020","Персонал и ФОТ","Содержание персонала","Обучение персонала","labor",1,""],["labor.021","Персонал и ФОТ","Содержание персонала","Подбор персонала","labor",1,""],["labor.022","Персонал и ФОТ","Содержание персонала","Кадровое делопроизводство","labor",1,""],["labor.023","Персонал и ФОТ","Содержание персонала","Корпоративная культура","labor",1,""],["labor.024","Персонал и ФОТ","Содержание персонала","Униформа и спецодежда","labor",1,""],["controlled.001","Контролируемые расходы","Приобретение ТМЦ и ремонт","Ремонт и ТО производственного оборудования","other",1,""],["controlled.002","Контролируемые расходы","Приобретение ТМЦ и ремонт","Ремонт мебели и интерьера","other",1,""],["controlled.003","Контролируемые расходы","Приобретение ТМЦ и ремонт","Ремонт вентиляции и кондиционирования","other",1,""],["controlled.004","Контролируемые расходы","Приобретение ТМЦ и ремонт","Ремонт сантехники и электрики","other",1,""],["controlled.005","Контролируемые расходы","Приобретение ТМЦ и ремонт","Материалы для ремонта","other",1,""],["controlled.006","Контролируемые расходы","Приобретение ТМЦ и ремонт","Кухонный инвентарь","other",1,""],["controlled.007","Контролируемые расходы","Приобретение ТМЦ и ремонт","Посуда и стекло","other",1,""],["controlled.008","Контролируемые расходы","Приобретение ТМЦ и ремонт","Оборудование","",1,""],["controlled.009","Контролируемые расходы","Приобретение ТМЦ и ремонт","Оргтехника и офисное оборудование","",1,""],["controlled.010","Контролируемые расходы","Приобретение ТМЦ и ремонт","ККМ и кассовое оборудование","",1,""],["controlled.011","Контролируемые расходы","Хозяйственные расходы","Моющие и дезинфицирующие средства","other",1,""],["controlled.012","Контролируемые расходы","Хозяйственные расходы","Одноразовая посуда и упаковка","other",1,""],["controlled.013","Контролируемые расходы","Хозяйственные расходы","Технические материалы","other",1,""],["controlled.014","Контролируемые расходы","Хозяйственные расходы","Хозтовары и канцтовары","other",1,""],["controlled.015","Контролируемые расходы","Хозяйственные расходы","Термолента и кассовые расходники","other",1,""],["controlled.016","Контролируемые расходы","Хозяйственные расходы","Бланки и печатные формы","other",1,""],["controlled.017","Контролируемые расходы","Хозяйственные расходы","Аптечка и средства первой помощи","other",1,""],["controlled.018","Контролируемые расходы","Хозяйственные расходы","Клининг","other",1,""],["controlled.019","Контролируемые расходы","Хозяйственные расходы","Дезинсекция и дератизация","other",1,""],["controlled.020","Контролируемые расходы","Хозяйственные расходы","Вывоз мусора и снега","other",1,""],["controlled.021","Контролируемые расходы","Хозяйственные расходы","Списание и недостача хозяйственных ТМЦ","other",1,""],["controlled.022","Контролируемые расходы","Коммерческие расходы","Роялти и авторские права","other",1,""],["controlled.023","Контролируемые расходы","Коммерческие расходы","Подарки гостям и комплименты","other",1,""],["controlled.024","Контролируемые расходы","Коммерческие расходы","Представительские расходы","other",1,""],["controlled.025","Контролируемые расходы","Коммерческие расходы","Полиграфия и печать меню","other",1,""],["controlled.026","Контролируемые расходы","Коммерческие расходы","Реклама и продвижение","other",1,""],["controlled.027","Контролируемые расходы","Коммерческие расходы","Интернет-продвижение","other",1,""],["controlled.028","Контролируемые расходы","Коммерческие расходы","Комиссия агрегаторов и агентов","other",1,""],["controlled.029","Контролируемые расходы","Коммерческие расходы","Доставка и логистика заказов","other",1,""],["controlled.030","Контролируемые расходы","Коммерческие расходы","Услуги SMM и ведение соцсетей","other",1,""],["controlled.031","Контролируемые расходы","Коммерческие расходы","Услуги дизайнера и фотографа","other",1,""],["controlled.032","Контролируемые расходы","Коммерческие расходы","Маркетинговые исследования","other",1,""],["controlled.033","Контролируемые расходы","Коммерческие расходы","Мероприятия и шоу-программа","other",1,""],["controlled.034","Контролируемые расходы","Коммерческие расходы","Декор и оформление зала","other",1,""],["controlled.035","Контролируемые расходы","Коммерческие расходы","Сертификаты и подарочные карты — расходы","other",1,""],["conditional.001","Условно контролируемые расходы","Коммунальные расходы","Электроэнергия","other",1,""],["conditional.002","Условно контролируемые расходы","Коммунальные расходы","Газ и отопление","other",1,""],["conditional.003","Условно контролируемые расходы","Коммунальные расходы","Водоснабжение и канализация","other",1,""],["conditional.004","Условно контролируемые расходы","Коммунальные расходы","Коммунальные расходы — агрегировано (старый P&L)","other",1,""],["conditional.005","Условно контролируемые расходы","Административные расходы","Страхование имущества","other",1,""],["conditional.006","Условно контролируемые расходы","Административные расходы","Пультовая и физическая охрана","other",1,""],["conditional.007","Условно контролируемые расходы","Административные расходы","Противопожарная безопасность","other",1,""],["conditional.008","Условно контролируемые расходы","Административные расходы","Видеонаблюдение и контроль доступа","other",1,""],["conditional.009","Условно контролируемые расходы","Административные расходы","Охрана труда","other",1,""],["conditional.010","Условно контролируемые расходы","Административные расходы","Транспорт и аренда автомобиля","other",1,""],["conditional.011","Условно контролируемые расходы","Административные расходы","ТО кассового оборудования","other",1,""],["conditional.012","Условно контролируемые расходы","Административные расходы","Программное обеспечение и ИТ","other",1,""],["conditional.013","Условно контролируемые расходы","Административные расходы","Интернет и связь","other",1,""],["conditional.014","Условно контролируемые расходы","Административные расходы","Аренда квартиры сотрудникам","",1,""],["conditional.015","Условно контролируемые расходы","Административные расходы","Командировки","other",1,""],["conditional.016","Условно контролируемые расходы","Административные расходы","Санобработка и СЭС","other",1,""],["conditional.017","Условно контролируемые расходы","Административные расходы","Вывоз мусора, жироуловители и канализация","other",1,""],["conditional.018","Условно контролируемые расходы","Административные расходы","Юридические услуги","other",1,""],["conditional.019","Условно контролируемые расходы","Административные расходы","Консалтинговые услуги","other",1,""],["conditional.020","Условно контролируемые расходы","Административные расходы","Лицензии и разрешения","other",1,""],["conditional.021","Условно контролируемые расходы","Административные расходы","Банковское обслуживание","other",1,""],["conditional.022","Условно контролируемые расходы","Административные расходы","Почтовые расходы","other",1,""],["fixed.001","Неконтролируемые расходы","Аренда помещений","Аренда основная","rent",1,""],["fixed.002","Неконтролируемые расходы","Аренда помещений","Субаренда и прочая аренда","rent",1,""],["fixed.003","Неконтролируемые расходы","Аренда помещений","Эксплуатационные платежи","",1,""],["fixed.004","Неконтролируемые расходы","Аренда помещений","Капитальный ремонт и улучшения","",1,""],["fixed.005","Неконтролируемые расходы","Налоги","УСН / патент / налог от деятельности","",1,""],["fixed.006","Неконтролируемые расходы","Налоги","Фиксированные налоговые платежи","",1,""],["fixed.007","Неконтролируемые расходы","Налоги","Налоги и взносы с ФОТ — корректировка","",1,""],["fixed.008","Неконтролируемые расходы","Налоги","Штрафы и пени","",1,""],["fixed.009","Неконтролируемые расходы","Финансовые расходы","Банковские проценты и кредитные комиссии","nonOperatingExpense",1,""],["fixed.010","Неконтролируемые расходы","Финансовые расходы","Прочие финансовые расходы","nonOperatingExpense",1,""]].map(([code,section,subgroup,article,group,sign,reason])=>Object.freeze({code,section,subgroup,article,group,sign,reason})));
const sourceSections=Object.freeze({"ВЫРУЧКА":"Выручка","FOOD COST — СЕБЕСТОИМОСТЬ":"Себестоимость","LABOR COST — ПЕРСОНАЛ":"Персонал и ФОТ","КОНТРОЛИРУЕМЫЕ ОПЕРАЦИОННЫЕ РАСХОДЫ":"Контролируемые расходы","УСЛОВНО-КОНТРОЛИРУЕМЫЕ РАСХОДЫ":"Условно контролируемые расходы","НЕКОНТРОЛИРУЕМЫЕ РАСХОДЫ":"Неконтролируемые расходы"});
const genericLabel=v=>String(v??"").trim().replace(/ \(ФАРШ\)| \(АЗИЯ\)/gi,"").replace(/ — ФАРШ/gi," — кухня").replace(/ — АЗИЯ/gi," — бар");
const labelKey=v=>genericLabel(v).normalize("NFC").toLowerCase();
const csvCell=v=>{const x=String(v??"");return /[;"\r\n]/.test(x)?'"'+x.replace(/"/g,'""')+'"':x;};
export function makeArticleDraft(rows){return [CSV_HEADER,...rows.map(r=>[r.group,r.article,r.amount,r.planAmount,r.code,r.section,r.reason].map(csvCell).join(";"))].join("\n");}
// Exact source mapping. Unknown classifications and missing/uncertain amounts remain blank.
export function reviewStenRows(rows,{month,currency}){
 if(!validMonth(month)||!["RUB","USD","EUR","GBP"].includes(currency)||!Array.isArray(rows)||rows.length>5000)throw Error("invalid_workbook");
 const relevant=rows.filter(r=>String(r.period??"").trim()===month.slice(0,7));
 if(!relevant.length||new Set(relevant.map(r=>String(r.restaurant_code??"").trim())).size!==1||!String(relevant[0].restaurant_code??"").trim())throw Error("invalid_scope");
 const scope=String(relevant[0].restaurant_code).trim();if(scope.length>120||relevant.some(r=>String(r.schema_version)!=="1.0"||String(r.unit).trim()!==currency))throw Error("invalid_basis");
 const details=relevant.filter(r=>r.metric_code==="ARTICLE");if(!details.length||details.length>190)throw Error("invalid_workbook");
 const seen=new Set(),draft=[];let missing=0,unmapped=0,uncertainZeros=0;
 const read=(raw,formula)=>{if(typeof raw!=="number"||!Number.isFinite(raw)||Math.abs(raw)>1e10)return null;if(raw===0&&formula){uncertainZeros++;return null;}return Number(raw.toFixed(2))||0;};
 for(const row of details){
  const article=clean(row.article_name,200),section=sourceSections[row.section_code]||String(row.section_code??"").trim(),key=section+":"+labelKey(article);
  if(seen.has(key))throw Error("duplicate_article");seen.add(key);
  const c=ARTICLE_CATALOG.find(x=>x.section===section&&labelKey(x.article)===labelKey(article));
  let group=c?.group||"",amount=read(row.fact_amount,row.factFormula),planAmount=read(row.plan_amount,row.planFormula);
  // Source export is already signed. Never flip a surplus twice; unexpected signs need review.
  if(c?.sign===-1&&amount!==null&&amount>0){amount=null;}
  if(c?.sign===-1&&planAmount!==null&&planAmount>0){planAmount=null;}
  if(!group)unmapped++;if(amount===null&&group!=="information")missing++;
  draft.push({group,article,amount,planAmount,code:c?.code||"",section:section.slice(0,160),reason:c?.reason||""});
 }
 return {scope,currency,rows:draft,missing,unmapped,uncertainZeros,ignored:relevant.length-details.length,lines:makeArticleDraft(draft)};
}
export async function readStenWorkbook(file,{month,currency,ExcelJS}){
 if(!file||file.size>10000000||!ExcelJS||!/\.xlsx$/i.test(file.name))throw Error("invalid_workbook");
 const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await guardXlsx(await file.arrayBuffer(),{allowDescriptors:true}));const ws=workbook.getWorksheet("STEN_Export");
 if(!ws||ws.rowCount>5004||ws.columnCount>40)throw Error("invalid_workbook");
 const header=Array.from({length:ws.columnCount},(_,i)=>String(ws.getRow(4).getCell(i+1).value??"").trim());
 const fields=["schema_version","restaurant_code","period","metric_code","section_code","article_name","plan_amount","fact_amount","unit"];
 if(fields.some(k=>header.indexOf(k)<0||header.indexOf(k)!==header.lastIndexOf(k)))throw Error("invalid_workbook");
 const rows=[];for(let i=5;i<=ws.rowCount;i++){const row=ws.getRow(i),record={};for(const k of fields){const v=row.getCell(header.indexOf(k)+1).value;
 const formula=v&&typeof v==="object"&&("formula" in v||"sharedFormula" in v);record[k]=formula?(v.result??null):v;
 if(k==="fact_amount")record.factFormula=!!formula;if(k==="plan_amount")record.planFormula=!!formula;}
 if(record.metric_code!=null)rows.push(record);}
 return reviewStenRows(rows,{month,currency});
}
