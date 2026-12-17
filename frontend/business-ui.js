import {BUSINESS_MODULES,BUSINESS_STATUSES,businessMetrics,validateBusinessRecord} from "./business-workspaces.js";
export function createBusinessUI({api,escape,icon,route,render,epoch,activePath,isFixture,getRole,share}){
 let states=new Map(),generation=0;
 const reset=()=>{states=new Map();generation++;};
 const date=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");};
 const state=m=>{
 if(!states.has(m)){const end=date();states.set(m,{start:end.slice(0,8)+"01",end,objectId:"",data:null,busy:false,error:"",attempted:false});}
 return states.get(m);
 };
 const permitted=()=>["owner","admin"].includes(getRole());
 const labels={invalid_record:"Проверьте поля записи и согласованность показателей.",invalid_filter:"Проверьте период (до 366 дней).",record_conflict:"Запись уже изменена. Обновите журнал перед повторным редактированием.",feature_disabled:"Раздел пока недоступен.",forbidden:"Недостаточно прав или объект неактивен."};
 const fail=e=>labels[String(e?.code||e?.message||"").split(" ·")[0]]||"Не удалось выполнить операцию. Проверьте подключение и повторите.";
 const disabled=s=>s.busy||isFixture()||!permitted()?"disabled":"";
 const fmt=v=>typeof v==="number"?v.toLocaleString("ru-RU",{maximumFractionDigits:2}):"—";
 const currency=v=>({RUB:"Рубли",USD:"Доллары США",EUR:"Евро",GBP:"Фунты стерлингов"})[v]||v;
 const option=(v,l,selected)=>`<option value="${escape(v)}" ${selected===v?"selected":""}>${escape(l)}</option>`;
 const fields=(m,p={})=>BUSINESS_MODULES[m].fields.map(f=>`<label>${escape(f.label)}${f.type==="choice"?`<select name="${f.key}" required>${f.options.map(v=>option(v,f.key==="currency"?currency(v):v,p[f.key]??f.options[0])).join("")}</select>`:f.type==="number"?`<input type="number" name="${f.key}" min="0" max="${f.max}" step="${f.integer?1:"any"}" value="${escape(p[f.key]??"")}" placeholder="Нет данных">`:f.max>160?`<textarea name="${f.key}" maxlength="${f.max}" rows="3">${escape(p[f.key]??"")}</textarea>`:`<input name="${f.key}" maxlength="${f.max}" value="${escape(p[f.key]??"")}">`}</label>`).join("");
 function form(m,s,r=null){
 const objects=s.data?.objects||[],available=objects.filter(o=>o.active||o.id===r?.objectId);
 const chosen=r?.objectId||s.objectId||"";
 return `<form data-business-save="${m}" data-id="${escape(r?.id||"")}" data-revision="${r?.revision||0}"><label>Объект<select name="objectId" required ${r?"disabled":""}>${option("","Выберите объект",chosen)}${available.map(o=>option(o.id,o.name,chosen)).join("")}</select></label>${r?`<input type="hidden" name="objectId" value="${escape(r.objectId)}">`:""}<label>Дата<input name="workDate" type="date" required value="${escape(r?.workDate||s.end)}"></label><label>Название<input name="title" maxlength="160" required value="${escape(r?.title||"")}"></label><label>Статус<select name="status">${Object.entries(BUSINESS_STATUSES).map(([v,l])=>option(v,l,r?.status||"open")).join("")}</select></label>${fields(m,r?.payload)}<p class="memory-note">Не вводите персональные данные, пароли, ключи доступа и платёжные реквизиты. Пустое число означает отсутствие данных, а не ноль.</p><button ${disabled(s)}>${r?"Сохранить изменения":"Создать запись"}</button></form>`;
 }
 function record(m,s,r){
 const o=s.data.objects.find(o=>o.id===r.objectId),metrics=businessMetrics(m,r.payload);
 return `<details class="business-record"><summary><span class="section-symbol">${icon("clipboard")}</span><div class="entity-row"><div><b>${escape(r.title)}</b><small>${escape(o?.name||"Объект")} · ${escape(r.workDate)}</small></div><span class="entity-state ${r.status==="archived"?"inactive":""}">${escape(BUSINESS_STATUSES[r.status])}</span></div></summary><dl>${BUSINESS_MODULES[m].fields.map(f=>`<dt>${escape(f.label)}</dt><dd>${escape(f.type==="number"?fmt(r.payload[f.key]):f.key==="currency"?currency(r.payload[f.key])||"—":r.payload[f.key]||"—")}</dd>`).join("")}</dl>${metrics.length?`<div class="business-metrics">${metrics.map(([label,v,u])=>`<div><small>${escape(label)}</small><b>${escape(fmt(v)+(v===null?"":u?" "+currency(u):""))}</b></div>`).join("")}</div>`:""}${r.payload?.plan?`<p>План кампании редактируется в разделе конструктора выше.</p>`:o?.active?`<details><summary>Редактировать / архивировать</summary>${form(m,s,r)}</details>`:"<p>Объект неактивен. Запись доступна только для просмотра.</p>"}</details>`;
 }
 function panel(m){
 const s=state(m),def=BUSINESS_MODULES[m],d=s.data,rows=d?.records||[];
 return `<section class="card business-workspace"><div class="section-toolbar"><div><h2>${m==="finance"?"Оперативный журнал":"Рабочий журнал"}</h2><p>${escape(def.description)}</p></div></div>
 ${!isFixture()&&!permitted()?'<p>На этом этапе доступ к журналу имеют владелец и администратор организации.</p>':`<form data-business-filter="${m}"><label>Объект<select name="objectId">${option("","Все объекты",s.objectId)}${(d?.objects||[]).map(o=>option(o.id,o.name,s.objectId)).join("")}</select></label><label>Начало<input type="date" name="start" value="${escape(s.start)}" required></label><label>Конец<input type="date" name="end" value="${escape(s.end)}" required></label><button ${disabled(s)}>Показать записи</button></form>
 <p role="status">${escape(s.error||(s.busy?"Загрузка…":isFixture()?"Учебный режим: рабочие данные недоступны.":""))}</p>
 ${d?`<div class="business-metrics"><div><small>Записи за период</small><b>${escape(String(d.total))}</b></div><div><small>Загружено</small><b>${rows.length}</b></div><div><small>Открыто среди загруженных</small><b>${rows.filter(r=>r.status==="open"||r.status==="in_progress").length}</b></div></div>
 ${d.total>rows.length?"<p>Показано не более 200 записей. Уточните период или объект.</p>":""}
 ${d.objects.some(o=>o.active)?`<details data-persist-panel="business-new-${m}"><summary>${icon("plus")} Добавить ${escape(def.record)}</summary>${form(m,s)}</details>`:'<p>Сначала зарегистрируйте активный объект.</p><a data-route="/objects" href="'+route("/objects")+'">Организация и объекты</a>'}
 <div class="business-records">${rows.map(r=>record(m,s,r)).join("")||"<p>За выбранный период записей нет.</p>"}</div>
 ${rows.length?`<button type="button" data-business-share="${m}">Подготовить сводку для АЛЕКСА</button>`:""}`:""}`}</section>`;
 }
 async function load(m,change=null){
 if(!Object.hasOwn(BUSINESS_MODULES,m)||isFixture()||!permitted())return;
 const s=state(m);if(s.busy)return;const e=epoch(),g=generation;s.busy=true;s.error="";s.attempted=true;
 if(change)Object.assign(s,change);render();
 try{const q=new URLSearchParams({start:s.start,end:s.end});if(s.objectId)q.set("objectId",s.objectId);const d=await api("/v1/business/"+m+"?"+q);if(e===epoch()&&g===generation){s.data=d;}}
 catch(err){if(e===epoch()&&g===generation){s.data=null;s.error=fail(err);}}
 finally{if(e===epoch()&&g===generation){s.busy=false;render();}}
 }
 async function save(m,f){
 const s=state(m);if(s.busy||isFixture()||!permitted())return;const e=epoch(),g=generation;
 try{const data=new FormData(f),p={};for(const field of BUSINESS_MODULES[m].fields){const raw=data.get(field.key);p[field.key]=field.type==="number"?(raw===""?null:Number(raw)):String(raw??"");}const b=validateBusinessRecord(m,{id:f.dataset.id||null,revision:Number(f.dataset.revision),objectId:data.get("objectId"),title:data.get("title"),workDate:data.get("workDate"),status:data.get("status"),payload:p});if(b.status==="archived"&&!confirm("Перевести запись в архив?"))return;s.busy=true;s.error="";await api("/v1/business/"+m,{method:"POST",body:JSON.stringify(b)});if(e!==epoch()||g!==generation)return;s.busy=false;await load(m);}
 catch(err){if(e===epoch()&&g===generation){s.busy=false;s.error=fail(err);const status=f.closest(".business-workspace")?.querySelector("[role=status]");if(status){status.textContent=s.error;status.scrollIntoView({block:"nearest"});}else render();}}
 }
 function reportPanel(){
 const s=state("__report"),d=s.data;
 return `<section class="card business-workspace"><h2>Сводка рабочих журналов</h2><p>Единый период и объект. Суммы разных валют не складываются, уникальные гости не суммируются по дням.</p>${!isFixture()&&!permitted()?"<p>Сводка доступна владельцу и администратору.</p>":`<form data-business-report><label>Объект<select name="objectId">${option("","Все объекты",s.objectId)}${(d?.objects||[]).map(o=>option(o.id,o.name,s.objectId)).join("")}</select></label><label>Начало<input type="date" name="start" value="${escape(s.start)}" required></label><label>Конец<input type="date" name="end" value="${escape(s.end)}" required></label><button ${disabled(s)}>Сформировать сводку</button></form><p role="status">${escape(s.error||(s.busy?"Загрузка…":""))}</p>${d?`<div class="report-links">${Object.entries(d.modules).map(([m,v])=>`<a class="report-link" href="${route("/"+m)}" data-route="/${m}"><span class="section-symbol">${icon("chart")}</span><div><b>${escape(BUSINESS_MODULES[m].label)}</b><small>${escape(String(v.total))} записей · ${v.records.filter(r=>r.status==="open"||r.status==="in_progress").length} открытых среди ${v.records.length} загруженных</small></div>${icon("arrow")}</a>`).join("")}</div><p>Сводка не является общим отчётом о доходах и расходах. Показатели iiko и систем лояльности рассчитываются отдельно.</p>`:""}`}</section>`;
 }
 async function loadReport(f){
 if(isFixture()||!permitted())return;
 const s=state("__report");if(s.busy)return;const d=new FormData(f),e=epoch(),g=generation;
 Object.assign(s,{objectId:String(d.get("objectId")||""),start:String(d.get("start")),end:String(d.get("end")),busy:true,error:""});render();
 try{
 const q=new URLSearchParams({start:s.start,end:s.end});if(s.objectId)q.set("objectId",s.objectId);
 const pairs=await Promise.all(Object.keys(BUSINESS_MODULES).map(async m=>[m,await api("/v1/business/"+m+"?"+q)]));
 if(e===epoch()&&g===generation)s.data={objects:pairs[0][1].objects,modules:Object.fromEntries(pairs)};
 }catch(err){if(e===epoch()&&g===generation){s.data=null;s.error=fail(err);}}
 finally{if(e===epoch()&&g===generation){s.busy=false;render();}}
 }
 document.addEventListener("submit",e=>{if(!e.target.matches("[data-business-report]"))return;e.preventDefault();void loadReport(e.target);});
 function ensure(m){if(!Object.hasOwn(BUSINESS_MODULES,m)||isFixture()||!permitted())return;const s=state(m);if(!s.attempted&&!s.busy)queueMicrotask(()=>{if(activePath()==="/"+m&&!s.attempted&&states.get(m)===s)void load(m);});}
 document.addEventListener("submit",e=>{const f=e.target,m=f.dataset.businessFilter||f.dataset.businessSave;if(!m)return;e.preventDefault();if(f.dataset.businessFilter){const d=new FormData(f);void load(m,{objectId:String(d.get("objectId")||""),start:String(d.get("start")),end:String(d.get("end"))});}else void save(m,f);});
 document.addEventListener("click",e=>{const m=e.target.closest("[data-business-share]")?.dataset.businessShare;if(!m||!permitted())return;const s=state(m),rows=s.data?.records||[];if(!rows.length)return;const counts=Object.fromEntries(Object.keys(BUSINESS_STATUSES).map(k=>[k,rows.filter(r=>r.status===k).length]));share("Проанализируй сводку журнала "+BUSINESS_MODULES[m].label+". Не объединяй валюты и разные периоды; не выполняй действий. "+JSON.stringify({start:s.start,end:s.end,objectId:s.objectId||null,total:s.data.total,loaded:rows.length,statuses:counts}));});
 return {panel,reportPanel,ensure,reset};
}
