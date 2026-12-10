const {test,expect}=require("@playwright/test");
test("Graphite unified lifecycle without external services",async({page})=>{
 await page.route("https://esm.sh/**",r=>r.fulfill({contentType:"application/javascript",headers:{"access-control-allow-origin":"*"},body:'export function createInternalNeonAuth(){return {adapter:{getSession:async()=>({data:{session:{id:"fixture"},user:{id:"fixture-user"}}})},getJWTToken:async()=>"fixture"};}' }));
 await page.route("https://**",r=>{if(r.request().url().startsWith("https://esm.sh/"))return r.fallback();if(r.request().url().endsWith("/v1/me"))return r.fulfill({json:{user:{id:"fixture-user"},organization:{id:"fixture-tenant"},membership:{role:"manager",status:"active"}},headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization","access-control-allow-methods":"GET, OPTIONS"}});return r.abort();});
 page.on("dialog",d=>d.accept());
 await page.goto("http://127.0.0.1:4173/tasks");
 await page.locator('[data-unified="fact"]').click();
 await expect(page.locator("section").filter({has:page.locator('[data-unified="fact"]')}).locator("pre")).toContainText('"delta": 5');
 await page.locator('[data-unified="prepare"]').click();
 await page.locator('[data-unified="execute"]').click();
 await page.locator('[data-unified="refresh"]').click();
 await expect(page.locator("pre").filter({hasText:'"executionStatus": "open"'})).toBeVisible();
 await page.locator('[data-unified="advance"]').click();
 await expect(page.locator("pre").filter({hasText:'"executionStatus": "in_progress"'})).toBeVisible();
 await page.locator('[data-unified="advance"]').click();
 await expect(page.locator("pre").filter({hasText:'"executionStatus": "done"'})).toBeVisible();
});
