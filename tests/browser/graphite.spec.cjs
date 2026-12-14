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
 await page.locator(".nav-workspace").filter({has:page.locator('[data-route="/integrations"]')}).locator("summary").click();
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
 await expect(page.locator(".graphite-dashboard .kpi-card")).toHaveCount(4);
 await expect(page.locator(".graphite-dashboard .kpi-empty").first()).toHaveText("—");
 await expect(page.locator(".mobile-nav-item")).toHaveCount(5);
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
  await expect(page.locator(".business-workspace")).toBeVisible();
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
  expect(await page.locator(".workspace").innerText()).not.toMatch(/Dev API|Dev Runtime|Neon Auth|PostgreSQL history|Tenant isolation|DUMICH Core|Autonomous Sync Engine|PurchasesApi|Food Cost|Prime Cost|Labor Cost|P&L|RFM|LTV|ROAS/);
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
  await route.fulfill({response,body:script+'\nif(LOCAL_FIXTURE){activeConversationId="fixture-dialog";conversationMessages=[{id:1,role:"assistant",created_at:"2026-12-01T10:00:00Z",content:"Поручение: Проверить списания"}];nativeBoards={epoch:sessionEpoch,boards:[{id:"fixture-board",title:"Кухня"}],detail:{id:"fixture-board",title:"Кухня",objectId:"fixture-object",role:"owner",members:[{actorId:"fixture-chef"}]},busy:false,error:""};render();}\n'});
 });
 await page.goto("http://127.0.0.1:4173/alex?fixture=1");
 await page.getByRole("button",{name:"Подготовить задачу из ответа"}).click();
 const panel=page.locator("[data-alex-task-workflow]"),draft=panel.locator("[data-alex-task]");
 await expect(draft.locator('[name="action"]')).toHaveValue("Проверить списания");
 await draft.locator('[name="assigneeId"]').selectOption("fixture-chef");
 await draft.locator('[name="due"]').fill("2026-12-20");
 await draft.getByRole("button",{name:"Проверить поручение"}).click();
 await expect(panel).toContainText("Проверить списания · срок 2026-12-20");
 await expect(panel).toContainText("fixture-chef");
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
 await page.locator(".task-board__card summary").click();
 await expect(page.locator(".task-board__card")).toContainText("Критерий закрытия");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 expect(errors).toEqual([]);
});
