import {validateMarketingPlan,journalStatus,evaluateCampaign} from "../src/integrations/loyalty/marketing-planner.js";
// Shared, deterministic workspace contracts; no network or browser state.
const choice=(key,label,options)=>({key,label,type:"choice",options});
const number=(key,label,max=1e12,integer=false)=>({key,label,type:"number",max,integer});
const note=(key,label,max=1000)=>({key,label,type:"text",max});
export const BUSINESS_MODULES=Object.freeze({
 operations:{label:"Операционное управление",description:"Журнал смен, отклонений и корректирующих мероприятий.",record:"операционную запись",fields:[choice("category","Категория",["Открытие смены","Закрытие смены","Сервис","Кухня","Оборудование","Санитария","Инцидент"]),choice("priority","Приоритет",["Обычный","Высокий","Критический"]),note("department","Ответственное подразделение",100),note("action","Действие и результат")]},
 people:{label:"Персонал",description:"План и факт обеспеченности смен. Только агрегированные показатели, без кадровых персональных данных.",record:"план смены",fields:[note("department","Подразделение",100),number("plannedStaff","Сотрудников по плану",10000,true),number("actualStaff","Сотрудников по факту",10000,true),number("plannedHours","Часы по плану",100000),number("actualHours","Часы по факту",100000),note("action","Корректирующие действия")]},
 marketing:{label:"Маркетинг и репутация",description:"Учёт кампаний и обращений гостей без личных данных. Выручка — только подтверждённая связь с рекламой.",record:"кампанию или обращение",fields:[choice("category","Тип",["Кампания","Репутация","Обратная связь"]),note("channel","Канал / источник",100),choice("currency","Валюта",["RUB","USD","EUR","GBP"]),number("spend","Расходы"),number("revenue","Выручка от рекламы"),number("visits","Посещения от рекламы",1e8,true),note("action","Результат / реакция")]},
 audits:{label:"Аудиты и стандарты",description:"Регистрация проверок, соответствия стандартам и корректирующих действий.",record:"проверку",fields:[choice("category","Тип проверки",["Сервис","Кухня","Санитария","Охрана труда","Пожарная безопасность","Документы","Прочее"]),number("checks","Проверено пунктов",10000,true),number("passed","Соответствует",10000,true),choice("severity","Максимальный риск",["Нет","Низкий","Средний","Высокий","Критический"]),note("action","Нарушения и корректирующие меры")]},
 communications:{label:"Рабочие коммуникации",description:"Внутренний журнал передачи смен и управленческих сообщений. Запись не отправляется во внешние мессенджеры.",record:"сообщение",fields:[choice("category","Тип",["Передача смены","Объявление","Поручение","Отчёт","Эскалация"]),note("department","Подразделение / аудитория",100),note("message","Текст сообщения",2000)]},
 finance:{label:"Финансовый журнал",description:"Ручные подтверждённые показатели объекта за день. Не смешиваются с отчётами iiko автоматически.",record:"финансовую запись",fields:[choice("currency","Валюта",["RUB","USD","EUR","GBP"]),choice("taxBasis","Учёт НДС",["С НДС","Без НДС"]),number("revenue","Выручка"),number("cost","Себестоимость"),number("labor","ФОТ"),number("rent","Аренда"),number("other","Прочие расходы"),note("source","Источник / основание",160)]},
 guests:{label:"Гостевой журнал",description:"Подтверждённые агрегаты за день по объекту. Не сохраняются имена, телефоны или идентификаторы гостей.",record:"гостевую запись",fields:[choice("currency","Валюта",["RUB","USD","EUR","GBP"]),number("visits","Посещения",1e8,true),number("guests","Уникальные гости за день",1e8,true),number("repeatGuests","Повторные гости за день",1e8,true),number("revenue","Выручка"),note("source","Источник / основание",160)]}
});
export const BUSINESS_STATUSES=Object.freeze({open:"Открыто",in_progress:"В работе",done:"Завершено",archived:"Архив"});
export const validBusinessDate=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&v>="2000-01-01"&&v<="2100-12-31"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export const validBusinessId=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
export function validateBusinessRecord(module,b){
 if(!Object.hasOwn(BUSINESS_MODULES,module)||!b||typeof b!=="object"||Array.isArray(b))throw Error("invalid_record");
 if(Object.keys(b).some(k=>!["id","objectId","title","workDate","status","payload","revision"].includes(k)))throw Error("invalid_record");
 if(!validBusinessId(b.objectId)||!validBusinessDate(b.workDate)||typeof b.title!=="string"||!b.title.trim()||b.title.trim().length>160||!Object.hasOwn(BUSINESS_STATUSES,b.status)||!Number.isInteger(b.revision)||b.revision<0||b.revision>=2147483647||(b.revision===0?b.id!=null:!validBusinessId(b.id)))throw Error("invalid_record");
 const p=b.payload;if(!p||typeof p!=="object"||Array.isArray(p))throw Error("invalid_payload");
 const fields=BUSINESS_MODULES[module].fields;
 if(Object.keys(p).some(k=>!fields.some(f=>f.key===k)&&!(module==="marketing"&&k==="plan")))throw Error("invalid_payload");
 const payload={};
 for(const f of fields){
 const v=p[f.key];
 if(f.type==="number"){
 if(v===null||v===undefined){payload[f.key]=null;continue;}
 if(typeof v!=="number"||!Number.isFinite(v)||v<0||v>f.max||(f.integer&&!Number.isInteger(v)))throw Error("invalid_number");
 payload[f.key]=v;
 }else if(f.type==="choice"){
 if(!f.options.includes(v))throw Error("invalid_choice");
 payload[f.key]=v;
 }else{
 if(typeof v!=="string"||v.length>f.max)throw Error("invalid_text");
 payload[f.key]=v.trim();
 }}
 if(module==="marketing"&&p.plan!=null){
  payload.plan=validateMarketingPlan(p.plan);
  if(payload.category!=="Кампания"||b.workDate!==payload.plan.start||b.status!==journalStatus(payload.plan.state)||payload.channel!==payload.plan.channel)throw Error("invalid_marketing_state");
  const result=payload.plan.result?evaluateCampaign(payload.plan.result):null;
  // Journal facts must never come from the forecast.
  payload.spend=result?.input.spend??null;payload.revenue=result?.attributedRevenue??null;payload.visits=result?.input.visitedTest??null;
  payload.action="Ручной план. Отправка не подтверждена.";
 }
 const lte=(a,b)=>a===null||b===null||a<=b;
 if(module==="audits"&&!lte(payload.passed,payload.checks)||module==="guests"&&(!lte(payload.repeatGuests,payload.guests)||!lte(payload.guests,payload.visits)))throw Error("inconsistent_counts");
 if(["finance","guests"].includes(module)&&!payload.source)throw Error("source_required");
 if(module==="communications"&&!payload.message)throw Error("message_required");
 return {id:b.id??null,objectId:b.objectId,title:b.title.trim(),workDate:b.workDate,status:b.status,payload,revision:b.revision};
}
export function businessMetrics(module,p={}){
 const n=v=>typeof v==="number"&&Number.isFinite(v)?v:null,sub=(a,b)=>n(a)!==null&&n(b)!==null?a-b:null,pct=(a,b)=>n(a)!==null&&n(b)!==null&&b>0?a/b*100:null;
 if(module==="people")return [["Отклонение по численности",sub(p.actualStaff,p.plannedStaff),"чел."],["Отклонение по часам",sub(p.actualHours,p.plannedHours),"ч"]];
 if(module==="marketing")return [["Выручка на расходы на рекламу",pct(p.revenue,p.spend),"%"],["Расходы на посещение",n(p.spend)!==null&&n(p.visits)>0?p.spend/p.visits:null,p.currency]];
 if(module==="audits")return [["Соответствие",pct(p.passed,p.checks),"%"],["Несоответствия",sub(p.checks,p.passed),""]];
 if(module==="finance"){const complete=["revenue","cost","labor","rent","other"].every(k=>n(p[k])!==null);const profit=complete?p.revenue-p.cost-p.labor-p.rent-p.other:null;return [["Доля себестоимости",pct(p.cost,p.revenue),"%"],["Доля оплаты труда",pct(p.labor,p.revenue),"%"],["Доля основных затрат",n(p.cost)!==null&&n(p.labor)!==null?pct(p.cost+p.labor,p.revenue):null,"%"],["Операционная прибыль (по введённым статьям)",profit,p.currency],["Рентабельность",pct(profit,p.revenue),"%"]];}
 if(module==="guests")return [["Повторные гости",pct(p.repeatGuests,p.guests),"%"],["Средняя выручка на посещение",n(p.revenue)!==null&&n(p.visits)>0?p.revenue/p.visits:null,p.currency]];
 return [];
}
