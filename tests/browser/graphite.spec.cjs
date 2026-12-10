const {test,expect}=require("@playwright/test");
test.use({serviceWorkers:"block"});
test("Graphite unified lifecycle without external services",async({page,context})=>{
 const external=[];
 await context.route("**/*",r=>{if(new URL(r.request().url()).origin==="http://127.0.0.1:4173")return r.continue();external.push(r.request().url());return r.abort();});
 page.on("dialog",d=>d.accept());
 await page.goto("http://127.0.0.1:4173/tasks?fixture=1");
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
 expect(external).toEqual([]);
});
