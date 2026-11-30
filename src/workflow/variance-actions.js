const validText = value => typeof value === "string" && value.trim().length > 0;

/**
 * Turn only explicitly material, unfavorable plan/fact variances into task drafts.
 * The owner, deadline, verification metric and corrective instruction must come
 * from tenant-approved rules; the engine never invents them.
 */
export function buildVarianceActionDrafts(varianceAnalysis, rules = {}) {
  const actions = [];
  const unassigned = [];
  if (!varianceAnalysis || !Array.isArray(varianceAnalysis.results)) {
    return { status: "unavailable", actions, unassigned: [{ reason: "variance_analysis_missing" }] };
  }

  for (const variance of varianceAnalysis.results) {
    if (variance.impact !== "unfavorable" || variance.material !== true) continue;

    const rule = rules[variance.category];
    const missing = ["ownerRole", "dueOrTiming", "verificationMetric", "instruction"]
      .filter(key => !validText(rule?.[key]));
    if (missing.length) {
      unassigned.push({
        varianceId: variance.id,
        category: variance.category,
        reason: "approved_action_rule_incomplete",
        missing
      });
      continue;
    }

    const safeId = String(variance.id).replace(/[^a-zA-Z0-9_-]/g, "-");
    actions.push({
      id: `variance-${safeId}`,
      title: rule.title || `Разобрать отклонение: ${variance.article}`,
      description: [
        rule.instruction,
        `План: ${variance.plan} ${variance.unit}`,
        `Факт: ${variance.actual} ${variance.unit}`,
        `Отклонение: ${variance.deltaAbsolute} ${variance.unit}`,
        variance.deltaPercent === null ? "Отклонение в процентах: не рассчитывается при нулевом плане" : `Отклонение: ${variance.deltaPercent.toFixed(2)}%`
      ].join("\n"),
      ownerRole: rule.ownerRole,
      dueOrTiming: rule.dueOrTiming,
      verificationMetric: rule.verificationMetric,
      priority: rule.priority || "normal",
      sourceFactIds: [],
      evidenceIds: [],
      sourceReferences: variance.sourceIds,
      varianceId: variance.id,
      category: variance.category
    });
  }

  return {
    status: unassigned.length ? (actions.length ? "partially_assigned" : "rules_required") : "ready",
    actions,
    unassigned
  };
}
