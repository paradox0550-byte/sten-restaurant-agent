const {test,expect}=require("@playwright/test");
test.use({serviceWorkers:"block"});
test("Graphite unified lifecycle without external services",async({page,context})=>{
 const external=[];
 await context.route("**/*",r=>{if(new URL(r.request().url()).origin==="http://127.0.0.1:4173")return r.continue();if(!["fonts.googleapis.com","fonts.gstatic.com"].includes(new URL(r.request().url()).hostname))external.push(r.request().url());return r.abort();});
 page.on("dialog",d=>d.accept());
 await page.goto("http://127.0.0.1:4173/tasks?fixture=1");
 await page.locator('[data-unified="fact"]').click();
 await expect(page.locator('[data-unified="fact"]').locator("xpath=ancestor::section[1]").locator("pre")).toContainText('"delta": 5');
 await page.locator('[data-unified="prepare"]').click();
 await page.locator('[data-unified="execute"]').click();
 await page.locator('[data-unified="refresh"]').click();
 await expect(page.locator("pre").filter({hasText:'"executionStatus": "open"'})).toBeVisible();
 await page.locator('[data-unified="advance"]').click();
 await expect(page.locator("pre").filter({hasText:'"executionStatus": "in_progress"'})).toBeVisible();
 await page.locator('[data-unified="advance"]').click();
 await expect(page.locator("pre").filter({hasText:'"executionStatus": "done"'})).toBeVisible();
 await page.reload();
 await expect(page.locator('[data-unified="fact"]')).toBeVisible();
 await expect(page.locator('.side-nav [data-route="/integrations"]')).toBeVisible();
 await page.locator('[data-route="/integrations"]').filter({visible:true}).first().click();
 await expect(page.locator("[data-core-check]")).toBeDisabled();
 await page.reload();
 await expect(page.locator("[data-core-check]")).toBeDisabled();
 expect(external).toEqual([]);
});

test("Graphite 2.0 mobile shell, honest report empty state and navigation",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 await context.route("**/*",r=>new URL(r.request().url()).origin==="http://127.0.0.1:4173"?r.continue():r.abort());
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto("http://127.0.0.1:4173/home?fixture=1");
 await expect(page.locator(".graphite-dashboard .kpi-card")).toHaveCount(6);
 await expect(page.getByRole("heading",{name:"Контроль исполнения"})).toBeVisible();
 await expect(page.getByLabel("Вид финансового учёта")).toHaveCount(0);
 await expect(page.getByLabel("Объект дашборда")).toBeDisabled();
 await expect(page.locator(".graphite-dashboard .kpi-empty").first()).toHaveText("—");
 await expect(page.locator(".mobile-nav-item")).toHaveCount(5);
 await expect(page.locator(".mobile-nav [data-route]")).toHaveText(["Главная","Задачи","Финансы","ALEX"]);
 expect(await page.locator(".card").first().evaluate(e=>getComputedStyle(e).backgroundColor)).toBe("rgb(17, 27, 34)");
 for(const path of ["/analytics","/objects","/tasks","/integrations","/finance","/knowledge","/guests","/alex"]){
  await page.goto("http://127.0.0.1:4173"+path+"?fixture=1");
  await expect(page.locator(".workspace")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 }
 await page.goto("http://127.0.0.1:4173/analytics?fixture=1");
 await expect(page.locator(".report-link")).toHaveCount(5);
 await expect(page.getByText("автоматический прогноз пока недоступен",{exact:false})).toBeVisible();
 expect(errors).toEqual([]);
});

test("Every business route has a working workspace shell, no fake records or external requests",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 await context.route("**/*",r=>new URL(r.request().url()).origin==="http://127.0.0.1:4173"?r.continue():r.abort());
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 for(const m of ["operations","people","marketing","audits","communications","finance","guests"]){
  await page.goto("http://127.0.0.1:4173/"+m+"?fixture=1");
  await expect(page.locator(".business-workspace:not(.finance-periods)")).toBeVisible();
  if(m==="finance"){await expect(page.locator(".finance-periods")).toHaveCount(0);await expect(page.locator(".section-index button")).toHaveCount(6);await page.locator('[data-scroll-section="finance-investment"]').click();await expect(page.locator("#finance-investment")).toBeFocused();await expect(page.locator("[data-finance-period-action]")).toHaveCount(0);}
  await expect(page.locator('[data-business-filter="'+m+'"]')).toBeVisible();
  await expect(page.locator('[data-business-filter="'+m+'"] button')).toBeDisabled();
  await expect(page.locator(".business-record")).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 }
 await page.goto("http://127.0.0.1:4173/settings?fixture=1");
 await expect(page.getByRole("heading",{name:"Мой аккаунт"})).toBeVisible();
 await page.goto("http://127.0.0.1:4173/analytics?fixture=1");
 await expect(page.locator("[data-business-report]")).toBeVisible();
 expect(errors).toEqual([]);
});

test("Russian management interface contains no developer terminology",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 await context.route("**/*",r=>new URL(r.request().url()).origin==="http://127.0.0.1:4173"?r.continue():r.abort());
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 for(const m of ["home","alex","finance","operations","people","guests","marketing","audits","knowledge","communications","analytics","integrations","objects","settings"]){
  await page.goto("http://127.0.0.1:4173/"+m+"?fixture=1");
  await expect(page.locator(".workspace")).toBeVisible();
  expect(await page.locator(".workspace").innerText()).not.toMatch(/Dev API|Dev Runtime|Neon Auth|PostgreSQL history|Tenant isolation|DUMICH Core|Autonomous Sync Engine|PurchasesApi|Food Cost|Prime Cost|Labor Cost|P&L|ROAS/);
  if(m!=="guests")expect(await page.locator(".workspace").innerText()).not.toMatch(/RFM|LTV/);
 }
 expect(errors).toEqual([]);
});

test("ChatGPT access settings are visible and safe in fixture mode",async({page,context})=>{await context.route("**/*",r=>new URL(r.request().url()).origin==="http://127.0.0.1:4173"?r.continue():r.abort());await page.goto("http://127.0.0.1:4173/settings?fixture=1");await expect(page.getByRole("heading",{name:"Доступ ChatGPT"})).toBeVisible();await expect(page.locator("[data-chatgpt-access-form]")).toHaveCount(0);});

test("Period comparison presets and safe empty state",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 const external=[],errors=[];page.on("pageerror",e=>errors.push(e.message));
 await context.route("**/*",r=>{if(new URL(r.request().url()).origin==="http://127.0.0.1:4173")return r.continue();if(!["fonts.googleapis.com","fonts.gstatic.com"].includes(new URL(r.request().url()).hostname))external.push(r.request().url());return r.abort();});
 await page.goto("http://127.0.0.1:4173/analytics?fixture=1");
 const f=page.locator("[data-period-compare]");
 await expect(f).toBeVisible();
 await f.locator('[name="aStart"]').fill("2026-12-01");
 await f.locator('[name="aEnd"]').fill("2026-12-07");
 await f.locator('[name="preset"]').selectOption("previous");
 await expect(f.locator('[name="bStart"]')).toHaveValue("2026-11-24");
 await expect(f.locator('[name="bEnd"]')).toHaveValue("2026-11-30");
 await f.locator('[name="preset"]').selectOption("year");
 await expect(f.locator('[name="bStart"]')).toHaveValue("2025-12-01");
 await expect(f.locator('[name="bEnd"]')).toHaveValue("2025-12-07");
 await expect(f.getByRole("button",{name:"Сравнить периоды"})).toBeDisabled();
 await expect(page.locator(".period-metric")).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 expect(errors).toEqual([]);expect(external).toEqual([]);
});

test("ALEX analysis workspace reuses period comparison and requires data before analysis",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 const external=[],errors=[];page.on("pageerror",e=>errors.push(e.message));
 await context.route("**/*",r=>{if(new URL(r.request().url()).origin==="http://127.0.0.1:4173")return r.continue();if(!["fonts.googleapis.com","fonts.gstatic.com"].includes(new URL(r.request().url()).hostname))external.push(r.request().url());return r.abort();});
 await page.goto("http://127.0.0.1:4173/alex?fixture=1");
 const panel=page.locator(".alex-analysis");
 await expect(panel.getByRole("heading",{name:"Анализ показателей"})).toBeVisible();
 await expect(panel.getByRole("button",{name:"Подготовить анализ"})).toBeDisabled();
 await expect(panel.locator(".alex-analysis-metrics")).toHaveCount(0);
 await panel.locator('[data-persist-panel="alex-compare"] summary').click();
 const f=panel.locator("[data-period-compare]");
 await expect(f).toBeVisible();
 await f.locator('[name="aStart"]').fill("2026-12-01");
 await f.locator('[name="aEnd"]').fill("2026-12-07");
 await f.locator('[name="preset"]').selectOption("previous");
 await expect(f.locator('[name="bStart"]')).toHaveValue("2026-11-24");
 await expect(f.locator('[name="bEnd"]')).toHaveValue("2026-11-30");
 await expect(f.getByRole("button",{name:"Сравнить периоды"})).toBeDisabled();
 await expect(page.getByRole("heading",{name:"Центр решений"})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 expect(errors).toEqual([]);expect(external).toEqual([]);
});

test("ALEX recommendation review is explicit, editable and does not create fixture tasks",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 const external=[],errors=[];page.on("pageerror",e=>errors.push(e.message));
 await context.route("**/*",r=>{if(new URL(r.request().url()).origin==="http://127.0.0.1:4173")return r.continue();if(!["fonts.googleapis.com","fonts.gstatic.com"].includes(new URL(r.request().url()).hostname))external.push(r.request().url());return r.abort();});
 // Inject synthetic records only into this intercepted local test module; no live credentials or records.
 await page.route(/\/app\.js(?:\?|$)/,async route=>{
  const response=await route.fetch();
  const script=await response.text();
  await route.fulfill({response,body:script+'\nif(LOCAL_FIXTURE){activeConversationId="fixture-dialog";conversationMessages=[{id:1,role:"assistant",created_at:"2026-12-01T10:00:00Z",content:"Поручение: Проверить списания"}];nativeBoards={epoch:sessionEpoch,boards:[{id:"fixture-board",title:"Кухня"}],detail:{id:"fixture-board",title:"Кухня",objectId:"fixture-object",role:"owner",members:[{actorId:"fixture-chef",slot:2,role:"editor"}]},busy:false,error:""};render();}\n'});
 });
 await page.goto("http://127.0.0.1:4173/alex?fixture=1");
 await page.getByRole("button",{name:"Подготовить задачу из ответа"}).click();
 const panel=page.locator("[data-alex-task-workflow]"),draft=panel.locator("[data-alex-task]");
 await expect(draft.locator('[name="action"]')).toHaveValue("Проверить списания");
 await draft.locator('[name="assigneeId"]').selectOption("fixture-chef");
 await draft.locator('[name="due"]').fill("2026-12-20");
 await draft.getByRole("button",{name:"Проверить поручение"}).click();
 await expect(panel).toContainText("Проверить списания · срок 2026-12-20");
 await expect(panel).toContainText("Участник 2 · Редактор");await expect(panel).not.toContainText("fixture-chef");
 await expect(panel.getByRole("button",{name:"Подтвердить и создать задачу"})).toBeDisabled();
 await panel.getByRole("button",{name:"Редактировать"}).click();
 await expect(draft.locator('[name="action"]')).toHaveValue("Проверить списания");
 await expect(draft.locator('[name="due"]')).toHaveValue("2026-12-20");
 expect(errors).toEqual([]);expect(external).toEqual([]);
});

test("Action Plan board shows source status separately from acceptance",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await context.route("**/*",r=>new URL(r.request().url()).origin==="http://127.0.0.1:4173"?r.continue():r.abort());
 await page.route(/\/app\.js(?:\?|$)/,async route=>{
  const response=await route.fetch();const script=await response.text();
  await route.fulfill({response,body:script+'\nif(LOCAL_FIXTURE){nativeBoards={epoch:sessionEpoch,boards:[],detail:{id:"fixture",title:"Audit",role:"owner",members:[],tasks:[{id:"task",title:"Проверка",status:"review",revision:0,auditData:{number:1,zone:"Кухня",observation:"Замечание",response:"Ответ",criterion:"Проверить",responsible:"Шеф",dueDate:"2020-01-01",sourceStatus:"✅ Выполнена"}}]},busy:false,error:""};render();}\n'});
 });
 await page.goto("http://127.0.0.1:4173/tasks?fixture=1");
 await expect(page.locator(".task-summary")).toContainText("Выполнено по отчёту");
 await expect(page.locator(".task-board__card")).toContainText("не принято");
 await page.getByRole("button",{name:"Список",exact:true}).click();
 await expect(page.locator(".task-board--list")).toBeVisible();
 expect(await page.locator(".task-board--list").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length)).toBe(1);
 await page.locator(".task-board__card summary").click();
 await expect(page.locator(".task-board__card")).toContainText("Критерий закрытия");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 expect(errors).toEqual([]);
});

for(const width of [375,430,768,1440])test("One scoped connection center at "+width,async({page,context})=>{
 await page.setViewportSize({width,height:900});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await context.route("**/*",route=>new URL(route.request().url()).origin==="http://127.0.0.1:4173"?route.continue():route.abort());
 await page.route(/\/app\.js(?:\?|$)/,async route=>{
  const response=await route.fetch();
  await route.fulfill({response,body:await response.text()+`
 if(LOCAL_FIXTURE){
 const objects=[{id:"first",companyId:"one",name:"Тест Север"},{id:"second",companyId:"two",name:"Тест Юг"}];
 const base={provider:"remarked",configured:true,enabled:true,state:"verified",revision:1,object_id:"first",connection_id:"synthetic-private-id",label:"Тест",schedule:{enabled:true,interval_minutes:300,next_at:new Date(Date.now()+3600000).toISOString()},facts:{syncAt:new Date().toISOString(),coverage:{recent:30,archive:90,expected:90},lastEvent:{outcome:"success"}}};
 connectState={epoch:sessionEpoch,registry:{objects,companies:[{id:"one",name:"Группа А"},{id:"two",name:"Группа Б"}]},data:{
 objects,catalog:{remarked:{fields:["purchasesToken"]},telegram:{fields:["token"]},iiko:{fields:["appId","clientSecret","apiKey"]},premium_bonus:{fields:[]}},
 connections:[base,{...base,connection_id:"two",object_id:"second",facts:{}},{...base,connection_id:"three",provider:"telegram",enabled:false,facts:{}},{...base,connection_id:"four",provider:"telegram",object_id:"second",state:"unverified",enabled:false,facts:{}},{...base,connection_id:"foreign",object_id:"outside",label:"Чужой объект"}],
 events:[{connection_id:base.connection_id,action:"sync",outcome:"error",occurred_at:"2020-01-01"}]}};
 hubState={epoch:sessionEpoch,providers:[{id:"remarked",requested:true},{id:"r_keeper",requested:false}]};
 render();
 }`});
 });
 await page.goto("http://127.0.0.1:4173/integrations?fixture=1");
 const center=page.locator(".connection-center");
 await expect(center.locator("[data-connection-row]")).toHaveCount(4);
 for(const label of ["Работает","Приостановлено","Ключ сохранён · требуется проверка","Доступ подтверждён · данных ещё нет"])await expect(center.getByText(label,{exact:true})).toHaveCount(1);
 await expect(center).not.toContainText(/Чужой объект|авторизация: не проверена|synthetic-private-id/i);
 await expect(center.locator("form")).toHaveCount(0);
 await center.locator("[data-center-field=company]").selectOption("one");
 await expect(center.locator("[data-connection-row]")).toHaveCount(2);
 await center.locator("[data-center-field=object]").selectOption("first");
 await center.locator("[data-center-tab=add]").click();
 await expect(center.locator("[data-center-create=remarked]")).toHaveCount(0);
 await expect(center).toContainText("Недоступно");
 await center.locator("[data-center-create=iiko]").click();
 await expect(center.locator("form[data-connect-save=iiko]")).toHaveCount(1);
 await expect(center.locator("[data-iiko-discover]")).toBeVisible();
 expect(await center.evaluate(x=>x.scrollWidth<=x.clientWidth+1)).toBeTruthy();
 if(width<500){
  await page.locator('[data-action="more"]').click();
  await expect(page.locator("#more-drawer .nav-group-label")).toHaveCount(3);
  await expect(page.locator('#more-drawer [data-route="/marketing"]')).toBeVisible();
  await page.locator('#more-drawer [data-route="/objects"]').click();
  await expect(page.locator("#more-drawer")).toBeHidden();
  await page.goBack();await expect(center).toBeVisible();
  await page.goForward();await expect(page.locator("#more-drawer")).toBeHidden();
 }
 expect(errors).toEqual([]);
});

for(const code of [401,403,503])test("connection access "+code+" clears or retries without inventing state",async({page,context})=>{
 const origin="http://127.0.0.1:4173";
 await context.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 let requests=0;
 await page.route(origin+"/fixture/v1/**",r=>{
  if(r.request().url().endsWith("/connections")&&requests++===0)return r.fulfill({status:code,json:{error:"unavailable"}});
  return r.fulfill({json:{objects:[],catalog:{},connections:[]}});
 });
 await page.route(/\/app\.js(?:\?|$)/,async route=>{
  const response=await route.fetch();
  // This intercepted test module can only request a local HTTP fixture.
  const body=(await response.text())
   .replace('const API_BASE = String(CONFIG.apiBaseUrl || "")','const API_BASE = location.origin+"/fixture"')
   .replace('const authClient = neonAuth?.adapter || null','const authClient = {}')
   .replace('if (LOCAL_FIXTURE) throw new Error("Live API disabled in fixture mode.");','if (!LOCAL_FIXTURE) throw Error();')
   .replace('if(LOCAL_FIXTURE&&!connectState.data)return advancedIntegrations();','')
   .replace('async function connectAction(path="",body=null){\n if(LOCAL_FIXTURE)return;','async function connectAction(path="",body=null){')
   +'\nif(LOCAL_FIXTURE){yandexToken="synthetic";void connectAction();}\n';
  await route.fulfill({response,body});
 });
 await page.goto(origin+"/integrations?fixture=1");
 if(code===401){
  await expect(page.locator(".connection-center")).toHaveCount(0);
  await expect(page.locator("body")).toContainText(/Войти|Вход/);
 }else{
  const center=page.locator(".connection-center");
  await expect(center).toContainText("Не удалось проверить");
  await expect(center).not.toContainText("Не подключено");
  await center.getByRole("button",{name:"Повторить"}).click();
  await expect(center).toContainText("пока нет подключений");
  expect(requests).toEqual(2);
 }
});

test("Direct Graphite routes, private invitations and bounded calendar views",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await context.route("**/*",route=>new URL(route.request().url()).origin==="http://127.0.0.1:4173"?route.continue():route.abort());
 await page.route(/\/app\.js(?:\?|$)/,async route=>{
  const response=await route.fetch();
  await route.fulfill({response,body:await response.text()+`
 if(LOCAL_FIXTURE){
  currentRole="owner";
  inviteState={epoch:sessionEpoch,items:[{outgoing:false,board:"Учебная доска",role:"editor",expires:"2030-01-01T10:00:00Z"}]};
  connectState={epoch:sessionEpoch,data:{objects:[{id:"one",name:"Тест"}],connections:[{connection_id:"calendar",provider:"google_calendar",object_id:"one",state:"verified",enabled:true,revision:1,label:"Тест"}]}};
  googleView={epoch:sessionEpoch,provider:"google_calendar",id:"calendar",revision:1,focus:"2026-03-16",report:{asOf:"2026-03-16T08:30:00Z",items:[
   {title:"Смена",from:"2026-03-16",to:"2026-03-17",allDay:true},
   {title:"Диагностика оборудования",from:"2026-03-21",to:"2026-03-22",allDay:true},
   {title:"Планёрка",from:"2026-03-29",to:"2026-03-30",allDay:true}
  ]}};
  render();
 }`});
 });
 const res=await page.goto("http://127.0.0.1:4173/tasks/?fixture=1");
 expect(res.status()).toBe(200);
 const agenda=page.locator('[data-persist-panel="google-google_calendar"]');
 await agenda.locator("summary").click();
 await agenda.locator('[data-overview-view="day"]').click();
 await expect(agenda).toContainText("Смена");
 await expect(agenda).not.toContainText("Диагностика оборудования");
 await agenda.locator('[data-overview-view="week"]').click();
 await expect(agenda).toContainText("Диагностика оборудования");await expect(agenda).not.toContainText("Планёрка");
 await agenda.locator('[data-overview-view="month"]').click();await expect(agenda).toContainText("Планёрка");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.goto("http://127.0.0.1:4173/settings/?fixture=1");
 const invites=page.locator('[data-persist-panel="board-invites"]');
 await invites.locator("summary").click();await expect(invites).toContainText("Учебная доска");
 await expect(invites.locator('[data-invite-op="accept"]')).toBeVisible();
 await expect(invites.locator('[data-invite-op="confirm"]')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test("Marketing workspace prepares local strategy and campaign economics without dispatch",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 const external=[],errors=[];page.on("pageerror",e=>errors.push(e.message));
 await context.route("**/*",r=>{if(new URL(r.request().url()).origin==="http://127.0.0.1:4173")return r.continue();if(!["fonts.googleapis.com","fonts.gstatic.com"].includes(new URL(r.request().url()).hostname))external.push(r.request().url());return r.abort();});
 await page.goto("http://127.0.0.1:4173/marketing?fixture=1");
 const panel=page.locator("[data-marketing-workspace]");
 await expect(panel).toBeVisible();await expect(panel.getByText("Автоматическая отправка отключена.",{exact:false})).toBeVisible();
 await panel.locator('[data-marketing-tab="strategy"]').click();await panel.locator('[name="horizon"]').selectOption("90");await panel.getByRole("button",{name:"Сформировать план"}).click();
 await expect(panel.locator("[data-marketing-goal]")).toHaveCount(9);
 await panel.locator('[data-marketing-goal="second"]').click();
 const f=panel.locator("[data-marketing-draft]");
 for(const [k,v] of Object.entries({audience:200,deliveryPct:80,baselinePct:2,campaignPct:8,netCheck:3500,variableCostPct:35,budget:2500}))await f.locator('[name="'+k+'"]').fill(String(v));
 await f.getByRole("button",{name:"Рассчитать экономику"}).click();
 await expect(panel.locator("[data-marketing-forecast]")).toContainText("19");
 await expect(f.getByRole("button",{name:"Сохранить черновик"})).toBeDisabled();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();expect(external).toEqual([]);expect(errors).toEqual([]);
});


test("Dumich COO display identity retains existing routes",async({page,context})=>{
 await context.route("**/*",r=>new URL(r.request().url()).origin==="http://127.0.0.1:4173"?r.continue():r.abort());
 for(const route of ["home","alex","settings","marketing"]){
  await page.goto("http://127.0.0.1:4173/"+route+"?fixture=1");
  await expect(page).toHaveTitle(/Dumich COO/);
  await expect(page.locator(".brand-copy b").first()).toHaveText("Dumich COO");
 }
 await expect(page.locator(".workspace")).toBeVisible();
});

test("Рабочая группа ресторана требует явного выбора и согласования",async({page,context})=>{
 await page.setViewportSize({width:375,height:812});
 await context.route("**/*",route=>new URL(route.request().url()).origin==="http://127.0.0.1:4173"?route.continue():route.abort());
 await page.route(/\/app\.js(?:\?|$)/,async route=>{
  const response=await route.fetch();
  await route.fulfill({response,body:await response.text()+`
 if(LOCAL_FIXTURE){
 const objects=[{id:"one",name:"ТЕД · стенд"},{id:"two",name:"Архив",active:false}];
 connectState={epoch:sessionEpoch,open:"fixture",registry:{objects,companies:[]},data:{
 objects,catalog:{telegram:{fields:["token"]}},events:[],connections:[{connection_id:"fixture",provider:"telegram",enabled:true,state:"verified",configured:true,label:"Бот",revision:1,object_id:"one",facts:{}}]}};
 render();
 }`});
 });
 await page.goto("http://127.0.0.1:4173/integrations?fixture=1");
 const form=page.locator("[data-bind-group=fixture]");
 await page.getByText("Подключить рабочую группу ресторана",{exact:true}).click();
 await expect(form.locator("select")).toHaveValue("");
 await expect(form.locator("option")).toHaveCount(2);
 await form.locator("select").selectOption("one");
 await expect(form.locator("input[name=notice]")).not.toBeChecked();
 await expect(form.locator("button")).toBeDisabled();
 await form.locator("[name=chatId]").fill("123");
 expect(await form.locator("[name=chatId]").evaluate(el=>el.validity.patternMismatch)).toBe(true);
 await expect(form.locator("..")).toContainText("до 30 дней");
 await form.locator("button").scrollIntoViewIfNeeded();
 await expect(form.locator("button")).toBeInViewport();
});

test("Маршрут предлагает только исполнителей выбранной доски и не отправляет сообщение",async({page,context})=>{
 await context.route("**/*",route=>new URL(route.request().url()).origin==="http://127.0.0.1:4173"?route.continue():route.abort());
 await page.route(/\/app\.js(?:\?|$)/,async route=>{
  const response=await route.fetch();
  await route.fulfill({response,body:await response.text()+`
 if(LOCAL_FIXTURE){
 staff={epoch:sessionEpoch,items:[{actorId:"staff",role:"manager",telegram:true},{actorId:"other",role:"manager",telegram:true}]};
 tgState={epoch:sessionEpoch,data:{routes:[],inbox:[],chats:[],boards:[
 {board_id:"board",title:"Кухня",recipients:["staff"],destinations:[{label:"ТЕД · стенд",chatId:"-123"}]},
 {board_id:"outside",title:"Посторонняя доска",recipients:["other"],destinations:[]}]}};
 render();
 }`});
 });
 await page.goto("http://127.0.0.1:4173/integrations?fixture=1");
 await page.getByText("Telegram — рабочий агент",{exact:true}).click();
 const form=page.locator('[data-tg-form="route"]');
 await expect(form.locator("select[name=destination] option")).toHaveCount(2);
 await expect(form.locator("select[name=managerId]")).toHaveValue("");
 await form.locator("select[name=destination]").selectOption("board|-123");
 await expect(form.locator("select[name=managerId] option")).toHaveCount(2);
 await expect(form.locator("select[name=managerId]")).toHaveValue("");
 await expect(form.locator("option[value=staff]")).toHaveText(/Telegram подтверждён/);
 await expect(form.locator("button")).toBeDisabled();
});

test("Board list survives a denied detail and membership errors explain access",async({page})=>{
 let denied=false;
 await page.route("**/*",route=>{
  const url=new URL(route.request().url());
  if(url.origin==="http://127.0.0.1:4173")return route.continue();
  if(url.hostname==="esm.sh")return route.fulfill({contentType:"text/javascript",body:'export function createInternalNeonAuth(){return {getJWTToken:async()=>"fixture",adapter:{getSession:async()=>({data:{session:{},user:{id:"local"}}})}}}'});
  if(!url.pathname.startsWith("/v1/"))return route.abort();
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type"};
  if(route.request().method()==="OPTIONS")return route.fulfill({headers,status:204});
  const send=(json,status=200)=>route.fulfill({headers,json,status});
  if(url.pathname==="/v1/me")return denied?send({error:"tenant_membership_required"},403):send({user:{id:"local"},organization:{id:"test"},membership:{role:"owner"}});
  if(url.pathname==="/v1/task-boards")return send({boards:[{id:"first",title:"Первая"},{id:"second",title:"Вторая"}]});
  return send({error:"forbidden"},403);
 });
 const detail=page.waitForRequest(r=>r.url().endsWith("/v1/task-boards/first"));
 await page.goto("http://127.0.0.1:4173/tasks");
 await detail;
 await expect(page.locator('[data-board-id="second"]')).toBeVisible();
 denied=true;
 await page.reload();
 await expect(page.getByRole("alert")).toContainText("нет доступа к организации (403)");
});

test("Shared board draft survives Yandex return once and never submits itself",async({page})=>{
 const id="11111111-2222-4333-8444-555555555555";
 const draft={id,boardId:id,objectId:null,title:"Проверка смены",criterion:"Акт",due:"2027-01-15",priority:"normal"};
 const writes=[];
 await page.route("**/*",route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin==="http://127.0.0.1:4173")return route.continue();
  if(u.hostname==="esm.sh")return route.fulfill({contentType:"text/javascript",body:'export function createInternalNeonAuth(){return {adapter:{getSession:async()=>({data:null})}}}'});
  if(!u.pathname.startsWith("/v1/")&&!u.pathname.startsWith("/oauth/"))return route.abort();
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type"};
  if(req.method()==="OPTIONS")return route.fulfill({headers,status:204});
  const send=json=>route.fulfill({headers,json});
  if(u.pathname==="/oauth/yandex/redeem")return send({status:"authenticated",token:"dy1."+"a".repeat(43)});
  if(req.method()!=="GET")writes.push(u.pathname);
  if(u.pathname==="/v1/me")return send({user:{id:"local"},organization:{id:"test"},membership:{role:"owner"}});
  const board={id,title:"Общая",objectId:null,role:"owner",members:[],tasks:[]};
  if(u.pathname==="/v1/task-boards")return send({boards:[board]});
  if(u.pathname==="/v1/task-boards/"+id)return send({board});
  return send({objects:[],companies:[],routes:[]});
 });
 await page.goto("http://127.0.0.1:4173/tasks");
 await page.evaluate(d=>{
  sessionStorage.setItem("dumich.pendingTask",JSON.stringify({raw:JSON.stringify(d),expires:Date.now()+600000}));
  sessionStorage.setItem("dumich.yandex.proof","test");
 },draft);
 await page.goto("http://127.0.0.1:4173/home#yandex_ticket=test");
 await expect(page.locator('[data-native-form="task"] input[name="title"]')).toHaveValue(draft.title);
 await expect(page.locator(".task-compose input[name=title]")).toBeVisible();
 expect(await page.evaluate(()=>sessionStorage.getItem("dumich.pendingTask"))).toBeNull();
 expect(writes).toEqual([]);
});

test("Mobile integrations separate recent coverage, archive and webhook registration",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.route("**/*",async route=>{
  const url=new URL(route.request().url());
  if(url.origin!=="http://127.0.0.1:4173")return route.abort();
  if(url.pathname!=="/app.js")return route.continue();
  const response=await route.fetch();
  await route.fulfill({response,body:await response.text()+`
 if(LOCAL_FIXTURE){
 const objects=[{id:"one",name:"Тест",companyId:"test"}];
 const base={configured:true,enabled:true,state:"verified",revision:1,object_id:"one",label:"Тест"};
 connectState={epoch:sessionEpoch,registry:{objects,companies:[]},data:{objects,catalog:{telegram:{fields:["token"]},remarked:{fields:["purchasesToken"]}},events:[],connections:[
 {...base,provider:"telegram",connection_id:"tg",facts:{telegram:{registered:true,groups:[]}}},
 {...base,provider:"remarked",connection_id:"rm",schedule:{enabled:true,interval_minutes:300,next_at:new Date(Date.now()+3600000).toISOString()},facts:{syncAt:new Date().toISOString(),coverage:{recent:30,archive:301,expected:1080}}}
 ]}};render();
 }`});
 });
 await page.goto("http://127.0.0.1:4173/integrations?fixture=1");
 const center=page.locator(".connection-center");
 await expect(center).toContainText("Последние 30 дней загружены");
 await expect(center).toContainText("301 из 1080");
 await expect(center).toContainText("Вебхук зарегистрирован");
 await page.locator("[data-conn-open=tg]").click();
 await expect(center).toContainText("Приём настроен");
 await expect(center).not.toContainText("Включить получение сообщений Telegram");
 await expect(center.getByRole("button",{name:"Повторно активировать вебхук Telegram"})).toBeVisible();
 await expect(center.locator('[data-connect-action="telegram/activate"]')).toHaveCount(1);
});

test("Mobile version check detects stale HTML and only reloads on confirmation",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 const sha="a".repeat(40);
 await page.route("**/*",route=>{
  const u=new URL(route.request().url());
  if(u.origin!=="http://127.0.0.1:4173")return route.abort();
  if(u.pathname==="/version.json")return route.fulfill({json:{product:"Dumich COO",sha}});
  return route.continue();
 });
 await page.goto("http://127.0.0.1:4173/settings?fixture=1");
 const notice=page.locator(".release-notice");
 await expect(page.locator(".mobile-brand small")).toHaveText(/Сборка [a-f0-9]{7}/);
 await expect(notice).toContainText("Доступна новая сборка aaaaaaa");
 await notice.getByText("Закрыть").click();
 await page.locator("[data-check-build]").click();
 await expect(notice).toBeVisible();
 page.once("dialog",dialog=>dialog.dismiss());
 await notice.getByText("Обновить",{exact:true}).click();
 expect(page.url()).not.toContain("build=");
 page.once("dialog",dialog=>dialog.accept());
 await notice.getByText("Обновить",{exact:true}).click();
 await page.waitForURL(u=>u.pathname==="/settings"&&u.searchParams.get("build")===sha&&u.searchParams.has("refresh"));
});

test("Director navigation reaches every workspace and stage two stays disabled",async({page,context})=>{
 const origin="http://127.0.0.1:4173";
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.setViewportSize({width:1440,height:900});
 await page.goto(origin+"/home?fixture=1");
 const paths=await page.locator(".side-nav [data-route]").evaluateAll(els=>els.map(x=>x.dataset.route));
 expect(paths.length).toBe(15);
 expect(new Set(paths).size).toBe(15);
 await page.setViewportSize({width:375,height:812});
 await page.locator('[data-action="more"]').click();
 const mobile=await page.locator(".mobile-nav [data-route],#more-drawer [data-route]").evaluateAll(els=>els.map(x=>x.dataset.route));
 expect(mobile.sort()).toEqual(paths.sort());
 await expect(page.locator('[data-action="more"]')).toHaveAttribute("aria-expanded","true");
 await page.keyboard.press("Escape");
 await expect(page.locator("#more-drawer")).toBeHidden();
 await page.locator('.mobile-nav [data-route="/finance"]').click();
 await expect(page.locator("#finance-journal")).toBeVisible();
 await expect(page.locator(".finance-periods")).toHaveCount(0);
});

for(const [width,height,name] of [[1440,1000,"desktop"],[430,932,"mobile"]])test("Director visual preview with synthetic data "+name,async({page,context})=>{
 const origin="http://127.0.0.1:4173";
 const failures=[];page.on("pageerror",e=>failures.push(e.message));
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.route(/\/app\.js(?:\?|$)/,async route=>{
  const response=await route.fetch();
  const body=(await response.text()).replace('function dashboardAllowed(){return !LOCAL_FIXTURE&&["owner","admin"].includes(currentRole);}','function dashboardAllowed(){return LOCAL_FIXTURE;}')+`
 if(LOCAL_FIXTURE){
  const ob="00000000-0000-4000-8000-000000000001", s=dashboardState();
  currentOrganization={id:"synthetic",name:"Демонстрационные данные"};
  Object.assign(s,{attempted:true,objectId:ob,objects:[{id:ob,name:"Демонстрационный ресторан",active:true}],start:"2026-12-01",end:"2026-12-02"});
  s.summary=summarizeJournalFinance({total:2,records:["2026-12-01","2026-12-02"].map(workDate=>({objectId:ob,workDate,status:"done",payload:{currency:"RUB",taxBasis:"Без НДС",revenue:621250,cost:175000,labor:202500,rent:35000,other:87500}}))},{objectId:ob,start:s.start,end:s.end});
  nativeBoards={epoch:sessionEpoch,boards:[],detail:{id:"synthetic",objectId:ob,tasks:[{status:"open",dueAt:"2000-01-01"},{status:"open",dueAt:null},{status:"done",dueAt:null}]},error:"",busy:false};
  render();
  document.querySelector(".director-header p").textContent="Демонстрационные данные · не фактический отчёт";
 }`;
  await route.fulfill({response,body});
 });
 await page.setViewportSize({width,height});
 await page.goto(origin+"/home?fixture=1");
 await expect(page.locator(".scope-object select")).toHaveValue("00000000-0000-4000-8000-000000000001");
 await expect(page.locator(".kpi-empty").first()).toContainText(/1[\s\u00a0\u202f]242[\s\u00a0\u202f]500/);
 await expect(page.locator(".director-tasks")).toContainText("Просрочено");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 await page.screenshot({path:"test-results/coo-redesign/"+name+".png",fullPage:true,animations:"disabled"});
 expect(failures).toEqual([]);
});

test("Unified secondary workspaces have valid section targets at phone and desktop widths",async({page,context})=>{
 const origin="http://127.0.0.1:4173";
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const routes=["tasks","alex","finance","operations","people","guests","marketing","audits","communications","analytics","knowledge","integrations","objects","settings"];
 for(const width of [375,1440]){
  await page.setViewportSize({width,height:900});
  for(const path of routes){
   await page.goto(origin+"/"+path+"?fixture=1");
   await expect(page.locator(".workspace h1")).toHaveCount(1);
   const sections=page.locator(".section-index [data-scroll-section]");
   const ids=await sections.evaluateAll(buttons=>buttons.map(b=>({id:b.dataset.scrollSection,valid:b.getAttribute("aria-controls")===b.dataset.scrollSection&&document.querySelectorAll("#"+b.dataset.scrollSection).length===1})));
   for(const {valid} of ids)expect(valid).toBeTruthy();
   if(ids.length){await sections.last().click();await expect(page.locator("#"+ids.at(-1).id)).toBeFocused();}
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  }
 }
 await page.goto(origin+"/alex?fixture=1");
 expect(await page.locator("#alex-chat").evaluate(el=>el.compareDocumentPosition(document.querySelector("#alex-analysis"))&Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
 await expect(page.getByRole("button",{name:"Новый диалог",exact:true})).toBeVisible();
 expect(errors).toEqual([]);
});

for(const [width,height,suffix] of [[1440,900,"desktop"],[430,932,"mobile"]])test("COO secondary workspace preview "+suffix,async({page,context})=>{
 const origin="http://127.0.0.1:4173";
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.setViewportSize({width,height});
 for(const [path,anchor] of [["alex","#alex-chat"],["tasks","#tasks-boards"],["finance","#finance-journal"],["marketing","#business-strategy"],["settings","#settings-account"]]){
  await page.goto(origin+"/"+path+"?fixture=1");
  await expect(page.locator(anchor)).toBeVisible();
  await page.screenshot({path:"test-results/coo-redesign/"+path+"-"+suffix+".png",animations:"disabled"});
 }
});

test("Finance article dictionary and monthly plan/fact are usable without real data",async({page,context})=>{
 const origin="http://127.0.0.1:4173";
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.setViewportSize({width:430,height:932});
 await page.goto(origin+"/finance?fixture=1");
 await expect(page.locator("#finance-catalog")).toContainText("123 базовые статьи");
 await page.locator('[data-scroll-section="finance-catalog"]').click();
 await expect(page.locator("#finance-catalog")).toBeFocused();
 await page.locator("#finance-catalog summary").first().click();
 await expect(page.locator("#finance-catalog tbody tr").first()).toBeVisible();
 const workbookReview=await page.evaluate(async()=>{
  const {readStenWorkbook}=await import("/frontend/finance-periods.js");
  const wb=new globalThis.ExcelJS.Workbook(),ws=wb.addWorksheet("STEN_Export");
  ws.getRow(4).values=["schema_version","restaurant_code","period","metric_code","section_code","article_name","plan_amount","fact_amount","unit"];
  ws.getRow(5).values=["1.0","fixture","2025-01","ARTICLE","ВЫРУЧКА","Выручка банкетов и мероприятий",100,110,"RUB"];
  ws.getRow(6).values=["1.0","fixture","2025-01","REVENUE_TOTAL","ВЫРУЧКА","Итого",100,110,"RUB"];
  const file=new File([await wb.xlsx.writeBuffer()],"fixture.xlsx");
  const result=await readStenWorkbook(file,{month:"2025-01-01",currency:"RUB",ExcelJS:globalThis.ExcelJS});
  return {articles:result.rows.length,plan:result.rows[0].planAmount,ignored:result.ignored};
 });
 expect(workbookReview).toEqual({articles:1,plan:100,ignored:1});
 await page.evaluate(async()=>{
  const {createFinancePeriodsUI}=await import("/frontend/finance-periods-ui.js");
  const root=document.createElement("section");root.className="workspace";root.id="synthetic-finance-monthly";document.querySelector(".main-column").append(root);
  const objectId="10000000-0000-4000-8000-000000000001",objects=[{id:objectId,name:"Учебный объект",active:true}];let ui,posted=null;
  const esc=x=>String(x??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  const api=async(url,opts)=>{
   const q=new URL(url,location.origin).searchParams;
   if(opts?.method==="POST"){posted=JSON.parse(opts.body);window.__syntheticReport=posted;return {revision:1};}
   const month=q.get("from");return {objectId:q.get("objectId"),objects,periods:[{month,status:posted?"received":"waiting",revision:posted?1:0,operational:{days:1,expectedDays:31,currency:"RUB",taxBasis:"Без НДС",totals:{}},latest:posted?{report:posted.report}:null} ]};
  };
  const render=()=>{root.innerHTML=ui.panel();};
  ui=createFinancePeriodsUI({api,escape:esc,render,epoch:()=>1,activePath:()=>"/finance",isFixture:()=>false,getRole:()=>"owner",share:()=>{}});
  render();ui.ensure();
 });
 const scope=page.locator("#synthetic-finance-monthly");
 await expect(scope.locator('[name="objectId"]')).toHaveValue("10000000-0000-4000-8000-000000000001");
 await scope.locator('[name="month"]').fill("2025-01");
 await scope.locator('[data-finance-period-filter] button').click();
 await scope.getByText("Импортировать отчёт",{exact:true}).click();
 const f=scope.locator("[data-finance-period-preview]");
 await f.locator('[name="source"]').fill("Учебный источник");
 await f.locator('[name="documentRef"]').fill("Тест-001");
 await f.locator('[name="taxBasis"]').selectOption("Без НДС");
 const groups=["revenue","cost","labor","rent","other","nonOperatingIncome","nonOperatingExpense","incomeTax"];
 await f.locator('[name="lines"]').fill("group;article;amount;plan;code;section;reason\n"+groups.map(g=>g+";"+g+";"+(g==="revenue"?110:0)+";"+(g==="revenue"?100:0)+";fixture."+g+";Fixture;").join("\n"));
 await f.locator('[name="note"]').fill("Учебная проверка");
 await f.locator('[name="confirmScope"]').check();
 await f.getByRole("button",{name:"Проверить перед импортом"}).click();
 await expect(scope.getByRole("heading",{name:"Предварительный просмотр"})).toBeVisible();
 const planTable=scope.locator(".finance-period-table").filter({has:page.locator('thead th[scope="col"]').filter({hasText:/^План$/})});
 await expect(planTable).toBeVisible();
 await expect(planTable.locator("thead th")).toHaveText(["Статья","План","Факт","Отклонение","% выручки"]);
 await expect(planTable.locator("tbody tr").first().locator("td").nth(0)).toHaveText("100");
 await expect(planTable.locator("tbody tr").first().locator("td").nth(1)).toHaveText("110");
 await expect(planTable.locator("tbody tr").first().locator("td").nth(2)).toHaveText("10");
 page.once("dialog",d=>d.accept());
 await scope.getByRole("button",{name:"Сохранить отчёт отдельной версией"}).click();
 await expect.poll(()=>page.evaluate(()=>window.__syntheticReport?.report?.lines?.[0]?.planAmount)).toBe(100);
 await expect(scope).toContainText("Получен бухгалтерский отчёт");
 expect(await page.evaluate(()=>window.__syntheticReport?.action)).toBe("import");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});

test("ReMarked intelligence navigation and mobile workspace",async({page,context})=>{
 await context.route("**/*",r=>new URL(r.request().url()).origin==="http://127.0.0.1:4173"?r.continue():r.abort());
 for(const width of [375,820,1440]){
  await page.setViewportSize({width,height:900});
  await page.goto("http://127.0.0.1:4173/guests?fixture=1");
  await expect(page.getByRole("navigation",{name:"Аналитика гостей"})).toBeVisible();
  for(const name of ["Динамика","RFM-анализ","LTV","Retention и когорты","Маркетинговые кампании","Синхронизация","Обзор"]){
   await page.getByRole("button",{name,exact:true}).click();
   await expect(page.getByRole("button",{name,exact:true})).toHaveAttribute("aria-pressed","true");
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBeTruthy();
  }
  await page.getByRole("button",{name:"Синхронизация",exact:true}).click();
  await expect(page.getByRole("button",{name:"Загрузить и сохранить историю"})).toBeDisabled();
 }
});
