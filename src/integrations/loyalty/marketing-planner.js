// Deterministic CRM planning, no network, no guest identities, no dispatch.
export const MARKETING_METHOD="marketing.plan.v1";
export const GOALS=Object.freeze({
 second:{label:"Второй визит",segment:"recentSingle",offer:"Комплимент при повторном визите",message:"Спасибо, что были у нас! Будем рады новой встрече. Уточните условия специального предложения у ресторана.",metric:"Доля гостей, вернувшихся за 30 дней"},
 return30:{label:"Возврат после 30 дней",segment:"inactive30",offer:"Приглашение вернуться без обязательной скидки",message:"Давно не виделись! Приглашаем вас снова провести время в нашем ресторане.",metric:"Дополнительные повторные визиты"},
 return60:{label:"Возврат после 60 дней",segment:"inactive60",offer:"Персональное предложение на следующий визит",message:"Будем рады видеть вас снова. Узнайте о новых блюдах и предложениях ресторана.",metric:"Дополнительные повторные визиты"},
 return90:{label:"Возврат после 90 дней",segment:"inactive90",offer:"Знакомство с обновлённым меню",message:"Приглашаем вновь открыть для себя наш ресторан. Будем рады встрече!",metric:"Дополнительные повторные визиты"},
 regular:{label:"Постоянные гости",segment:"recentRepeat",offer:"Приоритетное приглашение без скидки",message:"Спасибо, что возвращаетесь к нам. Приглашаем познакомиться с новыми предложениями.",metric:"Частота повторных визитов"},
 vip:{label:"Гости с высокой активностью и расходами",segment:"recentFrequentHigh",offer:"Особое приглашение и сервисная привилегия",message:"Приглашаем на особенный вечер в нашем ресторане. Подробности и бронирование — у администратора.",metric:"Частота визитов и маржа"},
 birthday:{label:"Дни рождения",segment:null,offer:"Праздничный комплимент (после утверждения условий)",message:"Поздравляем с днём рождения! Будем рады помочь организовать ваш праздничный вечер. Уточните условия бронирования.",metric:"Подтверждённые праздничные бронирования"},
 event:{label:"Приглашение на мероприятие",segment:null,offer:"Приглашение с подтверждением бронирования",message:"Приглашаем на специальное мероприятие. Уточните дату, программу, стоимость и наличие мест у администратора.",metric:"Подтверждённые бронирования и посещения"},
 acquisition:{label:"Привлечение новых гостей",segment:null,offer:"Партнёрское предложение и отслеживаемая ссылка",message:"Откройте для себя наш ресторан. Ознакомьтесь с меню и условиями посещения.",metric:"Стоимость привлечения нового гостя"},
 check:{label:"Увеличение среднего чека",segment:"recentRepeat",offer:"Дополнительное блюдо или сет без навязчивой скидки",message:"Попробуйте сочетания блюд и новые предложения нашего меню.",metric:"Дополнительная маржа на гостя"},
 quiet:{label:"Заполнение слабых часов",segment:null,offer:"Специальное предложение на выбранное время",message:"Приглашаем посетить ресторан в удобное время. Уточните действующие условия предложения.",metric:"Дополнительные визиты в целевой интервал"}
});
export const goalIds=Object.keys(GOALS);
export const MARKETING_STATES=Object.freeze({draft:"Черновик",approved:"План согласован",handoff:"Передано для ручного запуска",evaluated:"Результат внесён",cancelled:"Отменено"});
const own=(o,k)=>Object.hasOwn(o,k);
const plain=o=>o&&typeof o==="object"&&!Array.isArray(o);
const date=d=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d&&d>="2000-01-01"&&d<="2100-12-31";
const numeric=(v,max=1e12,integer=false)=>v===null||typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=max&&(!integer||Number.isInteger(v));
const strict=(o,keys)=>{if(!plain(o)||Object.keys(o).some(k=>!keys.includes(k)))throw Error("invalid_marketing_plan");};
const str=(v,max,required=false)=>{if(typeof v!=="string"||v.length>max||(required&&!v.trim()))throw Error("invalid_marketing_text");return v.trim();};
const span=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000+1;
const shift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
export function observedSegment(report,goal){
 const def=GOALS[goal];if(!def||!report||!def.segment)return null;
 const n=report.marketingSegments?.[def.segment];
 return Number.isSafeInteger(n)&&n>=0?n:null;
}
export function buildMarketingStrategy(report,{horizon=30,start}={}){
 if(![30,60,90].includes(horizon)||!date(start))throw Error("invalid_strategy");
 const goals=["second","return30","regular","acquisition","return60","birthday","event","check","return90","quiet","vip"];
 const candidates=goals.map((goal,i)=>{const count=observedSegment(report,goal);const known=count!==null&&report?.coverage?.complete===true;
 return {goal,label:GOALS[goal].label,observedCount:count,verifiedCoverage:known,priority:known&&count>0?1:known?3:2,offer:GOALS[goal].offer,metric:GOALS[goal].metric,step:i};});
 const selected=candidates.filter(c=>c.observedCount!==0||!c.verifiedCoverage).sort((a,b)=>a.priority-b.priority||a.step-b.step).slice(0,horizon/30*3);
 return {method:MARKETING_METHOD,horizon,start,end:shift(start,horizon-1),sourcePeriod:report?.period??null,coverageComplete:report?.coverage?.complete===true,eligibleAudience:null,actions:selected.map((a,i)=>({...a,start:shift(start,Math.floor(i*horizon/selected.length)),end:shift(start,Math.floor((i+1)*horizon/selected.length)-1)})),limitations:["Наблюдаемые гости не равны разрешённым получателям","Неизвестны согласия, дни рождения и рекламная атрибуция","План — гипотеза, не прогноз роста и не отправка"]};
}
export const assumptionKeys=["audience","deliveryPct","baselinePct","campaignPct","netCheck","variableCostPct","budget"];
export function campaignEconomics(input){
 strict(input,assumptionKeys);const a=Object.fromEntries(assumptionKeys.map(k=>[k,input[k]??null]));
 for(const k of assumptionKeys)if(!numeric(a[k],k.endsWith("Pct")?100:k==="audience"?1e8:1e9,k==="audience"))throw Error("invalid_marketing_assumption");
 if(assumptionKeys.some(k=>a[k]===null))return {status:"incomplete",missing:assumptionKeys.filter(k=>a[k]===null)};
 // Conversion is measured per delivered guest; assume the undelivered group stays at baseline.
 const delivered=a.audience*a.deliveryPct/100;
 const expectedVisits=delivered*a.campaignPct/100;
 const incrementalVisits=delivered*(a.campaignPct-a.baselinePct)/100;
 const contribution=a.netCheck*(1-a.variableCostPct/100);
 const incrementalMargin=incrementalVisits*contribution-a.budget;
 return {status:"scenario",delivered,expectedVisits,incrementalVisits,attributedRevenue:expectedVisits*a.netCheck,incrementalRevenue:incrementalVisits*a.netCheck,incrementalMargin,romiPct:a.budget>0?incrementalMargin/a.budget*100:null,breakEvenLiftPct:delivered>0&&contribution>0?a.budget/(delivered*contribution)*100:null,assumptions:a};
}
export function campaignScenarios(input){
 const base=campaignEconomics(input);if(base.status!=="scenario")return {base};
 const scenario=delta=>campaignEconomics({...base.assumptions,campaignPct:Math.max(0,Math.min(100,base.assumptions.campaignPct+delta))});
 return {low:scenario(-2),base,high:scenario(2)};
}
export const resultKeys=["source","start","end","assignedTest","assignedControl","visitedTest","visitedControl","netMarginTest","netMarginControl","spend","attributedRevenue"];
export function evaluateCampaign(input){
 strict(input,resultKeys);
 const source=str(input.source??"",160),start=input.start??null,end=input.end??null;
 if((start!==null||end!==null)&&(!date(start)||!date(end)||span(start,end)<1||span(start,end)>365))throw Error("invalid_marketing_result_period");
 const a=Object.fromEntries(resultKeys.slice(3).map(k=>[k,input[k]??null]));
 for(const [k,v] of Object.entries(a)){const signed=k.startsWith("netMargin");if(signed?v!==null&&(typeof v!=="number"||!Number.isFinite(v)||Math.abs(v)>1e12):!numeric(v,k.startsWith("assigned")||k.startsWith("visited")?1e8:1e12,k.startsWith("assigned")||k.startsWith("visited")))throw Error("invalid_marketing_result");}
 for(const s of ["Test","Control"])if(a["assigned"+s]!==null&&a["visited"+s]!==null&&a["visited"+s]>a["assigned"+s])throw Error("invalid_marketing_counts");
 const valid=Boolean(source&&start&&end),compare=valid&&a.assignedTest>0&&a.assignedControl>0&&a.visitedTest!==null&&a.visitedControl!==null;
 const lift=compare?a.visitedTest/a.assignedTest-a.visitedControl/a.assignedControl:null;
 const margin=compare&&a.netMarginTest!==null&&a.netMarginControl!==null&&a.spend!==null?a.netMarginTest-a.netMarginControl/a.assignedControl*a.assignedTest-a.spend:null;
 return {input:{source,start,end,...a},status:valid?"manual_observation":"incomplete",testConversionPct:compare?a.visitedTest/a.assignedTest*100:null,controlConversionPct:compare?a.visitedControl/a.assignedControl*100:null,liftPct:lift===null?null:lift*100,incrementalVisits:lift===null?null:lift*a.assignedTest,incrementalMargin:margin,romiPct:margin!==null&&a.spend>0?margin/a.spend*100:null,smallSample:compare?(a.assignedTest<30||a.assignedControl<30):null,causalEffectConfirmed:false,attributedRevenue:valid?a.attributedRevenue:null};
}
export function validateMarketingPlan(plan){
 strict(plan,["method","goal","state","start","end","channel","offer","message","criterion","ownerRole","frequencyCap","source","assumptions","externalRef","result"]);
 if(plan.method!==MARKETING_METHOD||!own(GOALS,plan.goal)||!own(MARKETING_STATES,plan.state)||!date(plan.start)||!date(plan.end)||span(plan.start,plan.end)<1||span(plan.start,plan.end)>90)throw Error("invalid_marketing_plan");
 const channel=str(plan.channel,100,true),offer=str(plan.offer,400,true),message=str(plan.message,1500,true),criterion=str(plan.criterion,400,true),ownerRole=str(plan.ownerRole,100,true),externalRef=str(plan.externalRef??"",160);
 if(!numeric(plan.frequencyCap,30,true)||plan.frequencyCap===null||plan.frequencyCap<1)throw Error("invalid_frequency");
 let source=null;
 if(plan.source!==null&&plan.source!==undefined){
 strict(plan.source,["start","end","revision"]);
 if(!date(plan.source.start)||!date(plan.source.end)||span(plan.source.start,plan.source.end)<1||span(plan.source.start,plan.source.end)>365||plan.source.end>=plan.start||typeof plan.source.revision!=="string"||!/^\d{1,20}$/.test(plan.source.revision))throw Error("invalid_marketing_source");
 source={start:plan.source.start,end:plan.source.end,revision:plan.source.revision};
 }
 const economics=campaignEconomics(plan.assumptions??{});
 const assumptions=economics.status==="scenario"?economics.assumptions:Object.fromEntries(assumptionKeys.map(k=>[k,plan.assumptions?.[k]??null]));
 if(["handoff","evaluated"].includes(plan.state)&&!externalRef)throw Error("external_reference_required");
 const result=plan.result==null?null:evaluateCampaign(plan.result);
 if(["draft","approved"].includes(plan.state)&&(externalRef||result)||plan.state==="handoff"&&result)throw Error("premature_campaign_result");
 if(plan.state==="evaluated"&&(!result||result.status!=="manual_observation"||result.input.start<plan.start))throw Error("result_required");
 return {method:MARKETING_METHOD,goal:plan.goal,state:plan.state,start:plan.start,end:plan.end,channel,offer,message,criterion,ownerRole,frequencyCap:plan.frequencyCap,source,assumptions,externalRef,result:result?.input??null};
}
export const journalStatus=state=>({draft:"open",approved:"in_progress",handoff:"in_progress",evaluated:"done",cancelled:"archived"})[state];

export function allowedMarketingTransitions(state){
 return ({draft:["draft","approved","cancelled"],approved:["handoff","cancelled"],handoff:["evaluated","cancelled"],evaluated:["evaluated"],cancelled:[]})[state]??[];
}
export function checkMarketingTransition(previous,next){
 if(!previous){if(next.state!=="draft")throw Error("marketing_draft_required");return;}
 if(!allowedMarketingTransitions(previous.state).includes(next.state))throw Error("invalid_marketing_transition");
 if(previous.start!==next.start)throw Error("marketing_start_immutable");
 if(previous.state!=="draft"){
 const stable=p=>JSON.stringify(validateMarketingPlan({...p,state:"draft",externalRef:"",result:null}));
 if(stable(previous)!==stable(next))throw Error("approved_plan_immutable");
 if(["handoff","evaluated"].includes(previous.state)&&previous.externalRef!==next.externalRef)throw Error("external_reference_immutable");
 }
}
