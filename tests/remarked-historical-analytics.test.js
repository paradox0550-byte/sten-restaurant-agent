import test from "node:test";
import assert from "node:assert/strict";
import {historicalAnalytics} from "../src/integrations/loyalty/historical-analytics.js";
test("observed revenue and distinct visit days; incomplete coverage suppresses cohort retention",()=>{
 const records=[{purchaseId:"a",guestId:"g",date:"2026-12-01",amountCents:10000},{purchaseId:"b",guestId:"g",date:"2026-12-02",amountCents:20000}];
 const r=historicalAnalytics({records,covered:["2026-12-01","2026-12-02"],start:"2026-12-01",end:"2026-12-31"});
 assert.equal(r.ltv.averageRevenue,300);assert.equal(r.retention.repeatRate,100);assert.equal(r.coverage.complete,false);assert.equal(r.retention.cohorts[0].retention30,null);
 assert.throws(()=>historicalAnalytics({records:[...records,records[0]],covered:["2026-12-01","2026-12-02"],start:"2026-12-01",end:"2026-12-31"}));
});
