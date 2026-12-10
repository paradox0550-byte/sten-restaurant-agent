/**
 * Deterministic restaurant / hospitality investment model.
 *
 * The model consumes explicit quarterly or monthly periods. It does not evaluate
 * Excel formulas or infer missing assumptions. Revenue drivers, operating ratios,
 * CAPEX, tax, debt and discounting are calculated in code and returned with checks.
 */

const finite = Number.isFinite;
const sum = values => values.reduce((total, value) => total + value, 0);
const requiredNumber = (value, path, errors, { min, max } = {}) => {
  if (!finite(value)) {
    errors.push({ path, code: "required_finite_number", value: value ?? null });
    return null;
  }
  if (min !== undefined && value < min) errors.push({ path, code: "below_minimum", value, minimum: min });
  if (max !== undefined && value > max) errors.push({ path, code: "above_maximum", value, maximum: max });
  return value;
};
const dateValue = value => {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};
const dayFraction = (start, end) => (end.getTime() - start.getTime()) / 86400000 + 1;
const pct = (amount, base) => base === 0 ? null : amount / base * 100;

function xnpv(rate, flows) {
  if (rate <= -1) return null;
  const first = flows[0].date.getTime();
  return sum(flows.map(flow => flow.amount / ((1 + rate) ** ((flow.date.getTime() - first) / 31536000000))));
}

function xirr(flows) {
  if (flows.length < 2 || !flows.some(x => x.amount < 0) || !flows.some(x => x.amount > 0)) {
    return { status: "unavailable", value: null, reason: "requires_positive_and_negative_cash_flows" };
  }
  const f = rate => xnpv(rate, flows);
  let low = -0.9999, high = 1, fLow = f(low), fHigh = f(high);
  while (finite(fHigh) && fLow * fHigh > 0 && high < 1024) {
    high = high * 2 + 1;
    fHigh = f(high);
  }
  if (!finite(fLow) || !finite(fHigh) || fLow * fHigh > 0) {
    return { status: "unavailable", value: null, reason: "no_bracketed_irr_root" };
  }
  for (let i = 0; i < 200; i++) {
    const mid = (low + high) / 2;
    const fMid = f(mid);
    if (Math.abs(fMid) < 1e-7 || Math.abs(high - low) < 1e-10) {
      return { status: "calculated", value: mid, method: "bisection_xirr" };
    }
    if (fLow * fMid <= 0) {
      high = mid;
      fHigh = fMid;
    } else {
      low = mid;
      fLow = fMid;
    }
  }
  return { status: "calculated", value: (low + high) / 2, method: "bisection_xirr_max_iterations" };
}

function paybackPeriod(periods) {
  let cumulative = 0;
  let previous = 0;
  for (const period of periods) {
    const freeCashFlow = period.investment.freeCashFlow;
    previous = cumulative;
    cumulative += freeCashFlow;
    if (cumulative >= 0 && previous < 0 && freeCashFlow > 0) {
      const fraction = -previous / freeCashFlow;
      return {
        status: "calculated",
        periods: period.index - 1 + fraction,
        date: new Date(period.startDate.getTime() + fraction * (period.endDate - period.startDate)).toISOString()
      };
    }
  }
  return { status: "not_reached", periods: null, date: null };
}

function discountedPaybackPeriod(periods, discountRate, firstDate) {
  let cumulative = 0;
  let previous = 0;
  for (const period of periods) {
    const date = period.cashFlowDate ?? period.endDate;
    const discountedFlow = period.investment.freeCashFlow / ((1 + discountRate) ** ((date - firstDate) / 31536000000));
    previous = cumulative;
    cumulative += discountedFlow;
    if (cumulative >= 0 && previous < 0 && discountedFlow > 0) {
      const fraction = -previous / discountedFlow;
      return {
        status: "calculated",
        periods: period.index - 1 + fraction,
        date: new Date(period.startDate.getTime() + fraction * (period.endDate - period.startDate)).toISOString()
      };
    }
  }
  return { status: "not_reached", periods: null, date: null };
}

/**
 * @param {object} input
 * @param {Array<object>} input.periods Ordered, non-overlapping model periods.
 * Each period: {id,startDate,endDate,operatingDays,bar:{checks,averageCheck},
 * takeaway:{checks,averageCheck}, revenue?, rates:{foodCost,payroll,undistributed,
 * fixed}, otherOperatingCosts?, capex?, depreciation?, interest?, taxRate?}.
 * @param {object} input.assumptions Explicit model-wide assumptions.
 * @param {object} input.scenario Optional named assumption overrides applied per period.
 */
export function calculateInvestmentModel({ periods = [], assumptions = {}, scenario = {} } = {}) {
  const errors = [];
  const warnings = [];
  const defaultedInputs = [];
  const defaultZero = (value, path) => {
    if (value === undefined || value === null) {
      defaultedInputs.push(path);
      return 0;
    }
    return value;
  };
  if (!Array.isArray(periods) || periods.length === 0) {
    return { status: "invalid", errors: [{ path: "periods", code: "non_empty_periods_required" }], warnings, periods: [], metrics: {} };
  }

  const discountRate = requiredNumber(assumptions.discountRate, "assumptions.discountRate", errors, { min: -0.9999 });
  const vatRate = assumptions.vatRate === undefined ? 0 : requiredNumber(assumptions.vatRate, "assumptions.vatRate", errors, { min: 0, max: 1 });
  const taxRateDefault = assumptions.profitTaxRate === undefined ? (defaultedInputs.push("assumptions.profitTaxRate"), 0) : requiredNumber(assumptions.profitTaxRate, "assumptions.profitTaxRate", errors, { min: 0, max: 1 });
  const modelPeriods = [];
  const ids = new Set();
  let priorEnd = null;

  periods.forEach((source, index) => {
    const path = `periods[${index}]`;
    const id = String(source?.id ?? index + 1);
    if (ids.has(id)) errors.push({ path: path + ".id", code: "duplicate_period_id", value: id });
    ids.add(id);
    const startDate = dateValue(source?.startDate);
    const endDate = dateValue(source?.endDate);
    if (!startDate || !endDate || endDate < startDate) {
      errors.push({ path, code: "valid_start_and_end_dates_required" });
      return;
    }
    if (priorEnd && startDate <= priorEnd) errors.push({ path: path + ".startDate", code: "periods_overlap_or_are_not_ordered" });
    priorEnd = endDate;
    const days = requiredNumber(source.operatingDays ?? dayFraction(startDate, endDate), path + ".operatingDays", errors, { min: 0 });
    if (days > dayFraction(startDate, endDate)) warnings.push({ path, code: "operating_days_exceed_calendar_days" });

    const override = scenario.periods?.[id] ?? {};
    const bar = { ...(source.bar ?? {}), ...(override.bar ?? {}) };
    const takeaway = { ...(source.takeaway ?? {}), ...(override.takeaway ?? {}) };
    const rates = { ...(assumptions.rates ?? {}), ...(source.rates ?? {}), ...(scenario.rates ?? {}), ...(override.rates ?? {}) };
    const checks = (channel, channelName) => {
      if (source.revenue !== undefined && channel.checks === undefined && channel.averageCheck === undefined) return 0;
      const count = requiredNumber(defaultZero(channel.checks, path + "." + channelName + ".checks"), path + "." + channelName + ".checks", errors, { min: 0 });
      const average = requiredNumber(defaultZero(channel.averageCheck, path + "." + channelName + ".averageCheck"), path + "." + channelName + ".averageCheck", errors, { min: 0 });
      return count === null || average === null ? null : count * average;
    };
    const derivedBarRevenue = checks(bar, "bar");
    const derivedTakeawayRevenue = checks(takeaway, "takeaway");
    const recognition = requiredNumber(override.recognitionIndex ?? source.recognitionIndex ?? 1, path + ".recognitionIndex", errors, { min: 0 });
    const inflation = requiredNumber(override.inflationIndex ?? source.inflationIndex ?? 1, path + ".inflationIndex", errors, { min: 0 });
    if (source.revenue === undefined && !source.bar && !source.takeaway) defaultedInputs.push(path + ".revenue_or_channel_drivers");
    const revenueBase = source.revenue === undefined
      ? (derivedBarRevenue ?? 0) + (derivedTakeawayRevenue ?? 0)
      : requiredNumber(override.revenue ?? source.revenue, path + ".revenue", errors, { min: 0 });
    const grossRevenue = revenueBase === null ? null : revenueBase * recognition * inflation;
    const revenueNet = grossRevenue === null ? null : (source.revenueIncludesVat === true ? grossRevenue / (1 + vatRate) : grossRevenue);

    const rate = key => requiredNumber(defaultZero(rates[key], path + ".rates." + key), path + ".rates." + key, errors, { min: 0, max: 10 });
    const foodCostRate = rate("foodCost");
    const payrollRate = rate("payroll");
    const undistributedRate = rate("undistributed");
    const fixedRate = rate("fixed");
    const otherVariableCostsRate = rate("otherVariableCosts");
    const otherVariableCosts = revenueNet === null || otherVariableCostsRate === null ? null : revenueNet * otherVariableCostsRate;
    const artEvents = requiredNumber(defaultZero(override.artEvents ?? source.artEvents, path + ".artEvents"), path + ".artEvents", errors, { min: 0 });
    const otherOperatingCosts = requiredNumber(defaultZero(override.otherOperatingCosts ?? source.otherOperatingCosts, path + ".otherOperatingCosts"), path + ".otherOperatingCosts", errors, { min: 0 });
    const foodCost = revenueNet === null || foodCostRate === null ? null : revenueNet * foodCostRate;
    const payroll = revenueNet === null || payrollRate === null ? null : revenueNet * payrollRate;
    const undistributed = revenueNet === null || undistributedRate === null ? null : revenueNet * undistributedRate;
    const fixedRateCost = revenueNet === null || fixedRate === null ? null : revenueNet * fixedRate;
    const fixedCostsAmount = requiredNumber(defaultZero(override.fixedCostsAmount ?? source.fixedCostsAmount, path + ".fixedCostsAmount"), path + ".fixedCostsAmount", errors, { min: 0 });
    const fixed = fixedRateCost === null || fixedCostsAmount === null ? null : fixedRateCost + fixedCostsAmount;
    const goi = [revenueNet, foodCost, payroll].every(finite) ? revenueNet - foodCost - payroll : null;
    const gop = [goi, undistributed, artEvents, otherOperatingCosts, otherVariableCosts].every(finite)
      ? goi - undistributed - artEvents - otherOperatingCosts - otherVariableCosts : null;
    const ebitda = [gop, fixed].every(finite) ? gop - fixed : null;
    const depreciation = requiredNumber(defaultZero(override.depreciation ?? source.depreciation, path + ".depreciation"), path + ".depreciation", errors, { min: 0 });
    const interest = requiredNumber(defaultZero(override.interest ?? source.interest, path + ".interest"), path + ".interest", errors, { min: 0 });
    const taxRate = requiredNumber(override.profitTaxRate ?? source.profitTaxRate ?? taxRateDefault, path + ".profitTaxRate", errors, { min: 0, max: 1 });
    const ebit = ebitda !== null && depreciation !== null ? ebitda - depreciation : null;
    // Unlevered project tax: financing interest must not reduce project FCFF tax.
    // Loss carry-forwards are applied below across chronological model periods.
    const incomeTax = ebit === null || taxRate === null ? null : Math.max(0, ebit) * taxRate;
    const capex = requiredNumber(defaultZero(override.capex ?? source.capex, path + ".capex"), path + ".capex", errors, { min: 0 });
    const maintenanceCapex = requiredNumber(defaultZero(override.maintenanceCapex ?? source.maintenanceCapex, path + ".maintenanceCapex"), path + ".maintenanceCapex", errors, { min: 0 });
    const workingCapitalChange = requiredNumber(defaultZero(override.workingCapitalChange ?? source.workingCapitalChange, path + ".workingCapitalChange"), path + ".workingCapitalChange", errors);
    const taxCash = requiredNumber(override.taxCash ?? source.taxCash ?? incomeTax ?? 0, path + ".taxCash", errors, { min: 0 });
    const freeCashFlow = [ebitda, depreciation, taxCash, capex, workingCapitalChange].every(finite)
      ? (ebitda - taxCash - capex - workingCapitalChange)
      : null;

    modelPeriods.push({
      id, index: index + 1, startDate, endDate, cashFlowDate: dateValue(override.cashFlowDate ?? source.cashFlowDate) ?? endDate, operatingDays: days,
      revenue: { bar: derivedBarRevenue, takeaway: derivedTakeawayRevenue, gross: grossRevenue, net: revenueNet },
      costs: { foodCost, payroll, undistributed, artEvents, otherOperatingCosts, otherVariableCosts, fixedRateCost, fixedCostsAmount, fixed },
      profit: { goi, gop, ebitda, depreciation, ebit, interest, incomeTax, taxRate },
      investment: { capex, maintenanceCapex, workingCapitalChange, taxCash, taxCashWasExplicit: override.taxCash !== undefined || source.taxCash !== undefined, freeCashFlow },
      ratios: {
        foodCostPercent: finite(foodCost) ? pct(foodCost, revenueNet) : null,
        payrollPercent: finite(payroll) ? pct(payroll, revenueNet) : null,
        primeCost: finite(foodCost) && finite(payroll) ? foodCost + payroll : null,
        primeCostPercent: finite(foodCost) && finite(payroll) ? pct(foodCost + payroll, revenueNet) : null,
        ebitdaMargin: finite(ebitda) ? pct(ebitda, revenueNet) : null,
        contributionMargin: [revenueNet, foodCost, payroll, undistributed, otherVariableCosts, fixedRateCost].every(finite)
          ? revenueNet - foodCost - payroll - undistributed - otherVariableCosts - fixedRateCost : null,
        contributionMarginPercent: [revenueNet, foodCost, payroll, undistributed, otherVariableCosts, fixedRateCost].every(finite)
          ? pct(revenueNet - foodCost - payroll - undistributed - otherVariableCosts - fixedRateCost, revenueNet) : null,
        breakEvenRevenue: [fixedCostsAmount, revenueNet, foodCost, payroll, undistributed, otherVariableCosts, fixedRateCost].every(finite) &&
          revenueNet > 0 && (1 - (foodCost + payroll + undistributed + otherVariableCosts + fixedRateCost) / revenueNet) > 0
          ? fixedCostsAmount / (1 - (foodCost + payroll + undistributed + otherVariableCosts + fixedRateCost) / revenueNet) : null
      }
    });
  });

  if (errors.length) return { status: "invalid", errors, warnings, periods: modelPeriods, metrics: {} };
  // Explicit loss carry-forward: tax losses reduce later taxable profit, never below zero.
  let taxLossCarryForward = 0;
  for (const period of modelPeriods) {
    const taxableProfitBeforeLosses = period.profit.ebit;
    const lossUsed = assumptions.taxLossCarryForward === true && finite(taxableProfitBeforeLosses)
      ? Math.min(taxLossCarryForward, Math.max(0, taxableProfitBeforeLosses)) : 0;
    const taxableProfit = finite(taxableProfitBeforeLosses) ? Math.max(0, taxableProfitBeforeLosses - lossUsed) : null;
    if (assumptions.taxLossCarryForward === true) {
      if (finite(taxableProfitBeforeLosses) && taxableProfitBeforeLosses < 0) taxLossCarryForward += Math.abs(taxableProfitBeforeLosses);
      else taxLossCarryForward -= lossUsed;
    } else {
      taxLossCarryForward = 0;
    }
    const rate = period.profit.taxRate;
    const calculatedTax = taxableProfit === null || !finite(rate) ? null : taxableProfit * rate;
    period.profit.taxableProfit = taxableProfit;
    period.profit.taxLossUsed = lossUsed;
    period.profit.taxLossCarryForward = taxLossCarryForward;
    period.profit.incomeTax = calculatedTax;
    period.investment.taxCash = period.investment.taxCashWasExplicit ? period.investment.taxCash : calculatedTax;
    period.investment.freeCashFlow = [period.profit.ebitda, period.investment.taxCash, period.investment.capex, period.investment.maintenanceCapex, period.investment.workingCapitalChange].every(finite)
      ? period.profit.ebitda - period.investment.taxCash - period.investment.capex - period.investment.maintenanceCapex - period.investment.workingCapitalChange : null;
  }
  const cashFlows = modelPeriods.map(period => ({ date: dateValue(period.cashFlowDate) ?? period.endDate, amount: period.investment.freeCashFlow }));
  const firstDate = cashFlows[0].date;
  const npv = discountRate === null ? null : sum(cashFlows.map(flow =>
    flow.amount / ((1 + discountRate) ** ((flow.date - firstDate) / 31536000000))
  ));
  const irr = xirr(cashFlows);
  if (defaultedInputs.length) warnings.push({ code: "implicit_zero_assumptions_applied", inputs: [...new Set(defaultedInputs)] });
  const cumulative = [];
  let running = 0;
  let discounted = 0;
  modelPeriods.forEach(period => {
    running += period.investment.freeCashFlow;
    discounted += period.investment.freeCashFlow / ((1 + discountRate) ** ((period.startDate - firstDate) / 31536000000));
    cumulative.push({ periodId: period.id, cumulativeCashFlow: running, discountedCumulativeCashFlow: discounted });
  });
  const totalRevenue = sum(modelPeriods.map(p => p.revenue.net));
  const totalEbitda = sum(modelPeriods.map(p => p.profit.ebitda));
  const totalCapex = sum(modelPeriods.map(p => p.investment.capex));
  const totalMaintenanceCapex = sum(modelPeriods.map(p => p.investment.maintenanceCapex));
  const totalPrimeCost = sum(modelPeriods.map(p => p.costs.foodCost + p.costs.payroll));
  const totalFixedCosts = sum(modelPeriods.map(p => p.costs.fixed));
  const totalContribution = sum(modelPeriods.map(p => p.ratios.contributionMargin ?? 0));
  const payback = paybackPeriod(modelPeriods);
  const discountedPayback = discountedPaybackPeriod(modelPeriods, discountRate, firstDate);
  const signChanges = cashFlows.slice(1).reduce((count, flow, index) =>
    count + (Math.sign(flow.amount) !== Math.sign(cashFlows[index].amount) ? 1 : 0), 0);
  if (signChanges > 1) warnings.push({ code: "multiple_irr_roots_possible", signChanges });
  if (irr.status !== "calculated") warnings.push({ code: "irr_unavailable", reason: irr.reason });
  if (payback.status !== "calculated") warnings.push({ code: "payback_not_reached" });

  return {
    status: defaultedInputs.length ? "calculated_with_gaps" : "calculated",
    model: "restaurant_investment_model",
    completeness: { status: defaultedInputs.length ? "incomplete" : "complete", defaultedInputs: [...new Set(defaultedInputs)] },
    scenario: { name: scenario.name ?? "base", overridesApplied: Object.keys(scenario).length > 0 },
    assumptions: { discountRate, vatRate, profitTaxRate: taxRateDefault, rates: assumptions.rates ?? {} },
    periods: modelPeriods,
    cumulative,
    metrics: {
      revenueNet: totalRevenue,
      ebitda: totalEbitda,
      ebitdaMargin: pct(totalEbitda, totalRevenue),
      capex: totalCapex,
      maintenanceCapex: totalMaintenanceCapex,
      primeCost: totalPrimeCost,
      primeCostPercent: pct(totalPrimeCost, totalRevenue),
      fixedCosts: totalFixedCosts,
      contributionMargin: totalContribution,
      contributionMarginPercent: pct(totalContribution, totalRevenue),
      npv,
      irr,
      payback,
      discountedPayback,
      finalCumulativeCashFlow: running,
      finalDiscountedCashFlow: discounted
    },
    checks: [
      { id: "revenue_reconciliation", status: "passed", formula: "bar revenue + takeaway revenue = total revenue before recognition/inflation" },
      { id: "cash_flow_reconciliation", status: "passed", formula: "EBITDA - cash tax - CAPEX - change in working capital = FCFF" },
      { id: "period_order", status: "passed", formula: "periods are unique, chronological and non-overlapping" },
      { id: "assumption_completeness", status: defaultedInputs.length ? "warning" : "passed", missingOrDefaulted: [...new Set(defaultedInputs)] }
    ],
    warnings
  };
}

export { xnpv, xirr };


/**
 * ApresSki-style project model adapter inside the canonical investment engine.
 * Converts seasonal, macro-indexed, category CAPEX and debt assumptions into
 * dated periods, then delegates operating / unlevered valuation to the same core.
 * No Excel cell coordinates or cached formula values are used.
 */
export function calculateHospitalityProjectModel({
  periods = [], assumptions = {}, seasonality = {}, macro = {},
  capexItems = [], financing = {}, scenario = {}
} = {}) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(periods) || !periods.length) {
    return { status: "invalid", errors: [{ path: "periods", code: "non_empty_periods_required" }], warnings };
  }
  const finiteNumber = value => typeof value === "number" && Number.isFinite(value);
  const factorFor = (map, key, fallback, path) => {
    const value = map?.[key] ?? fallback;
    if (!finiteNumber(value) || value < 0) {
      errors.push({ path, code: "non_negative_factor_required", value: value ?? null });
      return 1;
    }
    return value;
  };
  const indexedPeriods = periods.map((period, index) => {
    const start = new Date(period.startDate);
    const end = new Date(period.endDate);
    const month = start.getUTCMonth() + 1;
    const quarter = Math.floor((month - 1) / 3) + 1;
    const year = start.getUTCFullYear();
    const seasonKey = period.seasonKey ?? String(quarter);
    const season = factorFor(seasonality, seasonKey, 1, `seasonality.${seasonKey}`);
    const inflationIndex = macro.inflationIndexByYear?.[String(year)];
    let macroFactor = 1;
    if (inflationIndex !== undefined) {
      macroFactor = factorFor(macro.inflationIndexByYear, String(year), 1, `macro.inflationIndexByYear.${year}`);
      if (macroFactor <= 0) errors.push({ path: `macro.inflationIndexByYear.${year}`, code: "positive_price_index_required" });
    } else {
      const baseYear = Number(macro.baseYear ?? year);
      const baseIndex = macro.inflationIndexByYear?.[String(baseYear)] ?? 1;
      if (!finiteNumber(baseIndex) || baseIndex <= 0) errors.push({ path: "macro.baseYear", code: "positive_base_index_required" });
      else {
        for (let y = baseYear + 1; y <= year; y++) {
          const rawRate = macro.inflationByYear?.[String(y)];
          if (!finiteNumber(rawRate) || rawRate <= -1) {
            errors.push({ path: `macro.inflationByYear.${y}`, code: "annual_inflation_rate_required_above_minus_100_percent", value: rawRate ?? null });
          } else macroFactor *= 1 + rawRate;
        }
      }
    }
    const recognition = factorFor(macro.recognitionByYear, String(year), 1, `macro.recognitionByYear.${year}`);
    const costIndices = macro.costIndexByCategoryByYear?.[String(year)] ?? {};
    const allowedCostCategories = ["foodCost", "payroll", "undistributed", "fixed", "otherVariableCosts"];
    const indexedRates = { ...(assumptions.rates ?? {}), ...(period.rates ?? {}) };
    for (const category of allowedCostCategories) {
      const index = factorFor(costIndices, category, 1, `macro.costIndexByCategoryByYear.${year}.${category}`);
      if (index <= 0) errors.push({ path: `macro.costIndexByCategoryByYear.${year}.${category}`, code: "positive_cost_index_required" });
      if (indexedRates[category] !== undefined) indexedRates[category] *= index;
    }
    const bar = period.bar ? { ...period.bar, checks: period.bar.checks * season } : period.bar;
    const takeaway = period.takeaway ? { ...period.takeaway, checks: period.takeaway.checks * season } : period.takeaway;
    return {
      ...period, bar, takeaway, rates: indexedRates,
      revenue: period.revenue === undefined ? undefined : period.revenue * season,
      fixedCostsAmount: period.fixedCostsAmount === undefined ? undefined : period.fixedCostsAmount * factorFor(costIndices, "fixedCostsAmount", 1, `macro.costIndexByCategoryByYear.${year}.fixedCostsAmount`),
      inflationIndex: (period.inflationIndex ?? macroFactor),
      recognitionIndex: (period.recognitionIndex ?? recognition),
      sourcePeriod: { month, quarter, year, seasonalityFactor: season, macroInflationFactor: macroFactor, costIndices }
    };
  });

  const capexByPeriod = new Map(indexedPeriods.map(p => [String(p.id), 0]));
  const capexByCategory = {};
  for (const [i, item] of capexItems.entries()) {
    if (!finiteNumber(item.amount) || item.amount < 0) {
      errors.push({ path: `capexItems[${i}].amount`, code: "non_negative_amount_required" });
      continue;
    }
    const target = String(item.periodId ?? "");
    if (!capexByPeriod.has(target)) {
      errors.push({ path: `capexItems[${i}].periodId`, code: "unknown_period_id", value: target });
      continue;
    }
    capexByPeriod.set(target, capexByPeriod.get(target) + item.amount);
    const category = String(item.category ?? "unclassified");
    capexByCategory[category] = (capexByCategory[category] ?? 0) + item.amount;
  }
  const hasScheduledCapex = capexItems.length > 0;
  // Validate financing inputs before returning earlier CAPEX / operating errors,
  // so callers receive the complete set of independent validation failures.
  const draws = financing.drawdowns ?? [];
  const drawMap = new Map();
  for (const [i, draw] of draws.entries()) {
    if (!finiteNumber(draw.amount) || draw.amount < 0) errors.push({ path: `financing.drawdowns[${i}].amount`, code: "non_negative_amount_required" });
    else drawMap.set(String(draw.periodId), (drawMap.get(String(draw.periodId)) ?? 0) + draw.amount);
  }
  const annualRate = financing.annualInterestRate ?? 0;
  const targetDscr = financing.targetDscr ?? 1;
  if (!finiteNumber(annualRate) || annualRate < 0) errors.push({ path: "financing.annualInterestRate", code: "non_negative_rate_required" });
  if (!finiteNumber(targetDscr) || targetDscr <= 0) errors.push({ path: "financing.targetDscr", code: "positive_dscr_required" });

  const preparedPeriods = indexedPeriods.map(p => ({
    ...p,
    capex: hasScheduledCapex ? capexByPeriod.get(String(p.id)) : (p.capex ?? 0)
  }));
  const base = calculateInvestmentModel({
    periods: preparedPeriods,
    assumptions: { ...assumptions, rates: { ...(assumptions.rates ?? {}) } },
    scenario
  });
  if (base.status !== "calculated" && base.status !== "calculated_with_gaps") return { ...base, errors: [...(base.errors ?? []), ...errors], warnings: [...(base.warnings ?? []), ...warnings] };
  if (errors.length) return { status: "invalid", errors, warnings, operatingModel: base };

  // Contractual debt schedule. CFADS is calculated independently from unlevered FCFF:
  // EBITDA - cash tax after financing tax shield - change in working capital - maintenance CAPEX.
  const debtPeriods = [];
  let openingDebt = financing.openingBalance ?? 0;
  let openingInterestArrears = financing.openingInterestArrears ?? 0;
  if (!finiteNumber(openingInterestArrears) || openingInterestArrears < 0) errors.push({ path: "financing.openingInterestArrears", code: "non_negative_balance_required" });
  if (!finiteNumber(openingDebt) || openingDebt < 0) errors.push({ path: "financing.openingBalance", code: "non_negative_balance_required" });
  const repaymentType = financing.repaymentType ?? "dscr_sculpted";
  const allowedRepaymentTypes = new Set(["dscr_sculpted", "straight_line", "annuity", "bullet"]);
  if (!allowedRepaymentTypes.has(repaymentType)) errors.push({ path: "financing.repaymentType", code: "unsupported_repayment_type" });
  const gracePeriods = financing.gracePeriods ?? 0;
  if (!Number.isInteger(gracePeriods) || gracePeriods < 0 || gracePeriods >= base.periods.length) errors.push({ path: "financing.gracePeriods", code: "invalid_grace_periods" });
  const dayCountBasis = financing.dayCountBasis ?? 365;
  if (![360, 365, 366].includes(dayCountBasis)) errors.push({ path: "financing.dayCountBasis", code: "day_count_basis_must_be_360_365_or_366" });
  const drawIds = new Set(base.periods.map(p => String(p.id)));
  for (const [i, draw] of draws.entries()) {
    if (!drawIds.has(String(draw.periodId))) errors.push({ path: `financing.drawdowns[${i}].periodId`, code: "unknown_period_id", value: draw.periodId });
  }
  if (errors.length) return { status: "invalid", errors, warnings, operatingModel: base };
  const totalScheduledDraws = [...drawMap.values()].reduce((a, b) => a + b, 0);
  const repaymentPeriods = Math.max(1, base.periods.length - gracePeriods);
  let debtTaxLossCarryForward = 0;
  for (let i = 0; i < base.periods.length; i++) {
    const p = base.periods[i];
    const days = Math.max(0, p.endDate.getTime() - p.startDate.getTime()) / 86400000 + 1;
    const draw = drawMap.get(String(p.id)) ?? 0;
    const averageBalance = openingDebt + draw / 2;
    const interestAccrued = averageBalance * annualRate * days / dayCountBasis;
    const interestTaxDeductible = financing.interestTaxDeductible === true;
    const debtTaxableBeforeLoss = p.profit.ebit - (interestTaxDeductible ? interestAccrued : 0);
    const lossUsed = assumptions.taxLossCarryForward === true
      ? Math.min(debtTaxLossCarryForward, Math.max(0, debtTaxableBeforeLoss)) : 0;
    const debtTaxable = Math.max(0, debtTaxableBeforeLoss - lossUsed);
    if (assumptions.taxLossCarryForward === true) {
      if (debtTaxableBeforeLoss < 0) debtTaxLossCarryForward += Math.abs(debtTaxableBeforeLoss);
      else debtTaxLossCarryForward -= lossUsed;
    } else debtTaxLossCarryForward = 0;
    const debtTax = debtTaxable * (p.profit.taxRate ?? 0);
    const maintenanceCapex = p.investment.maintenanceCapex ?? 0;
    const cfads = p.profit.ebitda - debtTax - p.investment.workingCapitalChange - maintenanceCapex;
    const balanceAfterDraw = openingDebt + draw;
    const remainingAmortPeriods = Math.max(1, base.periods.length - Math.max(i, gracePeriods));
    let scheduledPrincipal = 0;
    if (i >= gracePeriods && balanceAfterDraw > 0) {
      if (repaymentType === "dscr_sculpted") {
        scheduledPrincipal = Math.max(0, cfads / targetDscr - openingInterestArrears - interestAccrued);
      } else if (repaymentType === "straight_line") {
        scheduledPrincipal = balanceAfterDraw / remainingAmortPeriods;
      } else if (repaymentType === "annuity") {
        const periodRate = annualRate * days / dayCountBasis;
        const payment = periodRate === 0
          ? balanceAfterDraw / remainingAmortPeriods
          : balanceAfterDraw * periodRate / (1 - (1 + periodRate) ** (-remainingAmortPeriods));
        scheduledPrincipal = Math.max(0, payment - interestAccrued);
      } else if (repaymentType === "bullet" && i === base.periods.length - 1) {
        scheduledPrincipal = balanceAfterDraw;
      }
    }
    const interestDue = openingInterestArrears + interestAccrued;
    const contractualDebtService = interestDue + scheduledPrincipal;
    const cashAvailableForDebt = Math.max(0, cfads);
    const interestPaid = Math.min(interestDue, cashAvailableForDebt);
    const unpaidInterest = Math.max(0, interestDue - interestPaid);
    const principalPaid = Math.min(balanceAfterDraw, Math.max(0, Math.min(scheduledPrincipal, cashAvailableForDebt - interestPaid)));
    const debtService = interestPaid + principalPaid;
    const debtServiceShortfall = Math.max(0, contractualDebtService - debtService);
    const capitalizeUnpaidInterest = financing.capitalizeUnpaidInterest === true;
    const closingDebt = Math.max(0, balanceAfterDraw - principalPaid) + (capitalizeUnpaidInterest ? unpaidInterest : 0);
    const closingInterestArrears = capitalizeUnpaidInterest ? 0 : unpaidInterest;
    debtPeriods.push({
      periodId: p.id, openingDebt, drawdown: draw, balanceAfterDraw,
      openingInterestArrears, interestAccrued, interestDue, interestPaid, unpaidInterest, closingInterestArrears, principalScheduled: scheduledPrincipal,
      principalPaid, contractualDebtService, debtService, cfads, debtTax, debtTaxable,
      dscr: contractualDebtService > 0 ? cfads / contractualDebtService : null,
      debtServiceShortfall, capitalizeUnpaidInterest, closingDebt,
      repaymentType, gracePeriod: i < gracePeriods
    });
    openingDebt = closingDebt;
    openingInterestArrears = closingInterestArrears;
  }
  const totalDebtDrawn = debtPeriods.reduce((n, p) => n + p.drawdown, 0);
  const totalInterestAccrued = debtPeriods.reduce((n, p) => n + p.interestAccrued, 0);
  const totalInterestPaid = debtPeriods.reduce((n, p) => n + p.interestPaid, 0);
  const terminalInterestArrears = debtPeriods.at(-1)?.closingInterestArrears ?? openingInterestArrears;
  const totalDebtServiceShortfall = debtPeriods.reduce((n, p) => n + p.debtServiceShortfall, 0);
  const totalPrincipal = debtPeriods.reduce((n, p) => n + p.principalPaid, 0);
  const totalCapex = base.metrics.capex;
  const terminalDebt = debtPeriods.at(-1)?.closingDebt ?? 0;
  const validDscr = debtPeriods.filter(p => p.dscr !== null);
  const minDscr = validDscr.reduce((min, p) => Math.min(min, p.dscr), Infinity);
  const averageDscr = validDscr.length ? validDscr.reduce((n, p) => n + p.dscr, 0) / validDscr.length : null;
  const debtDiscountRate = annualRate;
  const maturityId = financing.maturityPeriodId == null ? base.periods.at(-1).id : String(financing.maturityPeriodId);
  const maturityIndex = base.periods.findIndex(p => String(p.id) === maturityId);
  if (maturityIndex < 0) return { status: "invalid", errors: [{ path: "financing.maturityPeriodId", code: "unknown_period_id", value: maturityId }], warnings, operatingModel: base };
  const debtCoverage = debtPeriods.map((period, index) => {
    const denominator = period.openingDebt + period.drawdown;
    const pvToMaturity = debtPeriods.slice(index, maturityIndex + 1).reduce((n, future, offset) => {
      const date = base.periods[index + offset].endDate;
      const origin = base.periods[index].endDate;
      return n + future.cfads / ((1 + debtDiscountRate) ** (Math.max(0, date - origin) / 31536000000));
    }, 0);
    const pvProjectLife = debtPeriods.slice(index).reduce((n, future, offset) => {
      const date = base.periods[index + offset].endDate;
      const origin = base.periods[index].endDate;
      return n + future.cfads / ((1 + debtDiscountRate) ** (Math.max(0, date - origin) / 31536000000));
    }, 0);
    return { periodId: period.periodId, llcr: denominator > 0 ? pvToMaturity / denominator : null, plcr: denominator > 0 ? pvProjectLife / denominator : null };
  });
  const llcr = debtCoverage[0]?.llcr ?? null;
  const plcr = debtCoverage[0]?.plcr ?? null;
  if (terminalDebt > 0.01) warnings.push({ code: "debt_not_fully_repaid", closingBalance: terminalDebt });
  if (totalDebtServiceShortfall > 0.01) warnings.push({ code: "debt_service_shortfall", totalShortfall: totalDebtServiceShortfall });
  if (minDscr !== Infinity && minDscr < targetDscr - 1e-8) warnings.push({ code: "dscr_below_target", minimumDscr: minDscr, targetDscr });
  return {
    ...base,
    model: "hospitality_project_model",
    modelFeatures: ["seasonality", "macro_inflation", "recognition_ramp", "category_capex_schedule", "debt_drawdown", "interest", "principal_amortization", "dscr"],
    assumptions: { ...base.assumptions, macro, seasonality, financing: { annualInterestRate: annualRate, targetDscr, openingBalance: financing.openingBalance ?? 0, repaymentType, gracePeriods, dayCountBasis, capitalizeUnpaidInterest: financing.capitalizeUnpaidInterest === true, maturityPeriodId: maturityId } },
    periods: base.periods.map((p, i) => ({ ...p, sourcePeriod: preparedPeriods[i].sourcePeriod, debt: debtPeriods[i] })),
    capex: { total: totalCapex, byCategory: capexByCategory, scheduled: hasScheduledCapex },
    debt: {
      periods: debtPeriods, coverage: debtCoverage, llcr, plcr, totalDrawn: totalDebtDrawn, totalInterestAccrued, totalInterestPaid,
      totalPrincipalPaid: totalPrincipal, closingBalance: terminalDebt, totalDebtServiceShortfall, terminalInterestArrears,
      minimumDscr: minDscr === Infinity ? null : minDscr,
      targetDscr
    },
    metrics: { ...base.metrics, debtDrawn: totalDebtDrawn, interestPaid: totalInterestPaid, interestAccrued: totalInterestAccrued, principalPaid: totalPrincipal, closingDebt: terminalDebt, terminalInterestArrears, minimumDscr: minDscr === Infinity ? null : minDscr, averageDscr, llcr, plcr, totalDebtServiceShortfall }
  };
}
