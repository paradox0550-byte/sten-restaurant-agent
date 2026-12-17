import {FINANCE_GROUPS,FINANCE_LABELS,PERIOD_LABELS,parseAccountingLines,validateAccountingReport,comparison,moscowMonth,approvedHistory,compareArticlePlanFact,ARTICLE_GROUPS,ARTICLE_CATALOG,readStenWorkbook,reportTotals,variance} from "./finance-periods.js";
export function createFinancePeriodsUI({api,escape,render,epoch,activePath,isFixture,getRole,share}){
 let s={epoch:-1};
 const permitted=()=>!isFixture()&&["owner","admin"].includes(getRole());
 function state(){if(s.epoch!==epoch()){const now=moscowMonth();s={epoch:epoch(),month:now,from:now.slice(0,4)+"-01-01",to:now,objectId:"",objects:[],archive:[],detail:null,busy:false,attempted:false,error:"",preview:null,planPreview:null,importDraft:null};}return s;}
 const e=escape,fmt=n=>typeof n==="number"?n.toLocaleString("ru-RU",{maximumFractionDigits:2}):"—";
 const fmtMonth=m=>m.slice(0,7),opt=(v,label,selected)=>'<option value="'+e(v)+'" '+(v===selected?"selected":"")+'>'+e(label)+'</option>';
 const labels={import:"Импорт отчёта",reconcile:"Сверка",approve:"Утверждение"};
 const errors={invalid_record:"Проверьте данные, заполненность всех групп, валюту и НДС. Отчёт можно представить только за завершившийся месяц.",invalid_filter:"Проверьте месяцы архива (не более 120 месяцев).",record_conflict:"Данные изменились. Обновите период и повторите сверку.",forbidden:"Недостаточно прав. Утверждение доступно владельцу.",feature_disabled:"Месячный регистр пока не активирован на сервере."};
 const fail=err=>errors[err?.code]||"Не удалось выполнить операцию. Проверьте данные и подключение.";
 const query=(p)=>"/v1/business/finance-periods?"+new URLSearchParams(p);
 async function load(change={},before=null){
  if(!permitted())return;const st=state();if(st.busy)return;
  Object.assign(st,change,{busy:true,attempted:true,error:"",preview:null,planPreview:null,importDraft:null});st.detail=null;st.archive=[];render();
  try{
   let data=await api(query({from:st.from,to:st.to,...(st.objectId?{objectId:st.objectId}:{})}));
   if(state()!==st)return;st.objects=data.objects||[];
   if(!st.objectId&&st.objects.filter(o=>o.active).length===1){st.objectId=st.objects.find(o=>o.active).id;data=await api(query({from:st.from,to:st.to,objectId:st.objectId}));if(state()!==st)return;}
   st.archive=data.periods||[];
   if(st.objectId){const detail=await api(query({from:st.month,to:st.month,objectId:st.objectId,details:"1",...(before!==null?{beforeRevision:before}:{})}));if(state()!==st)return;st.detail=detail.periods?.[0]||null;}
  }catch(err){if(state()===st)st.error=fail(err);}
  finally{if(state()===st){st.busy=false;if(activePath()==="/finance")render();}}
 }
 const totals=reportTotals;
 function breakdown(report){
  const t=totals(report),p=totals(report,"planAmount"),hasPlan=report.lines.some(l=>typeof l.planAmount==="number"),row=(label,k,plan,fact,detail=false)=>'<tr'+(detail?'':' class="finance-total-row"')+'><'+(detail?'td':'th')+'>'+e(label)+'</'+(detail?'td':'th')+'>'+ (hasPlan?'<td>'+fmt(plan)+'</td>':'')+'<td>'+fmt(fact)+'</td>'+(hasPlan?'<td>'+fmt(variance(k,plan,fact))+'</td>':'')+'<td>'+(t.revenue>0&&typeof fact==="number"?fmt(fact/t.revenue*100)+"%":"—")+'</td></tr>';
  return '<p class="finance-table-hint">'+(hasPlan?"Отклонение: доходы и прибыль — факт минус план, расходы — план минус факт. Пустая сумма — нет данных.":"План не указан. Суммы отчёта, отдельно от оперативного журнала.")+'</p><div class="finance-period-table"><table><thead><tr><th scope="col">Статья</th>'+(hasPlan?'<th scope="col">План</th>':'')+'<th scope="col">Факт</th>'+(hasPlan?'<th scope="col">Отклонение</th>':'')+'<th scope="col">% выручки</th></tr></thead><tbody>'+Object.entries(FINANCE_GROUPS).map(([k,label])=>row(label,k,p[k],t[k])+report.lines.filter(l=>l.group===k).map(l=>row((l.code?l.code+" · ":"")+l.article,k,l.planAmount,l.amount,true)).join("")).join("")+["operatingProfit","netProfit"].map(k=>row(FINANCE_LABELS[k],k,p[k],t[k])).join("")+'</tbody></table></div>'+ (report.lines.some(l=>l.group==="information")?'<details><summary>Справочно · исключено из расчёта</summary>'+report.lines.filter(l=>l.group==="information").map(l=>'<p>'+e(l.article)+' · '+fmt(l.amount)+' · '+e(l.reason)+'</p>').join("")+'</details>':'');
 }
 function catalogPanel(){
  const sections=[...new Set(ARTICLE_CATALOG.map(x=>x.section))];
  return '<section class="card finance-catalog"><h2>Справочник финансовых статей</h2><p>123 базовые статьи. Стабильные коды; классификация уточняется при импорте. Сумм и данных ресторанов здесь нет.</p>'+sections.map(section=>{const rows=ARTICLE_CATALOG.filter(x=>x.section===section);return '<details><summary>'+e(section)+' · '+rows.length+'</summary><div class="finance-period-table"><table><thead><tr><th>Код</th><th>Статья</th><th>Группа</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+e(r.code)+'</td><td>'+e(r.article)+'</td><td>'+e(ARTICLE_GROUPS[r.group]||"Уточнить")+'</td></tr>').join("")+'</tbody></table></div></details>';}).join("")+'</section>';
 }
 function compare(report,op){
  const c=comparison({...report,totals:totals(report)},op);
  return '<p>Оперативный журнал: '+c.days+' из '+(c.expectedDays??"—")+' дней. '+(!c.compatible?"Нет сопоставимой валюты/базы НДС.":!c.complete?"Неполный период: расхождение не рассчитывается.":"Разница = бухгалтерия − оперативные данные; % от бухгалтерской суммы.")+'</p><div class="finance-period-table"><table><thead><tr><th>Показатель</th><th>Оперативные</th><th>Бухгалтерские</th><th>Разница</th><th>Δ %</th></tr></thead><tbody>'+c.rows.map(r=>'<tr><th>'+e(FINANCE_LABELS[r.key])+'</th><td>'+fmt(r.daily)+'</td><td>'+fmt(r.book)+'</td><td>'+fmt(r.delta)+'</td><td>'+fmt(r.relative)+'</td></tr>').join("")+'</tbody></table></div>';
 }
 function planPanel(st,report,disabled){
  return '<details data-persist-panel="finance-period-plan"><summary>План / факт по статьям (предпросмотр)</summary><p>Введите план для того же объекта, месяца, валюты и базы НДС. Формат: группа;название;сумма. Этот отдельный предпросмотр не сохраняется. Для архива импортируйте план в составе отчёта. Пустые и отсутствующие строки не заменяются нулём. Положительное отклонение — благоприятное.</p><form data-finance-plan-preview><label>План CSV<textarea name="plan" rows="7" maxlength="80000" required></textarea></label><label><input type="checkbox" required> Подтверждаю совпадение объекта, периода, валюты и базы НДС.</label><button '+disabled+'>Сравнить план и факт</button></form>'+(st.planPreview?'<div class="finance-period-table"><table><thead><tr><th>Статья</th><th>План</th><th>Факт</th><th>Отклонение</th><th>Δ %</th></tr></thead><tbody>'+st.planPreview.map(r=>'<tr><td>'+e(FINANCE_GROUPS[r.group])+' · '+e(r.article)+'</td><td>'+fmt(r.plan)+'</td><td>'+fmt(r.fact)+'</td><td>'+fmt(r.variance)+'</td><td>'+fmt(r.variancePct)+'</td></tr>').join("")+'</tbody></table></div>':'')+'</details>';
 }
 function panel(){
  const st=state(),d=st.detail,disabled=st.busy||!permitted()?"disabled":"",latest=d?.latest,report=latest?.report,ended=st.month<moscowMonth(),canImport=!!d&&ended&&!st.busy&&permitted();
  const draft=st.importDraft;
  const template=Object.keys(FINANCE_GROUPS).map(k=>k+";"+FINANCE_GROUPS[k]+";").join("\n");
  return '<section class="card business-workspace finance-periods"><h2>Бухгалтерский отчёт и закрытие месяца</h2><p>Отдельно от ежедневного журнала. 15-е число — ориентир получения отчёта, не дата автоматического закрытия.</p>'+
  (!permitted()?"<p>Доступно владельцу и администратору организации.</p>":
  '<form data-finance-period-filter><label>Объект<select name="objectId" '+disabled+'>'+opt("","Выберите объект",st.objectId)+st.objects.map(o=>opt(o.id,o.name+(o.active?"":" (неактивен)"),st.objectId)).join("")+'</select></label><label>Месяц<input name="month" type="month" required value="'+fmtMonth(st.month)+'" '+disabled+'></label><label>Архив с<input name="from" type="month" required value="'+fmtMonth(st.from)+'" '+disabled+'></label><label>По<input name="to" type="month" required value="'+fmtMonth(st.to)+'" '+disabled+'></label><button '+disabled+'>Открыть</button></form><p role="status">'+e(st.error||(st.busy?"Загрузка…":""))+'</p>'+
  (d?'<h3>'+fmtMonth(d.month)+' · '+e(PERIOD_LABELS[d.status]||"")+'</h3>'+(d.approved?'<p>Утверждённая версия №'+d.approved.revision+' · '+e(d.approved.occurredAt)+(d.status!=="approved"?" · новая версия проходит сверку; архив хранит прежний утверждённый отчёт":"")+'</p>':'')+
   '<p>Дневные записи: '+(d.operational?.days??0)+' из '+(d.operational?.expectedDays??"—")+' дней.</p>'+
   (report?'<p>Отчёт: '+e(report.source)+' · '+e(report.documentRef)+' · '+e(report.currency)+' · '+e(report.taxBasis)+'</p>'+breakdown(report)+planPanel(st,report,disabled)+'<h3>Сверка с оперативным журналом</h3>'+compare(report,latest.operational||d.operational)+(latest.operational&&latest.operational.fingerprint!==d.operational?.fingerprint?'<p role="alert">Оперативный журнал изменился после сверки. Текущие оперативные итоги:</p>'+compare(report,d.operational):''):'')+
   (canImport?'<details data-persist-panel="finance-period-import"><summary>'+ (report?"Загрузить исправленный отчёт":"Импортировать отчёт")+'</summary><form data-finance-period-preview><label>Источник бухгалтерского отчёта<input name="source" maxlength="300" required placeholder="Бухгалтерия, отчёт за месяц" value="'+e(draft?.source||"")+'"></label><label>Ссылка или номер оригинала документа<input name="documentRef" maxlength="500" required value="'+e(draft?.documentRef||"")+'"></label><label>Валюта<select name="currency">'+["RUB","USD","EUR","GBP"].map(v=>opt(v,v,draft?.currency||"RUB")).join("")+'</select></label><label>Учёт НДС<select name="taxBasis" required>'+opt("","Выберите базу НДС","")+opt("С НДС","С НДС",draft?.taxBasis||"")+opt("Без НДС","Без НДС",draft?.taxBasis||"")+'</select></label><label>Файл CSV или Excel (STEN_Export)<input type="file" name="file" accept=".csv,.txt,.xlsx"></label><label>Статьи отчёта (CSV)<textarea name="lines" rows="12" maxlength="80000" placeholder="'+e(template)+'">'+e(draft?.lines||"")+'</textarea></label><p>Форматы: group;article;amount или group;article;amount;plan;code;section;reason (с заголовком). Коды групп: '+e(Object.keys(ARTICLE_GROUPS).join(", "))+'. Нули только подтверждённые. Справочные строки: information и причина. Итоги не импортируются.</p><label>Основание импорта / исправления<textarea name="note" maxlength="2000" required>'+e(draft?.note||"")+'</textarea></label>'+(draft?.workbook?'<p class="finance-import-status">Источник: '+e(draft.workbook.scope)+' · '+draft.workbook.rows.length+' статей; нет факта: '+draft.workbook.missing+', уточнить группу: '+draft.workbook.unmapped+', нулей без подтверждения: '+draft.workbook.uncertainZeros+'. Итоги исключены. Исправьте черновик, не переносите суммы одного объекта в другой. Для отсутствующих групп добавьте явные подтверждённые нули.</p>':'')+'<label><input type="checkbox" name="confirmScope" required> Подтверждаю объект, месяц, валюту, учёт НДС, полный состав и классификацию статей (включая исключения и нули).</label><button>Проверить перед импортом</button></form></details>':'')+
   (st.preview?'<h3>Предварительный просмотр</h3>'+breakdown(st.preview.report)+'<button type="button" data-finance-period-commit>Сохранить отчёт отдельной версией</button>':'')+
   (latest&&d.status==="received"?'<form data-finance-period-action="reconcile"><label>Объяснение расхождений и недостающих данных<textarea name="note" required maxlength="2000"></textarea></label><label><input type="checkbox" required> Проверены источник, объект, месяц, НДС, метод учёта (начисление/оплата) и полнота данных; оставшиеся расхождения объяснены или приняты.</label><button '+disabled+'>Зафиксировать сверку</button></form>':'')+
   (d.reconciled&&getRole()==="owner"?'<form data-finance-period-action="approve"><label>Решение руководителя<textarea name="note" required maxlength="2000"></textarea></label><label><input type="checkbox" required> Подтверждаю закрытие месяца и утверждение версии отчёта.</label><button '+disabled+'>Утвердить отчёт и закрыть месяц</button></form>':'')+
   (d.history?.length?'<details data-persist-panel="finance-period-history"><summary>История версий и решений</summary>'+d.history.map(h=>'<details><summary>№'+h.revision+' · '+e(labels[h.action])+' · '+e(h.occurredAt)+'</summary><p>'+e(h.note)+'</p><p>'+e(h.source)+' · '+e(h.documentRef)+' · '+e(h.actorId)+'</p>'+breakdown(h.report)+(h.operational?compare(h.report,h.operational):"")+'</details>').join("")+(d.history.at(-1).revision>1?'<button type="button" data-finance-period-history="'+d.history.at(-1).revision+'">Предыдущие версии</button>':'')+'</details>':''):'')+
  '<h3>Финансовые периоды и архив закрытых месяцев</h3><div class="finance-period-table"><table><thead><tr><th>Месяц</th><th>Статус</th><th>Выручка · план</th><th>Выручка · факт</th><th>Чистая прибыль</th></tr></thead><tbody>'+st.archive.map(p=>'<tr><td><button type="button" class="outline-button" data-finance-period-month="'+e(p.month)+'">'+fmtMonth(p.month)+'</button></td><td>'+e(PERIOD_LABELS[p.status]||"")+(p.approved&&p.status!=="approved"?" · архив №"+p.approved.revision:"")+'</td><td>'+fmt(p.approved?.totals?.planTotals?.revenue)+'</td><td>'+fmt(p.approved?.totals?.revenue)+'</td><td>'+fmt(p.approved?.totals?.netProfit)+(p.approved?" "+e(p.approved.currency):"")+'</td></tr>').join("")+'</tbody></table></div>'+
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
  else if(f.matches("[data-finance-period-preview]")){
   ev.preventDefault();if(st.busy)return;const d=new FormData(f),file=d.get("file");
   const meta={source:String(d.get("source")),documentRef:String(d.get("documentRef")),currency:String(d.get("currency")),taxBasis:String(d.get("taxBasis")),note:String(d.get("note")),lines:String(d.get("lines")),workbook:st.importDraft?.workbook||null};
   st.preview=null;st.importDraft=meta;
   try{
    if(file?.size&&/\.xlsx$/i.test(file.name)){
     const workbook=await readStenWorkbook(file,{month:st.month,currency:meta.currency,ExcelJS:globalThis.ExcelJS});
     if(state()!==st||st.busy||!f.isConnected)return;
     st.importDraft={...meta,lines:workbook.lines,workbook};st.error="Проверьте черновик Excel: недостающие данные и неоднозначные статьи не заполнены автоматически.";render();return;
    }
    if(file?.size>80000)throw Error("invalid_report");
    const lines=file?.size?await file.text():meta.lines;if(state()!==st||st.busy||!f.isConnected)return;
    st.importDraft={...meta,lines};
    if(!d.has("confirmScope"))throw Error("invalid_scope");
    if(meta.workbook&&meta.workbook.currency!==meta.currency)throw Error("invalid_scope");
    const source=meta.workbook?meta.source+" · код источника: "+meta.workbook.scope:meta.source;
    const report=validateAccountingReport({source,documentRef:meta.documentRef,currency:meta.currency,taxBasis:meta.taxBasis,lines:parseAccountingLines(lines)});
    st.preview={report,note:meta.note};st.error="";
   }catch(err){
    if(state()===st){st.preview=null;st.error=err?.message==="duplicate_utilities"?"Коммунальные расходы указаны одновременно общей суммой и детализацией. Уберите дубли.":err?.message==="missing_group"?"Нет обязательных групп. Добавьте статьи или явно подтверждённый ноль для отсутствующей группы.":err?.message==="invalid_scope"?"Проверьте месяц, код источника и подтверждение области учёта.":"Не удалось проверить файл или статьи. Проверьте формат, даты, группы, фактические суммы, знаки и уникальность кодов.";}
   }
   if(state()===st)render();
  }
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
 return {panel,ensure,catalogPanel};
}
