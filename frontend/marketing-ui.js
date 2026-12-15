import {GOALS,MARKETING_METHOD,MARKETING_STATES,goalIds,observedSegment,buildMarketingStrategy,campaignScenarios,evaluateCampaign,validateMarketingPlan,journalStatus,allowedMarketingTransitions,assumptionKeys,resultKeys} from "../src/integrations/loyalty/marketing-planner.js";
const labels={audience:"Предполагаемая аудитория",deliveryPct:"Доставляемость, %",baselinePct:"Конверсия без акции, %",campaignPct:"Конверсия акции, %",netCheck:"Чек после скидки",variableCostPct:"Переменные затраты, %",budget:"Бюджет, включая подарки",assignedTest:"Назначено в тест",assignedControl:"Назначено в контроль",visitedTest:"Вернулось в тесте",visitedControl:"Вернулось в контроле",netMarginTest:"Маржа теста до маркетинговых расходов",netMarginControl:"Маржа контроля до маркетинговых расходов",spend:"Фактические маркетинговые расходы",attributedRevenue:"Атрибутированная выручка"};
const day=()=>new Date().toISOString().slice(0,10);
const shift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
const fmt=v=>typeof v==="number"&&Number.isFinite(v)?v.toLocaleString("ru-RU",{maximumFractionDigits:2}):"Нет данных";
const blankAssumptions=()=>Object.fromEntries(assumptionKeys.map(k=>[k,null]));
const fresh=(goal="second",start=day(),end=shift(start,29))=>({method:MARKETING_METHOD,goal,state:"draft",start,end,channel:"ReMarked",offer:GOALS[goal].offer,message:GOALS[goal].message,criterion:GOALS[goal].metric,ownerRole:"Маркетолог",frequencyCap:1,source:null,assumptions:blankAssumptions(),externalRef:"",result:null});
export function createMarketingUI({api,escape,render,epoch,activePath,isFixture,getRole,share}){
 let s;
 const reset=()=>{s={epoch:epoch(),tab:"overview",objectId:"",objects:[],report:null,busy:false,error:"",notice:"",start:shift(day(),-91),end:shift(day(),-1),horizon:30,planStart:day(),draft:fresh(),saved:null,records:[],loaded:false,currency:"RUB",title:GOALS.second.label,forecast:null};};
 const state=()=>{if(!s||s.epoch!==epoch())reset();return s;};
 const permitted=()=>!isFixture()&&["owner","admin"].includes(getRole());
 const esc=v=>escape(v??"");
 const num=v=>v===""||v==null?null:Number(v);
 const disabled=()=>state().busy?"disabled":"";
 const field=(key,label,value,type="text",extra="")=>'<label>'+esc(label)+'<input name="'+esc(key)+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>';
 const area=(key,label,value,max)=>'<label>'+esc(label)+'<textarea name="'+key+'" maxlength="'+max+'" rows="3" required>'+esc(value)+'</textarea></label>';
 const select=(key,label,options,selected)=>'<label>'+esc(label)+'<select name="'+key+'">'+options.map(([v,l])=>'<option value="'+esc(v)+'" '+(String(selected)===String(v)?"selected":"")+'>'+esc(l)+'</option>').join("")+'</select></label>';
 const metric=(label,value)=>'<div><small>'+esc(label)+'</small><b>'+esc(typeof value==="number"?fmt(value):value??"Нет данных")+'</b></div>';
 const sourceForm=()=>{const t=state();return '<form data-marketing-source><button type="button" class="outline-button" data-marketing-objects '+(!permitted()||t.busy?"disabled":"")+'>Загрузить рестораны</button>'+select("objectId","Ресторан",[["","Выберите ресторан"],...t.objects.map(o=>[o.id,o.name])],t.objectId)+field("start","История с",t.start,"date","required")+field("end","История по",t.end,"date","required")+'<button '+(!permitted()||!t.objects.length||t.busy?"disabled":"")+'>Рассчитать гостевые сегменты</button></form>';};
 const sourceNote=()=>{const r=state().report;return r?'<p>'+esc(r.period.start+" — "+r.period.end)+' · покрыто '+fmt(r.coverage?.coveredDays)+' / '+fmt(r.coverage?.expectedDays)+' дней · '+(r.coverage?.complete?"История периода загружена":"История неполная")+'. Согласие на рассылку неизвестно.</p>':'<p>Загрузите закрытый период одного ресторана. Без истории размеры сегментов неизвестны. Для возврата после 90 дней нужно не менее 91 календарного дня полного покрытия.</p>';};
 const overview=()=>{const r=state().report;return sourceNote()+'<div class="business-metrics">'+[["Чеки",r?.salesReceipts],["Идентифицированные гости",r?.identifiedGuests],["Повторные гости, %",r?.retention?.repeatRate],["Выручка на гостя за период",r?.ltv?.averageRevenue],["Идентификация чеков, %",r?.identificationRate],["Согласованные получатели",null]].map(([l,v])=>metric(l,v)).join("")+'</div><p>Продажи из ReMarked не заменяют финансовый отчёт. Даты рождения, бронирования, доставка сообщений и реклама пока не подтверждены источником.</p>';};
 const segments=()=>sourceNote()+'<div class="marketing-grid">'+goalIds.map(g=>{const d=GOALS[g],n=observedSegment(state().report,g);return '<article class="card"><h3>'+esc(d.label)+'</h3><div class="marketing-number">'+fmt(n)+'</div><p>'+esc(d.offer)+'</p><small>Наблюдаемая группа, не список разрешённых получателей. Группы пересекаются.</small><button type="button" class="outline-button" data-marketing-goal="'+g+'" '+disabled()+'>Подготовить кампанию</button></article>';}).join("")+'</div>';
 const strategy=()=>{const t=state();let p;try{p=buildMarketingStrategy(t.report,{horizon:t.horizon,start:t.planStart});}catch{return "<p>Укажите корректные даты плана.</p>";}return '<form data-marketing-strategy>'+select("horizon","Горизонт",[["30","30 дней"],["60","60 дней"],["90","90 дней"]],t.horizon)+field("start","Начало плана",t.planStart,"date","required")+'<button>Сформировать план</button></form>'+sourceNote()+'<p>Предлагаемые эксперименты, не гарантированный рост. Приоритет зависит от наблюдаемой группы; неполные данные требуют проверки.</p><div class="marketing-grid">'+p.actions.map(a=>'<article class="card"><small>'+esc(a.start+" — "+a.end)+'</small><h3>'+esc(a.label)+'</h3><p>'+esc(a.offer)+'</p><p>Группа: '+fmt(a.observedCount)+' · KPI: '+esc(a.metric)+'</p><button type="button" class="outline-button" data-marketing-goal="'+a.goal+'" data-plan-start="'+a.start+'" data-plan-end="'+a.end+'">В конструктор</button></article>').join("")+'</div><button type="button" data-marketing-alex="strategy" '+(isFixture()?"disabled":"")+'>Подготовить стратегию для АЛЕКСА</button>';};
 function forecast(p){try{return campaignScenarios(p.assumptions);}catch{return null;}}
 function forecastPanel(p){
 const f=forecast(p);if(!f||f.base?.status!=="scenario")return "<p>Заполните все предположения для расчёта. Пустое значение не считается нулём.</p>";
 const b=f.base;
 return '<p>Прогнозный сценарий. Конверсия рассчитана на доставленных; недоставленные остаются на базовом уровне. Чек после скидки; скидка не вычитается второй раз.</p><div class="business-metrics">'+[["Ожидаемые визиты",b.expectedVisits],["Дополнительные визиты",b.incrementalVisits],["Выручка по кампании",b.attributedRevenue],["Дополнительная маржа после бюджета",b.incrementalMargin],["Окупаемость маркетинга, %",b.romiPct],["Безубыточный прирост конверсии, п.п.",b.breakEvenLiftPct]].map(([l,v])=>metric(l,v)).join("")+'</div><p>Маржа при изменении конверсии на ±2 п.п.: '+fmt(f.low.incrementalMargin)+' / '+fmt(b.incrementalMargin)+' / '+fmt(f.high.incrementalMargin)+'. Все числа — предположения.</p>';
 }
 function resultFields(p){const r=p.result||{};return field("result_source","Контрольный отчёт / источник",r.source??"","text",'maxlength="160"')+field("result_start","Начало измерения",r.start??p.start,"date")+field("result_end","Конец измерения",r.end??p.end,"date")+resultKeys.slice(3).map(k=>field("result_"+k,labels[k],r[k]??"","number",'step="any" '+(k.startsWith("netMargin")?"":'min="0"'))).join("");}
 function draftForm(){
 const t=state(),p=t.draft,locked=p.state!=="draft",readonly=locked?"readonly":"",trans=allowedMarketingTransitions(p.state);
 return '<h3>'+esc(t.saved?"Кампания · "+MARKETING_STATES[p.state]:"Новая кампания")+'</h3><p>Ресторан: '+esc(t.objects.find(o=>o.id===t.objectId)?.name||"Выберите ресторан выше")+'. Условия, аудитория, канал и бюджет требуют проверки. Отправки нет.</p><form data-marketing-draft>'+field("title","Название",t.title,"text",'maxlength="160" required '+readonly)+select("goal","Цель",goalIds.map(k=>[k,GOALS[k].label]),p.goal)+field("start","Начало",p.start,"date","required "+(t.saved?"readonly":""))+field("end","Окончание",p.end,"date","required "+readonly)+field("channel","Канал",p.channel,"text",'maxlength="100" required '+readonly)+(locked?'<p>Валюта расчёта: '+esc(t.currency)+'</p>':select("currency","Валюта расчёта",[["RUB","RUB"],["USD","USD"],["EUR","EUR"],["GBP","GBP"]],t.currency))+field("ownerRole","Ответственная роль",p.ownerRole,"text",'maxlength="100" required '+readonly)+field("frequencyCap","Предел контактов за кампанию",p.frequencyCap,"number",'min="1" max="30" step="1" required '+readonly)+area("offer","Механика / условия предложения",p.offer,400)+area("message","Черновик сообщения гостю",p.message,1500)+area("criterion","Критерий эффективности",p.criterion,400)+'<p>Размер наблюдаемой группы: '+fmt(observedSegment(t.report,p.goal))+'. Согласия не проверены. Укажите только условный размер аудитории для расчёта.</p><fieldset><legend>Экономика кампании · предположения ('+esc(t.currency)+')</legend>'+assumptionKeys.map(k=>field(k,labels[k],p.assumptions[k]??"","number",'min="0" step="any" '+(k.endsWith("Pct")?'max="100" ':"")+readonly)).join("")+'<button type="submit" class="outline-button" name="op" value="calculate">Рассчитать экономику</button></fieldset><div data-marketing-forecast>'+forecastPanel(p)+'</div>'+((p.state==="approved"||p.state==="handoff"||p.state==="evaluated")?field("externalRef","Номер кампании / основание передачи в ReMarked",p.externalRef,"text",'maxlength="160" '+(p.state==="approved"?"":"readonly")):"")+((p.state==="handoff"||p.state==="evaluated")?'<fieldset><legend>Фактический результат · вручную по источнику</legend>'+resultFields(p)+'</fieldset>':"")+'<p>Согласование плана не даёт разрешения на рекламу. Перед запуском в ReMarked исключите отписавшихся и неизвестные согласия, проверьте частоту, бюджет и условия.</p><div class="marketing-actions">'+(p.state==="draft"?'<button name="op" value="draft" '+(!permitted()||!t.objectId||t.busy?"disabled":"")+'>Сохранить черновик</button>':"")+(t.saved?trans.filter(x=>x!=="draft").map(x=>'<button name="op" value="'+x+'" class="outline-button" '+(!permitted()||t.busy?"disabled":"")+'>'+esc(({approved:"Согласовать план",handoff:"Зафиксировать ручную передачу",evaluated:"Сохранить результат",cancelled:"Отменить план"})[x])+'</button>').join(""):"")+'<button type="button" data-marketing-alex="campaign" class="outline-button" '+(isFixture()?"disabled":"")+'>Подготовить для АЛЕКСА</button><button type="button" class="outline-button" data-marketing-new>Новый черновик</button></div></form>';
 }
 function listPanel(tab){
 const t=state(),rows=t.records.filter(r=>r.payload?.plan);
 if(!t.loaded)return "<p>Загрузите сохранённые кампании выбранного ресторана.</p>";
 if(!rows.length)return "<p>В выбранном периоде сохранённых кампаний нет.</p>";
 return '<div class="marketing-grid">'+rows.slice().sort((a,b)=>a.workDate.localeCompare(b.workDate)).filter(r=>tab!=="effect"||r.payload.plan.result).map(r=>{const p=r.payload.plan;let value=null;try{if(p.result)value=evaluateCampaign(p.result);}catch{}return '<article class="card"><small>'+esc(p.start+" — "+p.end)+'</small><h3>'+esc(r.title)+'</h3><p>'+esc(MARKETING_STATES[p.state])+' · '+esc(GOALS[p.goal]?.label||p.goal)+'</p><p>'+esc(p.offer)+'</p>'+(value?'<div class="business-metrics">'+[["Конверсия теста, %",value.testConversionPct],["Конверсия контроля, %",value.controlConversionPct],["Дополнительные визиты",value.incrementalVisits],["Дополнительная маржа",value.incrementalMargin],["Окупаемость, %",value.romiPct]].map(([l,v])=>metric(l,v)).join("")+'</div><p>Ручное наблюдение. Причинный эффект не подтверждён.'+(value.smallSample?" Малая выборка.":"")+'</p>':"")+'<button class="outline-button" data-marketing-open="'+esc(r.id)+'">Открыть кампанию</button></article>';}).join("")+'</div>';
 }
 function panel(){
 const t=state(),tabs=[["overview","Обзор"],["segments","Сегменты"],["strategy","Стратегия"],["campaigns","Кампании"],["calendar","Календарь"],["effect","Эффективность"]];
 return '<section class="card marketing-workspace" data-marketing-workspace><div class="section-head"><div><span class="eyebrow">DUMICH · МАРКЕТИНГ</span><h2>Маркетинговый интеллект</h2></div></div><p>История покупок → стратегия → предложение → экономика → согласование → ручной запуск → результат. Автоматическая отправка отключена.</p>'+sourceForm()+'<p role="status">'+esc(t.error||t.notice||(t.busy?"Загрузка…":""))+'</p><div class="center-tabs">'+tabs.map(([k,l])=>'<button type="button" data-marketing-tab="'+k+'" aria-pressed="'+(t.tab===k)+'">'+l+'</button>').join("")+'</div>'+(t.tab==="overview"?overview():t.tab==="segments"?segments():t.tab==="strategy"?strategy():t.tab==="campaigns"?draftForm()+'<button type="button" data-marketing-list '+(!permitted()||!t.objectId||t.busy?"disabled":"")+'>Загрузить сохранённые кампании</button>'+listPanel(t.tab):'<button type="button" data-marketing-list '+(!permitted()||!t.objectId||t.busy?"disabled":"")+'>Загрузить сохранённые кампании</button>'+listPanel(t.tab))+'</section>';
 }
 function updateFromForm(f){
 const t=state(),p=t.draft,d=new FormData(f);
 t.title=String(d.get("title")||"");if(d.has("currency"))t.currency=String(d.get("currency"));
 for(const k of ["goal","start","end","channel","offer","message","criterion","ownerRole"])p[k]=String(d.get(k)||"");
 p.frequencyCap=Number(d.get("frequencyCap"));
 for(const k of assumptionKeys)p.assumptions[k]=num(d.get(k));
 if(d.has("externalRef"))p.externalRef=String(d.get("externalRef")||"");
 if(d.has("result_source"))p.result=Object.fromEntries(resultKeys.map(k=>[k,["source","start","end"].includes(k)?String(d.get("result_"+k)||""):num(d.get("result_"+k))]));
 }
 function newDraft(g,start,end){const t=state();t.draft=fresh(g,start||day(),end||shift(start||day(),29));t.currency="RUB";t.title=GOALS[g].label;t.saved=null;t.savedResult=null;t.tab="campaigns";if(t.report?.period?.end<t.draft.start)t.draft.source={...t.report.period,revision:String(t.report.sourceRevision)};}
 async function work(fn){
 const t=state();if(t.busy)return;t.busy=true;t.error="";t.notice="";render();
 try{await fn(t);if(s!==t||t.epoch!==epoch())return;}catch(e){if(s===t&&t.epoch===epoch())t.error="Не удалось выполнить операцию. Проверьте поля, права и актуальность источника. "+String(e?.message||"").slice(0,160);}
 finally{if(s===t&&t.epoch===epoch()){t.busy=false;if(activePath()==="/marketing")render();}}
 }
 async function load(t){
 const start=shift(day(),-180),end=shift(day(),185);
 const q=new URLSearchParams({objectId:t.objectId,start,end});
 const data=await api("/v1/business/marketing?"+q);
 if(s!==t||t.epoch!==epoch())return;t.records=(data.records||[]).filter(r=>r.objectId===t.objectId&&r.payload?.plan);t.loaded=true;
 if(data.total>data.records.length)t.notice="Показаны только первые 200 записей журнала.";
 }
 async function save(op){
 const t=state();if(!permitted()||!t.objectId||t.busy)return;
 const p={...t.draft,state:op,...(op==="cancelled"?{result:t.savedResult??null}:{} )};
 if(op!=="draft"&&!t.saved)return;
 if(op!=="draft"&&!window.confirm(op==="approved"?"Согласовать только план, без разрешения на отправку?":op==="handoff"?"Зафиксировать ручную передачу? Это не подтверждает отправку.":op==="cancelled"?"Отменить план?":"Зафиксировать результаты из указанного источника?"))return;
 let plan;
 try{plan=validateMarketingPlan(p);}catch{t.error="Проверьте даты, условия, ответственного, экономику и обязательные поля результата.";render();return;}
 await work(async x=>{
 const result=plan.result?evaluateCampaign(plan.result):null;
 const payload={category:"Кампания",channel:plan.channel,currency:x.currency,spend:result?.input.spend??null,revenue:result?.attributedRevenue??null,visits:result?.input.visitedTest??null,action:"Ручной план. Отправка не подтверждена.",plan};
 const response=await api("/v1/business/marketing",{method:"POST",body:JSON.stringify({id:x.saved?.id??null,revision:x.saved?.revision??0,objectId:x.objectId,title:x.title,workDate:plan.start,status:journalStatus(plan.state),payload})});
 if(s!==x||x.epoch!==epoch())return;
 x.saved={id:response.id,revision:response.revision};x.savedResult=plan.result;x.draft=plan;x.notice="Запись сохранена. Отправка гостям не выполнялась.";
 await load(x);
 });
 }
 document.addEventListener("input",e=>{const f=e.target.closest?.("[data-marketing-draft]");if(f&&!state().busy)updateFromForm(f);});
 document.addEventListener("change",e=>{const f=e.target.closest?.("[data-marketing-source]");if(!f)return;const t=state(),d=new FormData(f),o=String(d.get("objectId")||""),start=String(d.get("start")),end=String(d.get("end"));if(t.busy){render();return;}t.start=start;t.end=end;if(o!==t.objectId){t.objectId=o;t.report=null;t.records=[];t.loaded=false;newDraft("second");t.tab="overview";render();}t.start=start;t.end=end;});
 document.addEventListener("submit",e=>{
 const f=e.target;if(f.matches("[data-marketing-source]")){e.preventDefault();if(!permitted()||state().busy)return;const d=Object.fromEntries(new FormData(f)),t=state();if(d.objectId!==t.objectId){t.records=[];t.loaded=false;newDraft("second");}Object.assign(t,d,{report:null});void work(async x=>{const r=await api("/v1/integrations/connections/remarked/analytics",{method:"POST",body:JSON.stringify(d)});if(s===x&&x.epoch===epoch()&&r.report?.objectId===x.objectId){x.report=r.report;x.notice="Аналитика загружена.";}});}
 if(f.matches("[data-marketing-strategy]")){e.preventDefault();const d=new FormData(f),t=state();t.horizon=Number(d.get("horizon"));t.planStart=String(d.get("start"));render();}
 if(f.matches("[data-marketing-draft]")){e.preventDefault();if(state().busy)return;updateFromForm(f);const op=e.submitter?.value||"calculate";if(op==="calculate"){render();return;}void save(op);}
 });
 document.addEventListener("click",e=>{
 const b=e.target.closest?.("button");if(!b||!b.closest("[data-marketing-workspace]"))return;const t=state();if(t.busy)return;
 if(b.hasAttribute("data-marketing-objects")&&permitted())void work(async x=>{const d=await api("/v1/integrations/connections");if(s!==x||x.epoch!==epoch())return;x.objects=(d.objects||[]).filter(o=>o.active!==false);});
 if(b.dataset.marketingTab){t.tab=b.dataset.marketingTab;render();}
 if(b.dataset.marketingGoal&&goalIds.includes(b.dataset.marketingGoal)){newDraft(b.dataset.marketingGoal,b.dataset.planStart,b.dataset.planEnd);render();}
 if(b.hasAttribute("data-marketing-new")){newDraft("second");render();}
 if(b.hasAttribute("data-marketing-list")&&permitted()&&t.objectId)void work(load);
 if(b.dataset.marketingOpen){const r=t.records.find(r=>r.id===b.dataset.marketingOpen);if(r){t.saved={id:r.id,revision:r.revision};t.draft=structuredClone(r.payload.plan);t.savedResult=t.draft.result;t.title=r.title;t.currency=r.payload.currency;t.tab="campaigns";render();}}
 if(b.dataset.marketingAlex){const v=b.dataset.marketingAlex==="strategy"?buildMarketingStrategy(t.report,{horizon:t.horizon,start:t.planStart}):{plan:t.draft,forecast:forecast(t.draft)};share("Подготовь проверяемую маркетинговую стратегию ресторана по следующим агрегатам и черновику. Не утверждай факты без источника и не запускай рассылки. Предложи KPI, контрольную группу, поручения и условия согласования. "+JSON.stringify({objectId:t.objectId,report:t.report?{period:t.report.period,coverage:t.report.coverage,segments:t.report.marketingSegments,repeatRate:t.report.retention?.repeatRate,identificationRate:t.report.identificationRate}:null,planning:v}));}
 });
 return {panel,reset};
}
