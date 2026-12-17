import {FINANCE_GROUPS,FINANCE_LABELS,PERIOD_LABELS,parseAccountingLines,validateAccountingReport,comparison,moscowMonth,approvedHistory,compareArticlePlanFact} from "./finance-periods.js";
export function createFinancePeriodsUI({api,escape,render,epoch,activePath,isFixture,getRole,share}){
 let s={epoch:-1};
 const permitted=()=>!isFixture()&&["owner","admin"].includes(getRole());
 function state(){if(s.epoch!==epoch()){const now=moscowMonth();s={epoch:epoch(),month:now,from:now.slice(0,4)+"-01-01",to:now,objectId:"",objects:[],archive:[],detail:null,busy:false,attempted:false,error:"",preview:null,planPreview:null};}return s;}
 const e=escape,fmt=n=>typeof n==="number"?n.toLocaleString("ru-RU",{maximumFractionDigits:2}):"—";
 const fmtMonth=m=>m.slice(0,7),opt=(v,label,selected)=>'<option value="'+e(v)+'" '+(v===selected?"selected":"")+'>'+e(label)+'</option>';
 const labels={import:"Импорт отчёта",reconcile:"Сверка",approve:"Утверждение"};
 const errors={invalid_record:"Проверьте данные, заполненность всех групп, валюту и НДС. Отчёт можно представить только за завершившийся месяц.",invalid_filter:"Проверьте месяцы архива (не более 120 месяцев).",record_conflict:"Данные изменились. Обновите период и повторите сверку.",forbidden:"Недостаточно прав. Утверждение доступно владельцу.",feature_disabled:"Месячный регистр пока не активирован на сервере."};
 const fail=err=>errors[err?.code]||"Не удалось выполнить операцию. Проверьте данные и подключение.";
 const query=(p)=>"/v1/business/finance-periods?"+new URLSearchParams(p);
 async function load(change={},before=null){
  if(!permitted())return;const st=state();if(st.busy)return;
  Object.assign(st,change,{busy:true,attempted:true,error:"",preview:null,planPreview:null});st.detail=null;st.archive=[];render();
  try{
   let data=await api(query({from:st.from,to:st.to,...(st.objectId?{objectId:st.objectId}:{})}));
   if(state()!==st)return;st.objects=data.objects||[];
   if(!st.objectId&&st.objects.filter(o=>o.active).length===1){st.objectId=st.objects.find(o=>o.active).id;data=await api(query({from:st.from,to:st.to,objectId:st.objectId}));if(state()!==st)return;}
   st.archive=data.periods||[];
   if(st.objectId){const detail=await api(query({from:st.month,to:st.month,objectId:st.objectId,details:"1",...(before!==null?{beforeRevision:before}:{})}));if(state()!==st)return;st.detail=detail.periods?.[0]||null;}
  }catch(err){if(state()===st)st.error=fail(err);}
  finally{if(state()===st){st.busy=false;if(activePath()==="/finance")render();}}
 }
 function totals(report){const t=Object.fromEntries(Object.keys(FINANCE_GROUPS).map(k=>[k,0]));for(const l of report.lines)t[l.group]+=Math.round(l.amount*100);t.operatingProfit=t.revenue-t.cost-t.labor-t.rent-t.other;t.netProfit=t.operatingProfit+t.nonOperatingIncome-t.nonOperatingExpense-t.incomeTax;return Object.fromEntries(Object.entries(t).map(([k,v])=>[k,v/100]));}
 function breakdown(report){const t=totals(report);return '<div class="finance-period-table"><table><thead><tr><th>Статья</th><th>Сумма</th><th>% выручки</th></tr></thead><tbody>'+Object.entries(FINANCE_GROUPS).map(([k,label])=>'<tr><th>'+e(label)+'</th><td>'+fmt(t[k])+'</td><td>'+(t.revenue>0?fmt(t[k]/t.revenue*100)+"%":"—")+'</td></tr>'+report.lines.filter(l=>l.group===k).map(l=>'<tr><td>'+e(l.article)+'</td><td>'+fmt(l.amount)+'</td><td>'+(t.revenue>0?fmt(l.amount/t.revenue*100)+"%":"—")+'</td></tr>').join("")).join("")+["operatingProfit","netProfit"].map(k=>'<tr><th>'+FINANCE_LABELS[k]+'</th><td>'+fmt(t[k])+'</td><td>'+(t.revenue>0?fmt(t[k]/t.revenue*100)+"%":"—")+'</td></tr>').join("")+'</tbody></table></div>';}
 function compare(report,op){
  const c=comparison({...report,totals:totals(report)},op);
  return '<p>Оперативный журнал: '+c.days+' из '+(c.expectedDays??"—")+' дней. '+(!c.compatible?"Нет сопоставимой валюты/базы НДС.":!c.complete?"Неполный период: расхождение не рассчитывается.":"Разница = бухгалтерия − оперативные данные; % от бухгалтерской суммы.")+'</p><div class="finance-period-table"><table><thead><tr><th>Показатель</th><th>Оперативные</th><th>Бухгалтерские</th><th>Разница</th><th>Δ %</th></tr></thead><tbody>'+c.rows.map(r=>'<tr><th>'+e(FINANCE_LABELS[r.key])+'</th><td>'+fmt(r.daily)+'</td><td>'+fmt(r.book)+'</td><td>'+fmt(r.delta)+'</td><td>'+fmt(r.relative)+'</td></tr>').join("")+'</tbody></table></div>';
 }
 function planPanel(st,report,disabled){
  return '<details data-persist-panel="finance-period-plan"><summary>План / факт по статьям (предпросмотр)</summary><p>Введите план для того же объекта, месяца, валюты и базы НДС. Формат: группа;название;сумма. План пока не сохраняется. Пустые и отсутствующие строки не заменяются нулём. Положительное отклонение — благоприятное.</p><form data-finance-plan-preview><label>План CSV<textarea name="plan" rows="7" maxlength="80000" required></textarea></label><label><input type="checkbox" required> Подтверждаю совпадение объекта, периода, валюты и базы НДС.</label><button '+disabled+'>Сравнить план и факт</button></form>'+(st.planPreview?'<div class="finance-period-table"><table><thead><tr><th>Статья</th><th>План</th><th>Факт</th><th>Отклонение</th><th>Δ %</th></tr></thead><tbody>'+st.planPreview.map(r=>'<tr><td>'+e(FINANCE_GROUPS[r.group])+' · '+e(r.article)+'</td><td>'+fmt(r.plan)+'</td><td>'+fmt(r.fact)+'</td><td>'+fmt(r.variance)+'</td><td>'+fmt(r.variancePct)+'</td></tr>').join("")+'</tbody></table></div>':'')+'</details>';
 }
 function panel(){
  const st=state(),d=st.detail,disabled=st.busy||!permitted()?"disabled":"",latest=d?.latest,report=latest?.report,ended=st.month<moscowMonth(),canImport=!!d&&ended&&!st.busy&&permitted();
  const template=Object.keys(FINANCE_GROUPS).map(k=>k+";"+FINANCE_GROUPS[k]+";").join("\n");
  return '<section class="card business-workspace finance-periods"><h2>Бухгалтерский отчёт и закрытие месяца</h2><p>Отдельно от ежедневного журнала. 15-е число — ориентир получения отчёта, не дата автоматического закрытия.</p>'+
  (!permitted()?"<p>Доступно владельцу и администратору организации.</p>":
  '<form data-finance-period-filter><label>Объект<select name="objectId" '+disabled+'>'+opt("","Выберите объект",st.objectId)+st.objects.map(o=>opt(o.id,o.name+(o.active?"":" (неактивен)"),st.objectId)).join("")+'</select></label><label>Месяц<input name="month" type="month" required value="'+fmtMonth(st.month)+'" '+disabled+'></label><label>Архив с<input name="from" type="month" required value="'+fmtMonth(st.from)+'" '+disabled+'></label><label>По<input name="to" type="month" required value="'+fmtMonth(st.to)+'" '+disabled+'></label><button '+disabled+'>Открыть</button></form><p role="status">'+e(st.error||(st.busy?"Загрузка…":""))+'</p>'+
  (d?'<h3>'+fmtMonth(d.month)+' · '+e(PERIOD_LABELS[d.status]||"")+'</h3>'+(d.approved?'<p>Утверждённая версия №'+d.approved.revision+' · '+e(d.approved.occurredAt)+(d.status!=="approved"?" · новая версия проходит сверку; архив хранит прежний утверждённый отчёт":"")+'</p>':'')+
   '<p>Дневные записи: '+(d.operational?.days??0)+' из '+(d.operational?.expectedDays??"—")+' дней.</p>'+
   (report?'<p>Отчёт: '+e(report.source)+' · '+e(report.documentRef)+' · '+e(report.currency)+' · '+e(report.taxBasis)+'</p>'+breakdown(report)+planPanel(st,report,disabled)+'<h3>Сверка с оперативным журналом</h3>'+compare(report,latest.operational||d.operational)+(latest.operational&&latest.operational.fingerprint!==d.operational?.fingerprint?'<p role="alert">Оперативный журнал изменился после сверки. Текущие оперативные итоги:</p>'+compare(report,d.operational):''):'')+
   (canImport?'<details data-persist-panel="finance-period-import"><summary>'+ (report?"Загрузить исправленный отчёт":"Импортировать отчёт")+'</summary><form data-finance-period-preview><label>Источник бухгалтерского отчёта<input name="source" maxlength="300" required placeholder="Бухгалтерия, отчёт за месяц"></label><label>Ссылка или номер оригинала документа<input name="documentRef" maxlength="500" required></label><label>Валюта<select name="currency">'+["RUB","USD","EUR","GBP"].map(v=>opt(v,v,"RUB")).join("")+'</select></label><label>Учёт НДС<select name="taxBasis" required>'+opt("","Выберите базу НДС","")+opt("С НДС","С НДС","")+opt("Без НДС","Без НДС","")+'</select></label><label>CSV статей (необязательно)<input type="file" name="file" accept=".csv,.txt"></label><label>Статьи (группа;название;сумма)<textarea name="lines" rows="10" maxlength="80000" placeholder="'+e(template)+'"></textarea></label><p>Коды групп: '+e(Object.keys(FINANCE_GROUPS).join(", "))+'. Все группы обязательны; если статья отсутствует, укажите 0. Расходы положительные, сторно отрицательное. Без итоговых строк.</p><label>Основание импорта / исправления<textarea name="note" maxlength="2000" required></textarea></label><button>Проверить перед импортом</button></form></details>':'')+
   (st.preview?'<h3>Предварительный просмотр</h3>'+breakdown(st.preview.report)+'<button type="button" data-finance-period-commit>Сохранить отчёт отдельной версией</button>':'')+
   (latest&&d.status==="received"?'<form data-finance-period-action="reconcile"><label>Объяснение расхождений и недостающих данных<textarea name="note" required maxlength="2000"></textarea></label><label><input type="checkbox" required> Проверены источник, объект, месяц, НДС и полнота данных; оставшиеся расхождения объяснены или приняты.</label><button '+disabled+'>Зафиксировать сверку</button></form>':'')+
   (d.reconciled&&getRole()==="owner"?'<form data-finance-period-action="approve"><label>Решение руководителя<textarea name="note" required maxlength="2000"></textarea></label><label><input type="checkbox" required> Подтверждаю закрытие месяца и утверждение версии отчёта.</label><button '+disabled+'>Утвердить отчёт и закрыть месяц</button></form>':'')+
   (d.history?.length?'<details data-persist-panel="finance-period-history"><summary>История версий и решений</summary>'+d.history.map(h=>'<details><summary>№'+h.revision+' · '+e(labels[h.action])+' · '+e(h.occurredAt)+'</summary><p>'+e(h.note)+'</p><p>'+e(h.source)+' · '+e(h.documentRef)+' · '+e(h.actorId)+'</p>'+breakdown(h.report)+(h.operational?compare(h.report,h.operational):"")+'</details>').join("")+(d.history.at(-1).revision>1?'<button type="button" data-finance-period-history="'+d.history.at(-1).revision+'">Предыдущие версии</button>':'')+'</details>':''):'')+
  '<h3>Финансовые периоды и архив закрытых месяцев</h3><div class="finance-period-table"><table><thead><tr><th>Месяц</th><th>Статус</th><th>Выручка</th><th>Чистая прибыль</th></tr></thead><tbody>'+st.archive.map(p=>'<tr><td><button type="button" class="outline-button" data-finance-period-month="'+e(p.month)+'">'+fmtMonth(p.month)+'</button></td><td>'+e(PERIOD_LABELS[p.status]||"")+(p.approved&&p.status!=="approved"?" · архив №"+p.approved.revision:"")+'</td><td>'+fmt(p.approved?.totals?.revenue)+'</td><td>'+fmt(p.approved?.totals?.netProfit)+(p.approved?" "+e(p.approved.currency):"")+'</td></tr>').join("")+'</tbody></table></div>'+
  '<details><summary>Стандарт хранения</summary><p>Ежедневные показатели и история корректировок — 5 лет; бухгалтерские отчёты — минимум 5 лет; месячные отчёты, годовые итоги и план/факт — бессрочно. Автоматическое удаление отключено.</p></details>'+ 
  (st.archive.some(p=>p.approved)?'<button type="button" class="outline-button" data-finance-period-share '+disabled+'>Сравнить закрытые периоды с ALEX</button>':''))+ '</section>';
 }
 async function save(st,action,note,report=null){
  if(!permitted()||st!==state()||st.busy||!st.detail)return;const b={action,note,report,objectId:st.objectId,month:st.month,expectedRevision:st.detail.revision};
  st.busy=true;st.error="";render();try{await api(query({}),{method:"POST",body:JSON.stringify(b)});if(state()!==st)return;st.busy=false;await load();}
  catch(err){if(state()===st){st.busy=false;st.error=fail(err);render();}}
 }
 document.addEventListener("submit",async ev=>{
  const f=ev.target;if(!permitted())return;const st=state();
  if(f.matches("[data-finance-period-filter]")){ev.preventDefault();const d=new FormData(f);void load({objectId:String(d.get("objectId")),month:d.get("month")+"-01",from:d.get("from")+"-01",to:d.get("to")+"-01"});}
  else if(f.matches("[data-finance-plan-preview]")){ev.preventDefault();if(st.busy||!st.detail?.latest?.report)return;try{st.planPreview=compareArticlePlanFact(parseAccountingLines(String(new FormData(f).get("plan"))),st.detail.latest.report);st.error="";}catch{st.planPreview=null;st.error="Проверьте план: код группы, название, сумма, отсутствие дублей.";}render();}
  else if(f.matches("[data-finance-period-preview]")){ev.preventDefault();if(st.busy)return;const d=new FormData(f),file=d.get("file");try{if(file?.size>80000)throw Error();const lines=file?.size?await file.text():String(d.get("lines"));if(state()!==st||st.busy||!f.isConnected)return;const report=validateAccountingReport({source:d.get("source"),documentRef:d.get("documentRef"),currency:d.get("currency"),taxBasis:d.get("taxBasis"),lines:parseAccountingLines(lines)});st.preview={report,note:String(d.get("note"))};st.error="";}catch{if(state()===st){st.preview=null;st.error="Не удалось проверить статьи. Используйте формат код;название;сумма, укажите все группы и не дублируйте статьи.";}}if(state()===st)render();}
  else if(f.matches("[data-finance-period-action]")){ev.preventDefault();const action=f.dataset.financePeriodAction;if(action==="approve"&&!confirm("Утвердить отчёт? Дневные записи не будут изменены."))return;void save(st,action,String(new FormData(f).get("note")));}
 });
 document.addEventListener("click",ev=>{
  if(!permitted())return;const st=state();if(st.busy)return;
  const b=ev.target.closest("[data-finance-period-month]"),h=ev.target.closest("[data-finance-period-history]");
  if(b)void load({month:b.dataset.financePeriodMonth});
  if(h)void load({},Number(h.dataset.financePeriodHistory));
  if(ev.target.closest("[data-finance-period-commit]")&&st.preview&&confirm("Сохранить бухгалтерский отчёт? Оперативный журнал не изменится."))void save(st,"import",st.preview.note,st.preview.report);
  if(ev.target.closest("[data-finance-period-share]")){
   if(st.archive.length>24){st.error="Для передачи в ALEX выберите не более 24 месяцев (или два года).";render();return;}
   const history=approvedHistory({objectId:st.objectId,objects:st.objects,periods:st.archive},st.objectId);for(const p of history.months)if(p.accuracy){p.accuracy={complete:p.accuracy.complete,days:p.accuracy.days,expectedDays:p.accuracy.expectedDays,delta:Object.fromEntries(p.accuracy.rows.map(r=>[r.key,r.delta]))};}
   const message="Сравни утверждённые бухгалтерские отчёты одного объекта по месяцам, полным кварталам и полным годам; отдельно оцени отклонения относительно зафиксированных оперативных итогов только при полной и сопоставимой базе. Не суммируй разные валюты/НДС, не заполняй пропуски нулём, не считай неполный квартал/год полным. Отметь сезонность только при достаточной истории. Версия с ожидающей корректировкой — последняя утверждённая. Данные: "+JSON.stringify({objectId:st.objectId,object:st.objects.find(o=>o.id===st.objectId)?.name,...history});
   if(message.length>12000){st.error="Слишком много данных для одного анализа; сократите период.";render();return;}share(message);
  }
 });
 function ensure(){if(activePath()!=="/finance"||!permitted())return;const st=state();if(!st.attempted&&!st.busy)queueMicrotask(()=>{if(activePath()==="/finance"&&state()===st&&!st.attempted)void load();});}
 return {panel,ensure};
}
