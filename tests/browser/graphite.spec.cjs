const {test,expect}=require("@playwright/test");
test("Graphite unified lifecycle without external services",async({page})=>{
 await page.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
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
});
