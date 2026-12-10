const PREFIX = "dumich.workspace.v1";
let fallbackStore = {};
let editing = null;
let notice = "";

const defs = {
  objects: {title:"Объекты",eyebrow:"УПРАВЛЕНИЕ СЕТЬЮ",description:"Реестр ресторанов, кафе, отелей и производственных площадок.",fields:[
    ["name","Название объекта","text",true],["city","Город","text"],["format","Формат","select",false,["Ресторан","Кафе","Бистро","Отель","Производство","Другое"]],["manager","Ответственный руководитель","text"],["status","Статус","select",false,["Работает","Подготовка","Приостановлен"]]
  ]},
  operations:{title:"Операционный контроль",eyebrow:"СТАНДАРТЫ И АУДИТЫ",description:"Журнал проверок, отклонений и корректирующих действий.",fields:[
    ["title","Проверка или отклонение","text",true],["object","Объект","text"],["area","Направление","select",false,["Открытие смены","Сервис","Кухня","Санитария и HACCP","Касса","Склад и маркировка","Персонал","Безопасность"]],["priority","Приоритет","select",false,["Низкий","Обычный","Высокий","Критический"]],["due","Срок","date"],["status","Статус","select",false,["Открыто","В работе","На проверке","Закрыто"]],["note","Комментарий","textarea"]
  ]},
  finance:{title:"Финансы",eyebrow:"УПРАВЛЕНЧЕСКИЙ УЧЁТ",description:"Журнал ручного ввода выручки и расходов. Не является выгрузкой из iiko или бухгалтерии.",fields:[
    ["kind","Тип операции","select",true,["Выручка","Расход"]],["category","Статья","text",true],["amount","Сумма, ₽","number",true],["date","Дата","date",true],["object","Объект","text"],["note","Комментарий","textarea"]
  ]},
  people:{title:"Персонал",eyebrow:"КОМАНДА И ОТВЕТСТВЕННОСТЬ",description:"Справочник сотрудников и руководителей. Не заменяет кадровую систему.",fields:[
    ["name","ФИО","text",true],["role","Должность / роль","text",true],["object","Объект","text"],["contact","Рабочий контакт","text"],["status","Статус","select",false,["Работает","Отпуск","Больничный","Неактивен"]]
  ]},
  tasks:{title:"Задачи",eyebrow:"КОНТРОЛЬ ИСПОЛНЕНИЯ",description:"Поручения с ответственными, сроками и приоритетами. Записи не синхронизируются с YouGile.",fields:[
    ["title","Формулировка задачи","text",true],["object","Объект","text"],["assignee","Ответственный","text"],["due","Срок исполнения","date"],["priority","Приоритет","select",false,["Низкий","Обычный","Высокий","Критический"]],["status","Статус","select",false,["Новая","В работе","На проверке","Выполнена"]]
  ]},
  knowledge:{title:"База знаний",eyebrow:"СТАНДАРТЫ И ДОКУМЕНТЫ",description:"Локальный каталог регламентов, инструкций и рабочих заметок. Общая публикация и вложения не подключены.",fields:[
    ["title","Название документа","text",true],["category","Категория","select",false,["Стандарт сервиса","Операционная процедура","HACCP и санитария","Финансы","Персонал","Обучение","Другое"]],["object","Объект / область применения","text"],["content","Содержание или ссылка","textarea",true]
  ]},
  integrations:{title:"Интеграции",eyebrow:"ПОДКЛЮЧЕНИЕ СИСТЕМ",description:"План подключения систем и распределение ответственности. Фактический статус соединения подтверждается только технической проверкой.",fields:[
    ["provider","Система","select",true,["iiko","YouGile","Gmail","Google Forms","Dropbox","Google Calendar","Другое"]],["owner","Ответственный","text"],["nextStep","Следующий шаг","text",true],["due","Плановая дата","date"],["note","Комментарий","textarea"]
  ]}
};

function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function(c) {
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  });
}
function key(scope) { return PREFIX + ":" + encodeURIComponent(String(scope || "local")); }
function read(scope) {
  try {
    const raw = localStorage.getItem(key(scope));
    const value = raw ? JSON.parse(raw) : {};
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (error) {
    notice = "Локальное хранилище недоступно: " + error.message;
    return fallbackStore[key(scope)] || {};
  }
}
function write(scope, store) {
  try {
    localStorage.setItem(key(scope), JSON.stringify(store));
    notice = "Сохранено в этом браузере. На сервер данные не отправлялись.";
  } catch (error) {
    fallbackStore[key(scope)] = store;
    notice = "Не удалось сохранить в браузере: " + error.message;
  }
}
function records(route, scope) {
  const store = read(scope);
  return Array.isArray(store[route]) ? store[route] : [];
}
function fieldHtml(field, value) {
  const name=field[0], label=field[1], type=field[2], required=field[3], options=field[4] || [];
  const val=esc(value || "");
  if (type === "textarea") return '<label class="workspace-field workspace-field--wide">'+label+'<textarea name="'+name+'" rows="4" '+(required?"required":"")+'>'+val+'</textarea></label>';
  if (type === "select") return '<label class="workspace-field">'+label+'<select name="'+name+'" '+(required?"required":"")+'><option value="">Не выбрано</option>'+options.map(function(option){return '<option value="'+esc(option)+'" '+(value===option?"selected":"")+'>'+esc(option)+'</option>';}).join("")+'</select></label>';
  return '<label class="workspace-field">'+label+'<input name="'+name+'" type="'+type+'" value="'+val+'" '+(required?"required":"")+' '+(type==="number"?'min="0.01" step="0.01"':"")+'></label>';
}
function formHtml(route, def, record) {
  const values=record || {}, isEditing=Boolean(record);
  return '<section class="card workspace-form-card"><div class="section-head"><div><span class="eyebrow">'+(isEditing?"ИЗМЕНЕНИЕ ЗАПИСИ":"НОВАЯ ЗАПИСЬ")+'</span><h2>'+(isEditing?"Редактировать":"Добавить в реестр")+'</h2></div>'+(isEditing?'<button class="subtle-button" type="button" data-ws-action="cancel">Отмена</button>':"")+'</div><form id="workspace-record-form" data-ws-route="'+route+'" class="workspace-record-form">'+def.fields.map(function(field){return fieldHtml(field,values[field[0]]);}).join("")+'<div class="workspace-form-actions"><button class="auth-submit" type="submit">'+(isEditing?"Сохранить изменения":"Добавить запись")+'</button></div></form></section>';
}
function cardHtml(route, def, record) {
  const titleField=def.fields.find(function(field){return ["title","name","provider","category","kind"].includes(field[0]);});
  const title=record[titleField ? titleField[0] : "title"] || "Запись";
  const status=record.status || (route==="integrations"?"Планируется · не подключено":"");
  const searchText=def.fields.map(function(field){return record[field[0]] || "";}).join(" ").toLocaleLowerCase("ru");
  const details=def.fields.filter(function(field){return field[0] !== (titleField && titleField[0]) && record[field[0]];}).map(function(field){
    const value=field[2]==="textarea" ? String(record[field[0]]).slice(0,180) : record[field[0]];
    return '<div class="workspace-detail"><span>'+field[1]+'</span><b>'+esc(value)+'</b></div>';
  }).join("");
  const advance=(route==="tasks" || route==="operations")?'<button type="button" class="subtle-button" data-ws-action="advance" data-record-id="'+esc(record.id)+'">Сменить статус</button>':"";
  return '<article class="card workspace-record" data-ws-card data-search-text="'+esc(searchText)+'" data-status="'+esc(record.status||"")+'" data-due="'+esc(record.due||"")+'"><div class="workspace-record-head"><div><h3>'+esc(title)+'</h3>'+(status?'<span class="workspace-status">'+esc(status)+'</span>':"")+'</div><div class="workspace-record-actions"><button type="button" data-ws-action="edit" data-record-id="'+esc(record.id)+'">Изменить</button><button type="button" class="danger-action" data-ws-action="delete" data-record-id="'+esc(record.id)+'">Удалить</button></div></div><div class="workspace-details">'+details+'</div>'+advance+'</article>';
}
function money(value) {
  return new Intl.NumberFormat("ru-RU",{style:"currency",currency:"RUB",maximumFractionDigits:0}).format(value || 0);
}
function analytics(scope, paths) {
  const finance=records("finance",scope), tasks=records("tasks",scope), ops=records("operations",scope);
  const revenue=finance.filter(function(x){return x.kind==="Выручка";}).reduce(function(sum,x){return sum+Number(x.amount||0);},0);
  const expenses=finance.filter(function(x){return x.kind==="Расход";}).reduce(function(sum,x){return sum+Number(x.amount||0);},0);
  const open=tasks.filter(function(x){return x.status!=="Выполнена";}).length;
  const overdue=tasks.filter(function(x){return x.status!=="Выполнена"&&x.due&&x.due<new Date().toISOString().slice(0,10);}).length;
  const openOps=ops.filter(function(x){return x.status!=="Закрыто";}).length;
  const recent=finance.slice(0,8).map(function(x){return '<div class="workspace-detail"><span>'+esc(x.date||"Без даты")+' · '+esc(x.object||"Без объекта")+' · '+esc(x.category||"Без статьи")+'</span><b>'+(x.kind==="Расход"?"−":"+")+money(Number(x.amount||0))+'</b></div>';}).join("");
  return '<main class="workspace data-workspace"><div class="page-heading"><div class="eyebrow">ПОКАЗАТЕЛИ И ДИНАМИКА</div><h1>Аналитика</h1></div><p class="welcome-subtitle">Расчёты только по вручную внесённым локальным записям. Это не официальная отчётность.</p><div class="workspace-local-note">ЛОКАЛЬНЫЕ ДАННЫЕ · НЕТ ВЫГРУЗКИ ИЗ iiko</div><section class="analytics-kpi-grid"><article class="card"><span>ВНЕСЁННАЯ ВЫРУЧКА</span><b>'+money(revenue)+'</b><small>'+finance.filter(function(x){return x.kind==="Выручка";}).length+' операций</small></article><article class="card"><span>ВНЕСЁННЫЕ РАСХОДЫ</span><b>'+money(expenses)+'</b><small>'+finance.filter(function(x){return x.kind==="Расход";}).length+' операций</small></article><article class="card"><span>РАЗНИЦА</span><b>'+money(revenue-expenses)+'</b><small>Выручка минус расходы</small></article><article class="card"><span>ОТКРЫТЫЕ ЗАДАЧИ</span><b>'+open+'</b><small>'+overdue+' просрочено</small></article><article class="card"><span>ОТКРЫТЫЕ ПРОВЕРКИ</span><b>'+openOps+'</b><small>Из '+ops.length+' записей</small></article></section><section class="card analytics-breakdown"><div class="section-head"><div><span class="eyebrow">ИСТОЧНИК РАСЧЁТА</span><h2>Последние финансовые записи</h2></div><a class="text-link" href="'+(paths.finance||"#")+'" data-route="'+(paths.finance||"")+'">Открыть финансы →</a></div>'+(recent || '<div class="workspace-empty"><b>Нет финансовых записей</b><p>Добавьте операции в разделе «Финансы».</p><a href="'+(paths.finance||"#")+'" data-route="'+(paths.finance||"")+'">Перейти к финансам →</a></div>')+'</section></main>';
}
function home(scope, paths) {
  const objects=records("objects",scope), tasks=records("tasks",scope), finance=records("finance",scope), ops=records("operations",scope);
  const revenue=finance.filter(function(x){return x.kind==="Выручка";}).reduce(function(s,x){return s+Number(x.amount||0);},0);
  const expenses=finance.filter(function(x){return x.kind==="Расход";}).reduce(function(s,x){return s+Number(x.amount||0);},0);
  const open=tasks.filter(function(x){return x.status!=="Выполнена";});
  const overdue=open.filter(function(x){return x.due&&x.due<new Date().toISOString().slice(0,10);});
  const openOps=ops.filter(function(x){return x.status!=="Закрыто";});
  const kpi=function(label,value,note){return '<article class="card kpi-card"><div class="kpi-top"><span>'+label+'</span></div><div class="kpi-empty">'+value+'</div><p>'+note+'</p><span class="source-note">Локальные записи</span></article>';};
  return '<main class="workspace"><section class="welcome-row"><div><div class="page-heading"><div class="eyebrow">ОБЩИЙ ОБЗОР</div><h1>Добрый день.</h1></div><p class="welcome-subtitle">Сводка по данным, внесённым в рабочее пространство.</p></div></section><section class="kpi-grid">'+kpi("ВНЕСЁННАЯ ВЫРУЧКА",money(revenue),finance.length+" финансовых операций")+kpi("ОБЪЕКТЫ",String(objects.length),"В локальном реестре")+kpi("ОТКРЫТЫЕ ЗАДАЧИ",String(open.length),overdue.length+" просрочено")+kpi("ОТКРЫТЫЕ ПРОВЕРКИ",String(openOps.length),ops.length+" проверок")+'</section><section class="dashboard-grid"><article class="card focus-card"><div class="section-head"><div><span class="eyebrow">КОНТРОЛЬ ИСПОЛНЕНИЯ</span><h2>Сегодня в фокусе</h2></div></div>'+(open.length?open.slice(0,5).map(function(x){return '<div class="workspace-detail"><span>'+esc(x.title)+'</span><b>'+esc(x.due||x.status||"Без срока")+'</b></div>';}).join(""):'<div class="workspace-empty"><b>Задач пока нет</b><p>Создайте поручение и назначьте ответственного.</p><a href="'+(paths.tasks||"#")+'" data-route="'+(paths.tasks||"")+'">Перейти к задачам →</a></div>')+'</article><article class="card focus-card"><div class="section-head"><div><span class="eyebrow">ФИНАНСЫ</span><h2>Ручной учёт</h2></div><a href="'+(paths.analytics||"#")+'" data-route="'+(paths.analytics||"")+'" class="text-link">Аналитика →</a></div><div class="workspace-detail"><span>Выручка</span><b>'+money(revenue)+'</b></div><div class="workspace-detail"><span>Расходы</span><b>'+money(expenses)+'</b></div><div class="workspace-detail"><span>Разница</span><b>'+money(revenue-expenses)+'</b></div><p class="workspace-disclaimer">Не является отчётом из учётной системы.</p></article></section><footer class="workspace-footer">DUMICH AI <span>Локальные записи не синхронизируются с сервером.</span></footer></main>';
}
export function renderWorkspace(route, context) {
  const scope=context && context.scope || "local";
  if (editing && editing.route!==route) editing=null;
  if (route==="home") return home(scope,context && context.paths || {});
  if (route==="analytics") return analytics(scope,context && context.paths || {});
  const def=defs[route];
  if (!def) return '<main class="workspace"><section class="card placeholder-card"><h1>Страница не найдена</h1><p>Маршрут отсутствует в реестре.</p></section></main>';
  const list=records(route,scope);
  const record=editing && editing.route===route ? list.find(function(x){return x.id===editing.id;}) : null;
  let catalog="";
  if (route==="integrations") {
    const providers=["iiko","YouGile","Gmail","Google Forms","Dropbox","Google Calendar"];
    catalog='<section class="integration-catalog">'+providers.map(function(provider){return '<article class="card integration-card"><div><span class="eyebrow">ВНЕШНЯЯ СИСТЕМА</span><h2>'+provider+'</h2></div><span class="workspace-status workspace-status--muted">Не подключено / не проверено</span><button type="button" class="subtle-button" data-ws-provider="'+provider+'">Добавить в план</button></article>';}).join("")+'</section>';
  }
  return '<main class="workspace data-workspace"><div class="page-heading"><div class="eyebrow">'+def.eyebrow+'</div><h1>'+def.title+'</h1></div><p class="welcome-subtitle">'+def.description+'</p><div class="workspace-local-note">ЛОКАЛЬНОЕ РАБОЧЕЕ ПРОСТРАНСТВО · НЕ СИНХРОНИЗИРУЕТСЯ С СЕРВЕРОМ</div>'+(notice?'<p class="workspace-message" role="status">'+esc(notice)+'</p>':"")+catalog+formHtml(route,def,record)+'<section class="workspace-list"><div class="section-head"><div><span class="eyebrow">'+(route==="integrations"?"ПЛАН ПОДКЛЮЧЕНИЙ":"РЕЕСТР")+'</span><h2>'+(route==="integrations"?"Ответственные и следующие шаги":def.title)+'</h2></div><span class="subtle-count">'+list.length+' записей</span></div><div class="workspace-tools"><label class="workspace-search">Поиск по записям<input type="search" data-ws-search placeholder="Название, объект, ответственный…" autocomplete="off"></label>'+(route==="tasks"||route==="operations"?'<label class="workspace-filter">Статус<select data-ws-status-filter><option value="all">Все статусы</option><option value="open">Только открытые</option><option value="closed">Закрытые</option><option value="overdue">Просроченные</option></select></label>':"")+'<button type="button" class="subtle-button" data-ws-action="export">Экспорт CSV</button></div><div class="workspace-empty" data-ws-no-results hidden><b>Ничего не найдено</b><p>Измените поисковый запрос или фильтр.</p></div>'+(list.length?list.map(function(x){return cardHtml(route,def,x);}).join(""):'<div class="workspace-empty"><b>Пока нет записей</b><p>Добавьте первую запись — она появится в этом реестре.</p></div>')+'</section></main>';
}
function exportCsv(route, list, def) {
  const headers=def.fields.map(function(field){return field[1];});
  const rows=list.map(function(item){return def.fields.map(function(field){return item[field[0]]==null?"":item[field[0]];});});
  const csv="\uFEFF"+[headers,...rows].map(function(row){return row.map(function(value){return '"'+String(value).replace(/"/g,'""')+'"';}).join(";");}).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8;"});
  const url=URL.createObjectURL(blob), link=document.createElement("a");
  link.href=url;link.download="dumich-"+route+"-"+new Date().toISOString().slice(0,10)+".csv";
  document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
}
export function handleWorkspaceFilter(event) {
  const target=event.target;
  if (!target || (!target.matches("[data-ws-search]")&&!target.matches("[data-ws-status-filter]"))) return false;
  const section=target.closest(".workspace-list");
  if (!section) return false;
  const query=(section.querySelector("[data-ws-search]")?.value||"").trim().toLocaleLowerCase("ru");
  const filter=section.querySelector("[data-ws-status-filter]")?.value||"all";
  const today=new Date().toISOString().slice(0,10);
  let visible=0;
  section.querySelectorAll("[data-ws-card]").forEach(function(card){
    const text=card.dataset.searchText||"", status=card.dataset.status||"", due=card.dataset.due||"";
    const textMatch=!query||text.includes(query);
    const statusMatch=filter==="all"||(filter==="closed"&&(status==="Закрыто"||status==="Выполнена"))||(filter==="open"&&status!=="Закрыто"&&status!=="Выполнена")||(filter==="overdue"&&due&&due<today&&status!=="Закрыто"&&status!=="Выполнена");
    card.hidden=!(textMatch&&statusMatch);
    if (!card.hidden) visible++;
  });
  const empty=section.querySelector("[data-ws-no-results]");
  if (empty) empty.hidden=visible!==0;
  return true;
}
export function handleWorkspaceClick(event, context) {
  const scope=context && context.scope || "local";
  const provider=event.target.closest("[data-ws-provider]");
  if (provider) {
    editing=null;
    if (context && context.render) context.render();
    const select=document.querySelector('#workspace-record-form [name="provider"]');
    if (select) select.value=provider.dataset.wsProvider;
    document.querySelector("#workspace-record-form")?.scrollIntoView({behavior:"smooth",block:"center"});
    return true;
  }
  const button=event.target.closest("[data-ws-action]");
  if (!button) return false;
  const action=button.dataset.wsAction, route=context.route;
  if (action==="export" && defs[route]) { exportCsv(route,records(route,scope),defs[route]); return true; }
  if (action==="cancel") {editing=null;notice="";context.render();return true;}
  const list=records(route,scope), item=list.find(function(x){return x.id===button.dataset.recordId;});
  if (!item) return true;
  if (action==="edit") {editing={route:route,id:item.id};notice="";context.render();return true;}
  if (action==="delete") {
    if (!window.confirm("Удалить запись из локального рабочего пространства?")) return true;
    const store=read(scope);store[route]=list.filter(function(x){return x.id!==item.id;});write(scope,store);context.render();return true;
  }
  if (action==="advance") {
    const states=route==="tasks"?["Новая","В работе","На проверке","Выполнена"]:["Открыто","В работе","На проверке","Закрыто"];
    const index=states.indexOf(item.status);
    const store=read(scope);store[route]=list.map(function(x){return x.id===item.id?Object.assign({},x,{status:states[(index+1+states.length)%states.length]}):x;});write(scope,store);context.render();return true;
  }
  return true;
}
export function handleWorkspaceSubmit(event, context) {
  const form=event.target;
  if (!form || form.id!=="workspace-record-form") return false;
  event.preventDefault();
  const route=form.dataset.wsRoute, def=defs[route], data=new FormData(form), values={};
  if (!def) return true;
  def.fields.forEach(function(field){values[field[0]]=String(data.get(field[0])||"").trim();});
  if (route==="tasks" && !values.status) values.status="Новая";
  if (route==="operations" && !values.status) values.status="Открыто";
  if (route==="finance") {
    const amount=Number(values.amount);
    if (!Number.isFinite(amount)||amount<=0) {notice="Сумма должна быть больше нуля.";context.render();return true;}
    values.amount=amount;
  }
  const scope=context.scope||"local", store=read(scope), list=Array.isArray(store[route])?store[route]:[];
  if (editing && editing.route===route) {
    store[route]=list.map(function(x){return x.id===editing.id?Object.assign({},x,values,{updatedAt:new Date().toISOString()}):x;});
  } else {
    store[route]=[{id:String(Date.now())+"-"+Math.random().toString(16).slice(2),createdAt:new Date().toISOString(),...values},...list];
  }
  editing=null;write(scope,store);context.render();return true;
}
