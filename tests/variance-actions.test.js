import test from "node:test";
import assert from "node:assert/strict";
import { buildVarianceActionDrafts } from "../src/workflow/variance-actions.js";
import { createManagementCycle } from "../src/workflow/cycle.js";
import { buildExpertAnalysis } from "../src/intelligence/engine.js";
import { analyzePlanFactVariances } from "../src/finance/variances.js";

const rows = [{
  id: "food-cost-oct",
  article: "Себестоимость",
  plan: 300000,
  actual: 360000,
  scope: "restaurant-1",
  period: "2026-10",
  currency: "RUB",
  unit: "RUB",
  definition: "monthly COGS",
  planSourceIds: ["approved-budget"],
  actualSourceIds: ["iiko-pnl"]
}];
const options = {
  directions: { cogs: "lower" },
  materiality: { cogs: { amount: 10000, percent: 3 } }
};
const rules = {
  cogs: {
    ownerRole: "Шеф-повар",
    dueOrTiming: "До следующего еженедельного разбора",
    verificationMetric: "Себестоимость за неделю, руб.",
    instruction: "Проверить списания, техкарты, закупочные цены и перерасход; представить причины и корректирующие действия.",
    priority: "high"
  }
};

test("only material unfavorable variances become action drafts", () => {
  const result = buildVarianceActionDrafts(analyzePlanFactVariances(rows, options), rules);
  assert.equal(result.actions.length, 1);
  assert.equal(result.actions[0].ownerRole, "Шеф-повар");
  assert.equal(result.actions[0].priority, "high");
  assert.deepEqual(result.actions[0].sourceReferences, ["approved-budget", "iiko-pnl"]);
});

test("missing approved action rule does not invent an owner or deadline", () => {
  const result = buildVarianceActionDrafts(analyzePlanFactVariances(rows, options), {});
  assert.equal(result.actions.length, 0);
  assert.equal(result.status, "rules_required");
  assert.deepEqual(result.unassigned[0].missing, ["ownerRole", "dueOrTiming", "verificationMetric", "instruction"]);
});

test("expert engine turns configured material variance into a manager recommendation", () => {
  const result = buildExpertAnalysis({
    query: "food cost plan fact",
    knowledge: [{ id: "k-food-cost", title: "Food cost control", text: "Food cost and COGS restaurant control", topics: ["finance"] }],
    requiredInputs: ["period"],
    providedInputs: { period: "2026-10" },
    varianceInput: { rows, options },
    varianceActionRules: rules
  });
  assert.equal(result.varianceActionDrafts.actions.length, 1);
  assert.equal(result.recommendations.length, 1);
  assert.match(result.recommendations[0].description, /План: 300000 RUB/);
});

test("expert management cycle creates a task and keeps variance source references", () => {
  const cycle = createManagementCycle({
    tenantId: "tenant-a",
    establishmentId: "restaurant-1",
    actor: "owner",
    expertAnalysisInput: {
      query: "food cost plan fact",
      knowledge: [{ id: "k-food-cost", title: "Food cost control", text: "Food cost and COGS restaurant control", topics: ["finance"] }],
      requiredInputs: ["period"],
      providedInputs: {
        period: "2026-10",
        evidence: [{ id: "approved-budget", class: "CORE", source: "Approved budget", scope: "restaurant-1", date: "2026-10-01" }]
      },
      varianceInput: { rows, options },
      varianceActionRules: rules
    }
  });
  assert.equal(cycle.status, "ready_for_approval");
  assert.equal(cycle.tasks.length, 1);
  assert.deepEqual(cycle.tasks[0].source_references, ["approved-budget", "iiko-pnl"]);
});
