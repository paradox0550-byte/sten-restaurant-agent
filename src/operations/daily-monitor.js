const DOMAINS = Object.freeze([
  "opening", "cash", "writeoffs", "stock", "labor", "sanitation", "discipline", "service"
]);
const SEVERITIES = new Set(["info", "low", "medium", "high", "critical"]);
const CONDITIONS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "status_is"]);
const FEED_STATES = new Set(["available", "missing", "stale", "error"]);
const text = value => typeof value === "string" && value.trim().length > 0;
const finite = Number.isFinite;
const withinScope = (rule, tenantId, establishmentId) =>
  rule.tenantId === tenantId &&
  (!rule.establishmentIds?.length || rule.establishmentIds.includes(establishmentId));

function compare(value, condition, expected) {
  if (condition === "status_is") return value === expected;
  if (condition === "eq") return value === expected;
  if (condition === "neq") return value !== expected;
  if (!finite(value) || !finite(expected)) return false;
  if (condition === "gt") return value > expected;
  if (condition === "gte") return value >= expected;
  if (condition === "lt") return value < expected;
  if (condition === "lte") return value <= expected;
  return false;
}

export function validateDailyMonitorRules(rules = []) {
  const errors = [];
  const ids = new Set();
  for (const [index, rule] of rules.entries()) {
    const p = `rules[${index}]`;
    if (!text(rule?.id)) errors.push(`${p}: id_required`);
    else if (ids.has(rule.id)) errors.push(`${p}: duplicate_id`);
    else ids.add(rule.id);
    if (!text(rule?.tenantId)) errors.push(`${p}: tenantId_required`);
    if (rule?.status !== "approved") errors.push(`${p}: rule_must_be_approved`);
    if (!DOMAINS.includes(rule?.domain)) errors.push(`${p}: unsupported_domain`);
    if (!text(rule?.metric)) errors.push(`${p}: metric_required`);
    if (!CONDITIONS.has(rule?.condition)) errors.push(`${p}: unsupported_condition`);
    if (rule?.condition === "status_is" && !text(rule?.expectedValue)) errors.push(`${p}: expected_status_required`);
    if (["eq", "neq", "gt", "gte", "lt", "lte"].includes(rule?.condition) &&
        !(finite(rule?.expectedValue) || typeof rule?.expectedValue === "string" || typeof rule?.expectedValue === "boolean")) {
      errors.push(`${p}: expectedValue_required`);
    }
    if (!SEVERITIES.has(rule?.severity)) errors.push(`${p}: valid_severity_required`);
    if (rule?.severity === "critical" && !text(rule?.escalationProcedureRef)) errors.push(`${p}: critical_rule_requires_escalation_procedure`);
    if (rule?.recurrenceThreshold !== undefined &&
        (!Number.isInteger(rule.recurrenceThreshold) || rule.recurrenceThreshold < 2 ||
         !finite(rule.recurrenceWindowDays) || rule.recurrenceWindowDays <= 0)) {
      errors.push(`${p}: recurrence_threshold_and_window_invalid`);
    }
    const a = rule?.actionTemplate;
    if (a && (!text(a.ownerRole) || !text(a.instruction) || !text(a.verificationMetric) ||
      !Number.isInteger(a.dueInMinutes) || a.dueInMinutes < 0)) {
      errors.push(`${p}: actionTemplate_requires_owner_instruction_verificationMetric_and_dueInMinutes`);
    }
  }
  return { valid: errors.length === 0, errors, ruleCount: rules.length };
}

function feedAssessment({ requiredFeeds = [], feeds = [], checkedAt }) {
  const byId = new Map(feeds.map(feed => [feed.id, feed]));
  const gaps = [];
  for (const requirement of requiredFeeds) {
    const id = typeof requirement === "string" ? requirement : requirement.id;
    const maxAgeMinutes = typeof requirement === "string" ? null : requirement.maxAgeMinutes;
    const feed = byId.get(id);
    if (!feed) {
      gaps.push({ feedId: id, status: "missing", reason: "feed_record_missing" });
      continue;
    }
    if (!FEED_STATES.has(feed.status)) {
      gaps.push({ feedId: id, status: "unknown", reason: "invalid_feed_status" });
      continue;
    }
    if (feed.status !== "available") {
      gaps.push({ feedId: id, status: feed.status, reason: feed.reason ?? `feed_${feed.status}` });
      continue;
    }
    if (maxAgeMinutes !== null) {
      const observedAt = Date.parse(feed.asOf ?? "");
      const now = Date.parse(checkedAt);
      if (!Number.isFinite(observedAt) || !Number.isFinite(now)) {
        gaps.push({ feedId: id, status: "unknown", reason: "feed_timestamp_missing_or_invalid" });
      } else if (now - observedAt > maxAgeMinutes * 60000) {
        gaps.push({ feedId: id, status: "stale", reason: "feed_exceeds_configured_freshness_window" });
      }
    }
  }
  return { required: requiredFeeds.length, gaps, complete: gaps.length === 0 };
}

export function detectDailyOperationalIssues({
  tenantId, establishmentId, shiftId = null, checkedAt = new Date().toISOString(),
  observations = [], rules = [], requiredFeeds = [], feeds = [], requiredObservations = [], history = []
} = {}) {
  if (!text(tenantId) || !text(establishmentId)) throw new Error("DAILY_MONITOR_TENANT_AND_ESTABLISHMENT_REQUIRED");
  if (!Number.isFinite(Date.parse(checkedAt))) throw new Error("DAILY_MONITOR_CHECKED_AT_INVALID");

  const scopedRules = rules.filter(rule => withinScope(rule, tenantId, establishmentId));
  const ruleCheck = validateDailyMonitorRules(scopedRules);
  const seenRuleIds = new Set();
  const applicableRules = scopedRules.filter(rule => {
    if (rule.status !== "approved" || !validateDailyMonitorRules([rule]).valid || seenRuleIds.has(rule.id)) return false;
    seenRuleIds.add(rule.id);
    return true;
  });
  const feedCheck = feedAssessment({ requiredFeeds, feeds, checkedAt });
  const observationMap = new Map();
  const invalidObservations = [];
  for (const observation of observations) {
    const valid = text(observation?.id) && observation.tenantId === tenantId &&
      observation.establishmentId === establishmentId && DOMAINS.includes(observation.domain) &&
      text(observation.metric) && text(observation.sourceId) && text(observation.observedAt) &&
      Number.isFinite(Date.parse(observation.observedAt));
    if (!valid) {
      invalidObservations.push({ observationId: observation?.id ?? null, reason: "scope_metric_timestamp_and_source_required" });
      continue;
    }
    const key = `${observation.domain}::${observation.metric}`;
    const list = observationMap.get(key) ?? [];
    list.push(observation);
    observationMap.set(key, list);
  }

  const ruleObservationGaps = applicableRules.flatMap(rule => {
    if (rule.required === false || observationMap.has(`${rule.domain}::${rule.metric}`)) return [];
    return [{ domain: rule.domain, metric: rule.metric, reason: "required_rule_observation_missing", requiredBy: rule.id, status: "missing" }];
  });
  const observationGaps = requiredObservations.flatMap(requirement => {
    const key = `${requirement.domain}::${requirement.metric}`;
    return observationMap.has(key) ? [] : [{
      domain: requirement.domain, metric: requirement.metric,
      reason: "required_observation_missing", requiredBy: requirement.requiredBy ?? null
    }];
  });

  const findings = [];
  const unassigned = [];
  for (const rule of applicableRules) {
    const candidates = observationMap.get(`${rule.domain}::${rule.metric}`) ?? [];
    for (const observation of candidates) {
      if (!compare(observation.value ?? observation.status, rule.condition, rule.expectedValue)) continue;
      const prior = history.filter(event =>
        event.tenantId === tenantId &&
        event.establishmentId === establishmentId &&
        event.ruleId === rule.id &&
        Number.isFinite(Date.parse(event.occurredAt)) &&
        Date.parse(event.occurredAt) >= Date.parse(checkedAt) - (rule.recurrenceWindowDays ?? 0) * 86400000 &&
        Date.parse(event.occurredAt) <= Date.parse(checkedAt)
      );
      const recurrenceCount = prior.length + 1;
      const repeated = rule.recurrenceThreshold !== undefined && recurrenceCount >= rule.recurrenceThreshold;
      const finding = {
        id: `finding-${rule.id}-${observation.id}`,
        tenantId, establishmentId, shiftId,
        ruleId: rule.id, ruleVersion: rule.version ?? null,
        domain: rule.domain, metric: rule.metric,
        severity: rule.severity,
        status: "detected",
        value: observation.value ?? observation.status,
        expected: { condition: rule.condition, value: rule.expectedValue },
        observedAt: observation.observedAt,
        detectedAt: checkedAt,
        sourceRefs: [observation.sourceId],
        sourceType: observation.sourceType ?? "unspecified",
        recurrenceCount, repeated,
        escalationRequired: rule.severity === "critical",
        escalationProcedureRef: rule.escalationProcedureRef ?? null,
        ownerRole: rule.actionTemplate?.ownerRole ?? null,
        actionTemplate: rule.actionTemplate ?? null
      };
      findings.push(finding);
      if (!rule.actionTemplate) unassigned.push({ findingId: finding.id, reason: "approved_action_template_missing" });
    }
  }

  const actionDrafts = findings.flatMap(finding => {
    const action = finding.actionTemplate;
    if (!action) return [];
    const dueAt = new Date(Date.parse(checkedAt) + action.dueInMinutes * 60000).toISOString();
    return [{
      id: `task-${finding.id}`,
      tenantId, establishmentId, shiftId,
      title: action.title ?? `Устранить отклонение: ${finding.metric}`,
      description: action.instruction,
      ownerRole: action.ownerRole,
      dueAt,
      verificationMetric: action.verificationMetric,
      priority: finding.severity,
      sourceReferences: finding.sourceRefs,
      findingId: finding.id,
      approvalRequired: true
    }];
  });

  const gaps = [...feedCheck.gaps, ...ruleObservationGaps, ...observationGaps.map(gap => ({ ...gap, status: "missing" }))];
  const status = gaps.length || invalidObservations.length || !ruleCheck.valid
    ? "incomplete"
    : applicableRules.length === 0
      ? "not_configured"
      : findings.length
        ? "attention_required"
        : "no_deviations_detected";
  return {
    status,
    scope: { tenantId, establishmentId, shiftId, checkedAt },
    domains: [...DOMAINS],
    ruleAssessment: ruleCheck,
    feedAssessment: feedCheck,
    findings,
    actionDrafts,
    unassigned,
    dataGaps: gaps,
    invalidObservations
  };
}

export const DAILY_OPERATION_DOMAINS = DOMAINS;
