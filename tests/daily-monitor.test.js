import test from "node:test";
import assert from "node:assert/strict";
import { DAILY_OPERATION_DOMAINS, detectDailyOperationalIssues, validateDailyMonitorRules } from "../src/operations/daily-monitor.js";
import { buildExpertAnalysis } from "../src/intelligence/engine.js";

const tenantId = "tenant-farsh";
const establishmentId = "farsh-main";
const checkedAt = "2026-12-01T10:00:00.000Z";
const actionTemplate = {
  ownerRole: "Менеджер смены",
  instruction: "Проверить отклонение, зафиксировать причину и выполнить утверждённое корректирующее действие.",
  verificationMetric: "Отклонение устранено и подтверждено повторной проверкой",
  dueInMinutes: 60
};

const observations = [
  ["opening", "opening_ready", "not_done", "opening-form"],
  ["cash", "cash_difference_rub", 1500, "pos-shift-report"],
  ["writeoffs", "writeoffs_rub", 12000, "iiko-writeoff-report"],
  ["stock", "stock_variance_rub", 8000, "iiko-stock-report"],
  ["labor", "labor_share_percent", 34, "payroll-report"],
  ["sanitation", "sanitation_check", "not_done", "sanitation-checklist"],
  ["discipline", "late_arrival", "not_done", "timekeeping-report"],
  ["service", "unresolved_guest_complaint", "not_done", "guest-case"]
].map(([domain, metric, value, sourceId], index) => ({
  id: "obs-" + domain,
  tenantId,
  establishmentId,
  domain,
  metric,
  value,
  status: typeof value === "string" ? value : undefined,
  sourceId,
  sourceType: domain === "cash" || domain === "writeoffs" || domain === "stock" || domain === "labor" ? "system_record" : "checklist_or_case",
  observedAt: checkedAt
}));

const rules = [
  { id: "r-opening", tenantId, status: "approved", domain: "opening", metric: "opening_ready", condition: "status_is", expectedValue: "not_done", severity: "high", actionTemplate },
  { id: "r-cash", tenantId, status: "approved", domain: "cash", metric: "cash_difference_rub", condition: "gt", expectedValue: 0, severity: "high", actionTemplate },
  { id: "r-writeoffs", tenantId, status: "approved", domain: "writeoffs", metric: "writeoffs_rub", condition: "gt", expectedValue: 5000, severity: "medium", actionTemplate },
  { id: "r-stock", tenantId, status: "approved", domain: "stock", metric: "stock_variance_rub", condition: "gt", expectedValue: 3000, severity: "medium", actionTemplate },
  { id: "r-labor", tenantId, status: "approved", domain: "labor", metric: "labor_share_percent", condition: "gt", expectedValue: 30, severity: "high", actionTemplate },
  { id: "r-sanitation", tenantId, status: "approved", domain: "sanitation", metric: "sanitation_check", condition: "status_is", expectedValue: "not_done", severity: "critical", escalationProcedureRef: "local.food-safety-escalation.v1", actionTemplate },
  { id: "r-discipline", tenantId, status: "approved", domain: "discipline", metric: "late_arrival", condition: "status_is", expectedValue: "not_done", severity: "low", actionTemplate },
  { id: "r-service", tenantId, status: "approved", domain: "service", metric: "unresolved_guest_complaint", condition: "status_is", expectedValue: "not_done", severity: "high", actionTemplate }
];

const input = overrides => ({
  tenantId, establishmentId, checkedAt, observations, rules,
  requiredFeeds: [], feeds: [], requiredObservations: [], history: [],
  ...overrides
});

test("daily monitor covers all eight requested restaurant control domains", () => {
  assert.deepEqual(DAILY_OPERATION_DOMAINS, ["opening", "cash", "writeoffs", "stock", "labor", "sanitation", "discipline", "service"]);
});

test("approved local rules detect issues across all eight domains and draft tasks with source references", () => {
  const result = detectDailyOperationalIssues(input());
  assert.equal(result.status, "attention_required");
  assert.equal(result.findings.length, 8);
  assert.equal(result.actionDrafts.length, 8);
  assert.deepEqual(new Set(result.findings.map(x => x.domain)), new Set(DAILY_OPERATION_DOMAINS));
  assert.ok(result.findings.find(x => x.domain === "sanitation").escalationRequired);
  assert.deepEqual(result.actionDrafts.find(x => x.findingId === "finding-r-cash-obs-cash").sourceReferences, ["pos-shift-report"]);
  assert.ok(result.actionDrafts.every(x => x.approvalRequired === true));
});

test("missing iiko or POS feeds remain data gaps and are never interpreted as zero", () => {
  const result = detectDailyOperationalIssues(input({
    observations: [],
    rules: [],
    requiredFeeds: ["iiko-sales", "pos-cash"],
    feeds: []
  }));
  assert.equal(result.status, "incomplete");
  assert.equal(result.findings.length, 0);
  assert.deepEqual(result.dataGaps.map(x => x.feedId).sort(), ["iiko-sales", "pos-cash"]);
});

test("stale feeds and absent required observations are surfaced separately", () => {
  const result = detectDailyOperationalIssues(input({
    observations: [],
    rules: [],
    requiredFeeds: [{ id: "payroll", maxAgeMinutes: 60 }],
    feeds: [{ id: "payroll", status: "available", asOf: "2026-12-01T07:00:00.000Z" }],
    requiredObservations: [{ domain: "opening", metric: "opening_ready", requiredBy: "approved-opening-checklist" }]
  }));
  assert.equal(result.status, "incomplete");
  assert.ok(result.dataGaps.some(x => x.feedId === "payroll" && x.status === "stale"));
  assert.ok(result.dataGaps.some(x => x.metric === "opening_ready" && x.status === "missing"));
});

test("an approved rule with no matching observation is reported as a data gap", () => {
  const result = detectDailyOperationalIssues(input({
    observations: [],
    rules: [rules[0]]
  }));
  assert.equal(result.status, "incomplete");
  assert.equal(result.findings.length, 0);
  assert.ok(result.dataGaps.some(x => x.requiredBy === "r-opening" && x.reason === "required_rule_observation_missing"));
});

test("rules and observations from another tenant cannot create findings", () => {
  const result = detectDailyOperationalIssues(input({
    observations: [{ ...observations[0], tenantId: "tenant-other" }],
    rules: [{ ...rules[0], tenantId: "tenant-other" }]
  }));
  assert.equal(result.findings.length, 0);
  assert.equal(result.status, "incomplete");
  assert.equal(result.invalidObservations.length, 1);
});

test("unapproved rules cannot trigger findings or tasks", () => {
  const result = detectDailyOperationalIssues(input({
    rules: [{ ...rules[0], status: "draft" }]
  }));
  assert.equal(result.findings.length, 0);
  assert.equal(result.actionDrafts.length, 0);
  assert.equal(result.ruleAssessment.valid, false);
});

test("critical rule without an approved escalation procedure is rejected", () => {
  const bad = { ...rules[5], escalationProcedureRef: undefined };
  assert.equal(validateDailyMonitorRules([bad]).valid, false);
  const result = detectDailyOperationalIssues(input({ rules: [bad], observations: [observations[5]] }));
  assert.equal(result.findings.length, 0);
  assert.equal(result.actionDrafts.length, 0);
  assert.equal(result.status, "incomplete");
});

test("missing local action template creates a finding but no invented owner or task", () => {
  const result = detectDailyOperationalIssues(input({
    rules: [{ ...rules[0], actionTemplate: undefined }],
    observations: [observations[0]]
  }));
  assert.equal(result.findings.length, 1);
  assert.equal(result.actionDrafts.length, 0);
  assert.equal(result.unassigned[0].reason, "approved_action_template_missing");
});

test("recurring deviations are detected only against matching tenant, site, rule and configured window", () => {
  const result = detectDailyOperationalIssues(input({
    observations: [observations[1]],
    rules: [{ ...rules[1], recurrenceThreshold: 2, recurrenceWindowDays: 7 }],
    history: [
      { tenantId, establishmentId, ruleId: "r-cash", occurredAt: "2026-11-29T10:00:00.000Z" },
      { tenantId: "tenant-other", establishmentId, ruleId: "r-cash", occurredAt: "2026-11-30T10:00:00.000Z" }
    ]
  }));
  assert.equal(result.findings[0].recurrenceCount, 2);
  assert.equal(result.findings[0].repeated, true);
});

test("expert analysis exposes daily monitoring findings as reviewable action recommendations", () => {
  const result = buildExpertAnalysis({
    query: "restaurant opening operations",
    knowledge: [{ id: "k-opening", title: "Restaurant opening operations", text: "Restaurant shift opening readiness and daily operations", topics: ["operations"] }],
    requiredInputs: ["period"],
    providedInputs: { period: "2026-12-01" },
    dailyOperationsInput: input({ observations: [observations[0]], rules: [rules[0]] })
  });
  assert.equal(result.dailyMonitoring.findings.length, 1);
  assert.equal(result.recommendations.length, 1);
  assert.equal(result.recommendations[0].ownerRole, "Менеджер смены");
});
