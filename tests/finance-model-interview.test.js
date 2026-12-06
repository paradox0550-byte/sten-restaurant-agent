import test from "node:test";
import assert from "node:assert/strict";
import {InMemoryTenantMemory} from "../src/runtime/tenant-memory.js";
import {ToolRegistry} from "../src/runtime/tool-registry.js";
import {
  startFinancialModelInterview,recordFinancialModelAnswers,getNextFinancialModelQuestion,
  buildFinancialModelFromInterview,registerFinancialModelInterviewTools
} from "../src/finance/model-interview.js";

const starter=()=>startFinancialModelInterview({tenantId:"tenant-a",sessionId:"project-1"});
const coreFacts={
 "project.name":"Test restaurant","project.format":"restaurant","project.country":"Netherlands",
 "project.currency":"EUR","project.taxBasis":"VAT inclusive; tax regime to verify",
 "timeline.openingDate":"2027-01-01","timeline.horizonMonths":12,
 "operations.operatingDaysPerMonth":26,"operations.capacity":{value:60,unit:"seats"},
 "revenue.monthlyRevenueAtStabilization":120000,"costs.foodCostRate":30,
 "costs.payrollMonthly":30000,"costs.otherVariableRate":5,"costs.undistributedRate":3,"costs.fixedMonthly":20000,"costs.otherOperatingMonthly":2000,
 "investment.capexTotal":250000,"investment.workingCapital":20000,"investment.depreciationMonthly":5000,"investment.maintenanceCapexMonthly":1000,
 "tax.revenueIncludesVat":true,"tax.vatRate":21,"tax.profitTaxRate":19,"valuation.discountRate":12,"financing.hasDebt":false,"scenario.upsideRevenueChange":10,"scenario.downsideRevenueChange":15,"scenario.upsideFoodCostChange":-2,"scenario.downsideFoodCostChange":5
};
test("interview asks one essential question at a time and preserves missing values",()=>{
 let s=starter();
 assert.equal(getNextFinancialModelQuestion(s).question.path,"project.name");
 s=recordFinancialModelAnswers(s,{facts:{"project.name":"Test restaurant"},sourceText:"A restaurant called Test restaurant"});
 assert.equal(getNextFinancialModelQuestion(s).question.path,"project.format");
 assert.equal(s.answers.project.format,undefined);
});
test("debt fields are required only when user confirms debt financing",()=>{
 let s=recordFinancialModelAnswers(starter(),{facts:{"financing.hasDebt":true},sourceText:"Yes, loan"});
 assert.equal(getNextFinancialModelQuestion(s).question.path,"financing.debtAmount");
});
test("invalid answers are rejected and provenance is retained",()=>{
 const s=recordFinancialModelAnswers(starter(),{facts:{"project.currency":"EURO","project.name":"Cafe"},sourceText:"Cafe in EUR"});
 assert.equal(s.answers.project.currency,undefined);
 assert.equal(s.answers.project.name,"Cafe");
 assert.ok(s.rejectedAnswers.some(x=>x.path==="project.currency"));
 assert.equal(s.sources["project.name"].sourceText,"Cafe in EUR");
});
test("complete interview produces three cases using the canonical investment calculator",()=>{
 const s=recordFinancialModelAnswers(starter(),{facts:coreFacts,sourceText:"Project assumptions supplied by owner"});
 const result=buildFinancialModelFromInterview(s);
 assert.ok(["calculated","calculated_with_gaps"].includes(result.status));
 assert.equal(result.scenarios.length,3);
 assert.deepEqual(result.scenarios.map(x=>x.name),["base","upside","downside"]);
 assert.equal(result.scope.currency,"EUR");
 assert.ok(["proceed_to_due_diligence","revise_project_or_financing","insufficient_data"].includes(result.recommendation));
});
test("registered conversational tools persist state with tenant isolation",async()=>{
 const memory=new InMemoryTenantMemory(),registry=new ToolRegistry();
 registerFinancialModelInterviewTools({registry,sessionStore:memory});
 const permissions=["finance.model_interview.start","finance.model_interview.record_answers","finance.model_interview.next_question","finance.model_interview.build"];
 const started=await registry.execute({name:permissions[0],tenantId:"tenant-a",permissions,args:{sessionId:"s1"}});
 assert.equal(started.status,"started");
 const saved=await registry.execute({name:permissions[1],tenantId:"tenant-a",permissions,args:{sessionId:"s1",facts:{"project.name":"Cafe"},sourceText:"Cafe"}});
 assert.equal(saved.status,"saved");
 await assert.rejects(()=>registry.execute({name:permissions[2],tenantId:"tenant-b",permissions,args:{sessionId:"s1"}}),/not found/);
});
