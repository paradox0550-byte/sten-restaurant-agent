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
 await page.locator('[data-route="/integrations"]').first().click();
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
