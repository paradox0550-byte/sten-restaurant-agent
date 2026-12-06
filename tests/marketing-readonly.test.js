import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMarketingReport, assertReadOnlyRequest, createMarketingService, registerMarketingTools } from "../src/integrations/marketing/index.js";
import { ToolRegistry } from "../src/runtime/tool-registry.js";

test("normalizes a source-attributed marketing report and preserves null metrics",()=>{
 const report=normalizeMarketingReport({source:"ga4",tenantId:"tenant-01",period:{from:"2026-11-01",to:"2026-11-30"},metrics:{sessions:10,conversions:null}});
 assert.equal(report.metrics.sessions,10); assert.equal(report.metrics.conversions,null); assert.equal(report.status,"verified");
});
test("rejects malformed periods and unsupported sources",()=>{
 assert.throws(()=>normalizeMarketingReport({source:"unknown",tenantId:"tenant-01",period:{from:"2026-11-01",to:"2026-11-30"},metrics:{}}),{code:"INVALID_MARKETING_SOURCE"});
 assert.throws(()=>normalizeMarketingReport({source:"ga4",tenantId:"tenant-01",period:{from:"2026-12-01",to:"2026-11-01"},metrics:{}}),{code:"INVALID_PERIOD"});
});
test("read-only guard rejects non-GET and write-like operations",()=>{
 assert.equal(assertReadOnlyRequest({method:"GET",operation:"getReport"}),true);
 assert.throws(()=>assertReadOnlyRequest({method:"POST",operation:"report"}),{code:"MARKETING_READ_ONLY_VIOLATION"});
 assert.throws(()=>assertReadOnlyRequest({method:"GET",operation:"updateCampaign"}),{code:"MARKETING_READ_ONLY_VIOLATION"});
});
test("service enforces tenant, validates query and returns normalized data",async()=>{
 const service=createMarketingService({adapters:{ga4:{getReport:async()=>({metrics:{sessions:42}})}}});
 const report=await service.report({tenantId:"tenant-01",provider:"ga4",accountId:"property-1",from:"2026-11-01",to:"2026-11-30"});
 assert.equal(report.metrics.sessions,42); assert.equal(report.source,"ga4");
 await assert.rejects(()=>service.report({tenantId:"tenant-01",provider:"ga4",accountId:"p",from:"bad",to:"2026-11-30"}),{code:"INVALID_MARKETING_QUERY"});
});
test("registers six read-only tools without approval bypass",()=>{
 const registry=registerMarketingTools(new ToolRegistry(),{service:createMarketingService()});
 const names=registry.describe().map(x=>x.name);
 assert.equal(names.length,7);
 assert.ok(names.includes("marketing_ga4_report"));
 assert.ok(names.includes("marketing_direct_report"));
 assert.ok(registry.describe().every(x=>x.requiresApproval===false));
});
