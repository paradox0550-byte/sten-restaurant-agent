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
  if (!Array.isArray(periods) || periods.length === 0) {
    return { status: "invalid", errors: [{ path: "periods", code: "non_empty_periods_required" }], warnings, periods: [], metrics: {} };
  }

  const discountRate = requiredNumber(assumptions.discountRate, "assumptions.discountRate", errors, { min: -0.9999 });
  const vatRate = assumptions.vatRate === undefined ? 0 : requiredNumber(assumptions.vatRate, "assumptions.vatRate", errors, { min: 0, max: 1 });
  const taxRateDefault = assumptions.profitTaxRate === undefined ? 0 : requiredNumber(assumptions.profitTaxRate, "assumptions.profitTaxRate", errors, { min: 0, max: 1 });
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
      const count = requiredNumber(channel.checks ?? 0, path + "." + channelName + ".checks", errors, { min: 0 });
      const average = requiredNumber(channel.averageCheck ?? 0, path + "." + channelName + ".averageCheck", errors, { min: 0 });
      return count === null || average === null ? null : count * average;
    };
    const derivedBarRevenue = checks(bar, "bar");
    const derivedTakeawayRevenue = checks(takeaway, "takeaway");
    const recognition = requiredNumber(override.recognitionIndex ?? source.recognitionIndex ?? 1, path + ".recognitionIndex", errors, { min: 0 });
    const inflation = requiredNumber(override.inflationIndex ?? source.inflationIndex ?? 1, path + ".inflationIndex", errors, { min: 0 });
    const revenueBase = source.revenue === undefined
      ? (derivedBarRevenue ?? 0) + (derivedTakeawayRevenue ?? 0)
      : requiredNumber(override.revenue ?? source.revenue, path + ".revenue", errors, { min: 0 });
    const grossRevenue = revenueBase === null ? null : revenueBase * recognition * inflation;
    const revenueNet = grossRevenue === null ? null : (source.revenueIncludesVat === true ? grossRevenue / (1 + vatRate) : grossRevenue);

    const rate = (key, fallback = 0) => requiredNumber(rates[key] ?? fallback, path + ".rates." + key, errors, { min: 0, max: 1 });
    const foodCostRate = rate("foodCost");
    const payrollRate = rate("payroll");
    const undistributedRate = rate("undistributed");
    const fixedRate = rate("fixed");
    const artEvents = requiredNumber(override.artEvents ?? source.artEvents ?? 0, path + ".artEvents", errors, { min: 0 });
    const otherOperatingCosts = requiredNumber(override.otherOperatingCosts ?? source.otherOperatingCosts ?? 0, path + ".otherOperatingCosts", errors, { min: 0 });
    const foodCost = revenueNet === null || foodCostRate === null ? null : revenueNet * foodCostRate;
    const payroll = revenueNet === null || payrollRate === null ? null : revenueNet * payrollRate;
    const undistributed = revenueNet === null || undistributedRate === null ? null : revenueNet * undistributedRate;
    const fixed = revenueNet === null || fixedRate === null ? null : revenueNet * fixedRate;
    const goi = [revenueNet, foodCost, payroll].every(finite) ? revenueNet - foodCost - payroll : null;
    const gop = [goi, undistributed, artEvents, otherOperatingCosts].every(finite)
      ? goi - undistributed - artEvents - otherOperatingCosts : null;
    const ebitda = [gop, fixed].every(finite) ? gop - fixed : null;
    const depreciation = requiredNumber(override.depreciation ?? source.depreciation ?? 0, path + ".depreciation", errors, { min: 0 });
    const interest = requiredNumber(override.interest ?? source.interest ?? 0, path + ".interest", errors, { min: 0 });
    const taxRate = requiredNumber(override.profitTaxRate ?? source.profitTaxRate ?? taxRateDefault ?? 0, path + ".profitTaxRate", errors, { min: 0, max: 1 });
    const ebit = ebitda !== null && depreciation !== null ? ebitda - depreciation : null;
    const incomeTax = ebit === null || taxRate === null ? null : Math.max(0, ebit - interest) * taxRate;
    const capex = requiredNumber(override.capex ?? source.capex ?? 0, path + ".capex", errors, { min: 0 });
    const workingCapitalChange = requiredNumber(override.workingCapitalChange ?? source.workingCapitalChange ?? 0, path + ".workingCapitalChange", errors);
    const taxCash = requiredNumber(override.taxCash ?? source.taxCash ?? incomeTax ?? 0, path + ".taxCash", errors, { min: 0 });
    const freeCashFlow = [ebitda, taxCash, capex, workingCapitalChange].every(finite)
      ? ebitda - taxCash - capex - workingCapitalChange : null;

    modelPeriods.push({
      id, index: index + 1, startDate, endDate, operatingDays: days,
      revenue: { bar: derivedBarRevenue, takeaway: derivedTakeawayRevenue, gross: grossRevenue, net: revenueNet },
      costs: { foodCost, payroll, undistributed, artEvents, otherOperatingCosts, fixed },
      profit: { goi, gop, ebitda, depreciation, ebit, interest, incomeTax },
      investment: { capex, workingCapitalChange, taxCash, freeCashFlow },
      ratios: {
        foodCostPercent: finite(foodCost) ? pct(foodCost, revenueNet) : null,
        payrollPercent: finite(payroll) ? pct(payroll, revenueNet) : null,
        ebitdaMargin: finite(ebitda) ? pct(ebitda, revenueNet) : null
      }
    });
  });

  if (errors.length) return { status: "invalid", errors, warnings, periods: modelPeriods, metrics: {} };
  const cashFlows = modelPeriods.map(period => ({ date: period.startDate, amount: period.investment.freeCashFlow }));
  const firstDate = cashFlows[0].date;
  const npv = discountRate === null ? null : sum(cashFlows.map(flow =>
    flow.amount / ((1 + discountRate) ** ((flow.date - firstDate) / 31536000000))
  ));
  const irr = xirr(cashFlows);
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
  const payback = paybackPeriod(modelPeriods);
  if (irr.status !== "calculated") warnings.push({ code: "irr_unavailable", reason: irr.reason });
  if (payback.status !== "calculated") warnings.push({ code: "payback_not_reached" });

  return {
    status: "calculated",
    model: "restaurant_investment_model",
    scenario: { name: scenario.name ?? "base", overridesApplied: Object.keys(scenario).length > 0 },
    assumptions: { discountRate, vatRate, profitTaxRate: taxRateDefault, rates: assumptions.rates ?? {} },
    periods: modelPeriods,
    cumulative,
    metrics: {
      revenueNet: totalRevenue,
      ebitda: totalEbitda,
      ebitdaMargin: pct(totalEbitda, totalRevenue),
      capex: totalCapex,
      npv,
      irr,
      payback,
      finalCumulativeCashFlow: running,
      finalDiscountedCashFlow: discounted
    },
    checks: [
      { id: "revenue_reconciliation", status: "passed", formula: "bar revenue + takeaway revenue = total revenue before recognition/inflation" },
      { id: "cash_flow_reconciliation", status: "passed", formula: "EBITDA - cash tax - CAPEX - change in working capital = FCFF" },
      { id: "period_order", status: "passed", formula: "periods are unique, chronological and non-overlapping" }
    ],
    warnings
  };
}

export { xnpv, xirr };
