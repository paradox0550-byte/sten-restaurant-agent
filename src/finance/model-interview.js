import { calculateHospitalityProjectModel } from "./investment-model.js";

const FIELD_DEFS = [
  ["project.name","Как называется проект и в каком городе он будет работать?","string"],
  ["project.format","Какой формат: ресторан, кафе, бар, кофейня, фуд-холл, отельный ресторан или другой?","string"],
  ["project.country","В какой стране и юрисдикции регистрируется бизнес?","string"],
  ["project.currency","В какой валюте строим модель? Используем код ISO, например RUB или EUR.","currency"],
  ["project.taxBasis","Цены и расходы указываем с НДС или без НДС? Какой режим налогообложения?","string"],
  ["timeline.openingDate","Когда планируется открытие? Укажите дату YYYY-MM-DD.","date"],
  ["timeline.horizonMonths","На сколько месяцев строим прогноз?","positiveInteger"],
  ["operations.operatingDaysPerMonth","Сколько дней в месяц заведение будет работать?","positiveNumber"],
  ["operations.capacity","Какая операционная вместимость: посадочные места, номера или иная единица? Укажите число и единицу.","capacity"],
  ["revenue.monthlyRevenueAtStabilization","Какая плановая месячная выручка после выхода на стабильную работу? Если неизвестна, скажите — рассчитаем через загрузку и средний чек.","positiveNumber"],
  ["revenue.averageCheck","Какой средний чек в валюте модели?","positiveNumber"],
  ["revenue.checksPerDay","Сколько чеков в день ожидается в среднем при стабильной работе?","positiveNumber"],
  ["costs.foodCostRate","Какова плановая себестоимость продуктов и напитков в % от соответствующей выручки?","percent"],
  ["costs.payrollMonthly","Какой плановый ФОТ в месяц с налогами и взносами?","nonNegativeNumber"],
  ["costs.otherVariableRate","Какие прочие переменные расходы в % от выручки?","percent"],
  ["costs.undistributedRate","Каковы прочие операционные расходы, зависящие от выручки (эквайринг, комиссии, расходные материалы), в %?","percent"],
  ["costs.fixedMonthly","Каковы постоянные ежемесячные расходы без ФОТ и себестоимости?","nonNegativeNumber"],
  ["costs.otherOperatingMonthly","Каковы прочие ежемесячные операционные расходы, не включённые в постоянные расходы? Если отсутствуют, подтвердите 0.","nonNegativeNumber"],
  ["investment.capexTotal","Каков общий первоначальный CAPEX? Если сумма пока неизвестна, можно загрузить смету позже.","nonNegativeNumber"],
  ["investment.workingCapital","Какой стартовый оборотный капитал требуется?","nonNegativeNumber"],
  ["investment.depreciationMonthly","Какова ежемесячная амортизация основных средств? Если расчёта пока нет, укажите, что нужна смета активов и сроки полезного использования.","nonNegativeNumber"],
  ["investment.maintenanceCapexMonthly","Какой ежемесячный резерв на поддерживающий CAPEX? Если неизвестно, отметим пробел и не будем считать нулём.","nonNegativeNumber"],
  ["tax.revenueIncludesVat","Средний чек и плановая выручка указаны с НДС?","boolean"],
  ["tax.vatRate","Какая ставка НДС применяется к выручке и можно ли возмещать входящий НДС? Укажите ставку в процентах.","percent"],
  ["tax.profitTaxRate","Какая ставка налога на прибыль/доход применяется? Укажите долю или процент и режим.","percent"],
  ["valuation.discountRate","Какую ставку дисконтирования или стоимость капитала используем? Если нет — сначала определим метод и источник ставки.","percent"],
  ["financing.hasDebt","Планируется кредитное финансирование?","boolean"],
  ["financing.debtAmount","Какую сумму кредита планируете привлечь?","nonNegativeNumber"],
  ["financing.annualInterestRate","Какая годовая процентная ставка по кредиту?","percent"],
  ["financing.repaymentType","Какой график погашения: аннуитет, равными долями, bullet или DSCR-sculpted?","repaymentType"],
  ["financing.targetDscr","Какой минимальный DSCR установлен банком в кредитных условиях?","positiveNumber"],
  ["financing.gracePeriods","Сколько периодов льготного периода по основному долгу?","nonNegativeInteger"],
  ["scenario.upsideRevenueChange","На сколько процентов в оптимистичном сценарии выручка выше базового плана? Укажите обоснованный диапазон или 0.","percent"],
  ["scenario.downsideRevenueChange","На сколько процентов в стрессовом сценарии выручка ниже базового плана? Укажите обоснованный диапазон или 0.","percent"],
  ["scenario.upsideFoodCostChange","На сколько процентных пунктов меняется Food Cost в оптимистичном сценарии? Укажите значение или 0.","signedPercent"],
  ["scenario.downsideFoodCostChange","На сколько процентных пунктов увеличивается Food Cost в стрессовом сценарии? Укажите значение или 0.","signedPercent"]
];

const get = (obj, path) => path.split(".").reduce((v,k)=>v?.[k],obj);
const set = (obj,path,value) => {
  const keys=path.split("."); let node=obj;
  for(const key of keys.slice(0,-1)) node=node[key]??=( {});
  node[keys.at(-1)]=value;
};
const missing = value => value === undefined || value === null || value === "";
const asNumber = value => typeof value === "number" ? value : Number(String(value).replace(",",".").replace(/\s/g,""));
function validateValue(type,value) {
  if(type==="string") return typeof value==="string" && value.trim() ? null : "Нужно указать непустой текст.";
  if(type==="currency") return typeof value==="string" && /^[A-Z]{3}$/.test(value) ? null : "Укажите трёхбуквенный код ISO 4217, например RUB.";
  if(type==="date") return typeof value==="string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? null : "Нужна дата YYYY-MM-DD.";
  if(type==="boolean") return typeof value==="boolean" ? null : "Ответьте да или нет.";
  if(type==="repaymentType") return ["annuity","straight_line","bullet","dscr_sculpted"].includes(value) ? null : "Допустимо: annuity, straight_line, bullet, dscr_sculpted.";
  if(type==="capacity") return typeof value==="object" && Number.isFinite(value.value) && value.value>0 && typeof value.unit==="string" && value.unit.trim() ? null : "Укажите объект { value: число, unit: единица }.";
  if(type==="percent") { const n=asNumber(value); return Number.isFinite(n) && n>=0 && n<=100 ? null : "Укажите процент от 0 до 100."; }
  if(type==="signedPercent") { const n=asNumber(value); return Number.isFinite(n) && n>=-100 && n<=100 ? null : "Укажите процент от -100 до 100."; }
  if(type==="positiveInteger") { const n=asNumber(value); return Number.isInteger(n)&&n>0 ? null : "Нужно положительное целое число."; }
  if(type==="nonNegativeInteger") { const n=asNumber(value); return Number.isInteger(n)&&n>=0 ? null : "Нужно целое число не меньше нуля."; }
  if(type==="positiveNumber") { const n=asNumber(value); return Number.isFinite(n)&&n>0 ? null : "Нужно число больше нуля."; }
  if(type==="nonNegativeNumber") { const n=asNumber(value); return Number.isFinite(n)&&n>=0 ? null : "Нужно число не меньше нуля."; }
  return "Неизвестный тип поля.";
}
function normalizeValue(type,value) {
  if(["percent","signedPercent","positiveInteger","nonNegativeInteger","positiveNumber","nonNegativeNumber"].includes(type)) {
    const n=asNumber(value); return type==="percent" ? n/100 : n;
  }
  return value;
}
function requiredFields(state) {
  const debtFields = new Set(["financing.debtAmount","financing.annualInterestRate","financing.repaymentType","financing.gracePeriods","financing.targetDscr"]);
  const revenueDrivers = new Set(["revenue.averageCheck","revenue.checksPerDay"]);
  return FIELD_DEFS.filter(([path]) => {
    if (debtFields.has(path)) return state.financing?.hasDebt === true;
    if (path==="revenue.monthlyRevenueAtStabilization") return !(state.revenue?.averageCheck>0 && state.revenue?.checksPerDay>0);
    if (revenueDrivers.has(path)) return !(state.revenue?.monthlyRevenueAtStabilization>0);
    return true;
  }).filter(([path]) => missing(get(state,path)));
}
function questionFor([path,question,type]) {
  return { path, question, type, why: "Это исходное допущение влияет на расчёт модели." };
}
function addGap(state,path,reason) {
  state.gaps ??= [];
  state.gaps = state.gaps.filter(x=>x.path!==path);
  state.gaps.push({path,reason});
}
function toPeriods(state) {
  const start=new Date(state.timeline.openingDate+"T00:00:00.000Z");
  const count=state.timeline.horizonMonths;
  const periods=[];
  for(let i=0;i<count;i++){
    const s=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+i,1));
    const e=new Date(Date.UTC(s.getUTCFullYear(),s.getUTCMonth()+1,0));
    const days=Math.min(state.operations.operatingDaysPerMonth,e.getUTCDate());
    const monthlyRevenue=state.revenue.monthlyRevenueAtStabilization ??
      state.revenue.averageCheck*state.revenue.checksPerDay*days;
    const ramp=state.rampUp?.[i] ?? Math.min(1,(i+1)/Math.max(1,state.timeline.rampUpMonths??3));
    const revenue=monthlyRevenue*ramp;
    periods.push({
      id: s.toISOString().slice(0,7),
      startDate:s.toISOString().slice(0,10),
      endDate:e.toISOString().slice(0,10),
      revenue,
      revenueIncludesVat:state.tax.revenueIncludesVat,
      rates:{
        foodCost:state.costs.foodCostRate,
        payroll:state.costs.payrollMonthly/Math.max(revenue,1),
        undistributed:state.costs.undistributedRate,
        fixed:0,
        otherVariableCosts:state.costs.otherVariableRate
      },
      fixedCostsAmount:state.costs.fixedMonthly,
      workingCapitalChange:i===0?(state.investment.workingCapital??0):0,
      capex:i===0?state.investment.capexTotal:0,
      maintenanceCapex:state.investment.maintenanceCapexMonthly,
      depreciation:state.investment.depreciationMonthly,
      interest:0,
      artEvents:0,
      otherOperatingCosts:state.costs.otherOperatingMonthly,
      profitTaxRate:state.tax.profitTaxRate
    });
  }
  return periods;
}
function createScenarioSet(state) {
  return [
    {name:"base",label:"Базовый",scenario:{}},
    {name:"upside",label:"Оптимистичный",scenario:{
      revenueMultiplier:1+state.scenario.upsideRevenueChange,
      rates:{foodCost:Math.max(0,state.costs.foodCostRate+state.scenario.upsideFoodCostChange)}
    }},
    {name:"downside",label:"Стрессовый",scenario:{
      revenueMultiplier:1-state.scenario.downsideRevenueChange,
      rates:{foodCost:Math.min(1,state.costs.foodCostRate+state.scenario.downsideFoodCostChange)}
    }}
  ];
}
function summarizeScenario(result) {
  const m=result.metrics??{};
  return {
    status:result.status,
    completeness:result.completeness??null,
    npv:m.npv?.value??m.npv??null,
    irr:m.xirr?.value??m.xirr??null,
    payback:m.payback??null,
    discountedPayback:m.discountedPayback??null,
    ebitdaMargin:m.ebitdaMargin??null,
    breakEvenRevenue:m.breakEvenRevenue??null,
    warnings:result.warnings??[],
    missing:result.completeness?.defaultedInputs??[]
  };
}

/** Starts a tenant-owned interview state. Persist the returned state using the host's tenant memory adapter. */
export function startFinancialModelInterview({tenantId,sessionId,createdAt=new Date().toISOString()}={}) {
  if(typeof tenantId!=="string"||!tenantId.trim()||typeof sessionId!=="string"||!sessionId.trim()) throw new Error("tenantId and sessionId are required");
  return {schemaVersion:1,tenantId,sessionId,createdAt,updatedAt:createdAt,status:"collecting",answers:{},sources:{},gaps:[],rejectedAnswers:[],history:[],currentQuestion:null};
}

/** Records structured facts extracted from the user's latest natural-language answer. Keep original text and source metadata. */
export function recordFinancialModelAnswers(state,{facts={},sourceText="",source="conversation",confidence=1,sourceRef=null}={}) {
  const next=structuredClone(state);
  if(!facts||typeof facts!=="object"||Array.isArray(facts)) throw new Error("facts must be an object");
  for(const [path,value] of Object.entries(facts)){
    const definition=FIELD_DEFS.find(x=>x[0]===path);
    if(!definition){next.rejectedAnswers.push({path,reason:"unknown_field"});continue;}
    const error=validateValue(definition[2],value);
    if(error){next.rejectedAnswers.push({path,reason:error,value});continue;}
    set(next.answers,path,normalizeValue(definition[2],value));
    next.sources[path]={source,sourceRef,sourceText,confidence,recordedAt:new Date().toISOString()};
    next.gaps=next.gaps.filter(x=>x.path!==path);
  }
  next.history.push({source,sourceText,accepted:Object.keys(facts).filter(path=>FIELD_DEFS.some(x=>x[0]===path)&&!next.rejectedAnswers.some(x=>x.path===path))});
  next.updatedAt=new Date().toISOString();
  return next;
}

/** One focused question at a time; the host/LLM extracts facts from free text and calls recordFinancialModelAnswers. */
export function getNextFinancialModelQuestion(state) {
  const a=state.answers;
  if(a.financing?.hasDebt===false){
    for(const path of ["financing.debtAmount","financing.annualInterestRate","financing.repaymentType","financing.gracePeriods"]) set(state.answers,path,null);
  }
  const next=requiredFields(a)[0];
  if(next) return {status:"collecting",question:questionFor(next),progress:{answered:FIELD_DEFS.length-requiredFields(a).length,total:FIELD_DEFS.length}};
  const blockers=[];
  if(!a.revenue?.monthlyRevenueAtStabilization && !(a.revenue?.averageCheck&&a.revenue?.checksPerDay)) blockers.push({path:"revenue",reason:"Нужна либо месячная выручка, либо средний чек и количество чеков."});
  if(a.financing?.hasDebt && !(a.financing.debtAmount>0&&a.financing.annualInterestRate!==undefined&&a.financing.repaymentType)) blockers.push({path:"financing",reason:"Не заполнены параметры кредита."});
  if(blockers.length) return {status:"collecting",blockers,question:{path:blockers[0].path,question:blockers[0].reason}};
  return {status:"ready_for_model",question:null,progress:{answered:FIELD_DEFS.length,total:FIELD_DEFS.length}};
}

/** Builds base/upside/downside cases using the existing canonical calculator; no second finance engine. */
export function buildFinancialModelFromInterview(state) {
  const gate=getNextFinancialModelQuestion(state);
  if(gate.status!=="ready_for_model") return {status:"incomplete",next:gate,missing:requiredFields(state.answers).map(questionFor),gaps:state.gaps};
  const a=state.answers;
  const periods=toPeriods(a);
  const assumptions={
    discountRate:a.valuation.discountRate,
    profitTaxRate:a.tax.profitTaxRate,
    vatRate:a.tax.vatRate,
    rates:{foodCost:a.costs.foodCostRate,payroll:0,undistributed:0,fixed:0,otherVariableCosts:a.costs.otherVariableRate}
  };
  const financing=a.financing.hasDebt?{
    annualInterestRate:a.financing.annualInterestRate,
    targetDscr:a.financing.targetDscr,
    repaymentType:a.financing.repaymentType,
    gracePeriods:a.financing.gracePeriods??0,
    drawdowns:[{periodId:periods[0].id,amount:a.financing.debtAmount}]
  }:{annualInterestRate:0,targetDscr:1,drawdowns:[]};
  const scenarios=createScenarioSet(a).map(s=>{
    const scenarioPeriods=periods.map(period=>({...period,revenue:period.revenue*(s.scenario.revenueMultiplier??1)}));
    const {revenueMultiplier,...calculatorScenario}=s.scenario;
    const result=calculateHospitalityProjectModel({periods:scenarioPeriods,assumptions,seasonality:a.seasonality??{},macro:a.macro??{},capexItems:[],financing,scenario:calculatorScenario});
    return {name:s.name,label:s.label,result:summarizeScenario(result),raw:result};
  });
  const base=scenarios[0].raw;
  const completeness=base.completeness?.status==="complete"&&base.status==="calculated";
  const warnings=[...new Set(scenarios.flatMap(x=>x.result.warnings.map(w=>w.code)))];
  const recommendation=completeness
    ? (base.metrics?.npv?.value>0 && (!a.financing.hasDebt || (base.debt?.coverage?.every(x=>x.llcr===null||x.llcr>1) && base.debt?.periods?.every(x=>x.dscr===null||x.dscr>=financing.targetDscr)))
      ? "proceed_to_due_diligence" : "revise_project_or_financing")
    : "insufficient_data";
  return {
    status:completeness?"calculated":"calculated_with_gaps",
    project:{...a.project},
    scope:{currency:a.project.currency,country:a.project.country,taxBasis:a.project.taxBasis,horizonMonths:a.timeline.horizonMonths},
    recommendation,
    decisionAllowed:completeness,
    scenarios:scenarios.map(({name,label,result})=>({name,label,...result})),
    warnings,
    missingEvidence:state.gaps,
    assumptionsProvenance:state.sources,
    limitations:["Tax and VAT rules must be verified for the project's jurisdiction.","Revenue build is only as granular as supplied operating drivers.","Scenario shocks are sensitivity assumptions, not market forecasts; user must approve their values.","A positive model result is not an investment approval without commercial, legal, technical and market due diligence."]
  };
}

export const financialInterviewFields=FIELD_DEFS.map(([path,question,type])=>({path,question,type}));


/** Register tenant-scoped conversational tools in the existing runtime ToolRegistry. */
export function registerFinancialModelInterviewTools({registry,sessionStore}={}) {
  if(!registry || typeof registry.register!=="function" || !sessionStore ||
     typeof sessionStore.get!=="function" || typeof sessionStore.set!=="function") {
    throw new Error("registry and tenant-scoped sessionStore.get/set are required");
  }
  const load=async(tenantId,sessionId)=>{
    const stored=await sessionStore.get({tenantId,namespace:"financial_model_interview",key:sessionId});
    const state=stored?.status==="found" ? stored.value : stored?.value?.tenantId ? stored.value : null;
    if(!state) throw new Error("Financial model interview session not found.");
    if(state.tenantId!==tenantId) throw new Error("Tenant boundary violation.");
    return state;
  };
  const save=async(state)=>{
    await sessionStore.set({tenantId:state.tenantId,namespace:"financial_model_interview",key:state.sessionId,value:state});
    return state;
  };
  registry.register({
    name:"finance.model_interview.start",
    description:"Start a tenant-scoped conversational restaurant / hospitality investment model interview.",
    approval:"not_required",
    schema:{type:"object",required:["sessionId"],additionalProperties:false,properties:{sessionId:{type:"string"}}},
    execute:async({tenantId,sessionId})=>{
      const state=startFinancialModelInterview({tenantId,sessionId});
      await save(state);
      return {status:"started",sessionId,next:getNextFinancialModelQuestion(state)};
    }
  });
  registry.register({
    name:"finance.model_interview.record_answers",
    description:"Save facts extracted from the user's latest natural-language answer, with source provenance and validation.",
    approval:"not_required",
    schema:{type:"object",required:["sessionId","facts","sourceText"],additionalProperties:false,properties:{sessionId:{type:"string"},facts:{type:"object"},sourceText:{type:"string"}}},
    execute:async({tenantId,sessionId,facts,sourceText})=>{
      const state=await load(tenantId,sessionId);
      const updated=recordFinancialModelAnswers(state,{facts,sourceText,source:"conversation"});
      await save(updated);
      return {status:"saved",accepted:Object.keys(facts).filter(path=>FIELD_DEFS.some(x=>x[0]===path)&&!updated.rejectedAnswers.some(x=>x.path===path)),rejected:updated.rejectedAnswers.slice(-Object.keys(facts).length),next:getNextFinancialModelQuestion(updated)};
    }
  });
  registry.register({
    name:"finance.model_interview.next_question",
    description:"Return the next single essential question or indicate that the model is ready.",
    approval:"not_required",
    schema:{type:"object",required:["sessionId"],additionalProperties:false,properties:{sessionId:{type:"string"}}},
    execute:async({tenantId,sessionId})=>getNextFinancialModelQuestion(await load(tenantId,sessionId))
  });
  registry.register({
    name:"finance.model_interview.build",
    description:"Build base, upside and downside forecasts and an evidence-qualified investment decision from a completed interview.",
    approval:"not_required",
    schema:{type:"object",required:["sessionId"],additionalProperties:false,properties:{sessionId:{type:"string"}}},
    execute:async({tenantId,sessionId})=>{
      const state=await load(tenantId,sessionId);
      const result=buildFinancialModelFromInterview(state);
      state.status=result.status==="calculated"?"modelled":"collecting";
      state.updatedAt=new Date().toISOString();
      await save(state);
      return result;
    }
  });
  return registry;
}
