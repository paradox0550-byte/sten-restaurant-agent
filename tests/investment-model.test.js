import test from "node:test";
import assert from "node:assert/strict";
import { calculateInvestmentModel, xirr } from "../src/finance/investment-model.js";

const periods = [
  { id: "2026-Q1", startDate: "2026-01-01", endDate: "2026-03-31", bar: { checks: 1000, averageCheck: 1200 }, takeaway: { checks: 500, averageCheck: 400 }, rates: { foodCost: 0.25, payroll: 0.30, undistributed: 0.08, fixed: 0.02 }, capex: 100000 },
  { id: "2026-Q2", startDate: "2026-04-01", endDate: "2026-06-30", bar: { checks: 1200, averageCheck: 1250 }, takeaway: { checks: 550, averageCheck: 420 }, rates: { foodCost: 0.25, payroll: 0.30, undistributed: 0.08, fixed: 0.02 }, capex: 0 }
];

test("calculates restaurant revenue drivers, operating profit and investment cash flow", () => {
  const result = calculateInvestmentModel({ periods, assumptions: { discountRate: 0.12, vatRate: 0.2, profitTaxRate: 0.2 } });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.equal(result.periods[0].revenue.net, 1400000);
  assert.equal(result.periods[0].costs.foodCost, 350000);
  assert.equal(result.periods[0].costs.payroll, 420000);
  assert.equal(result.periods[0].profit.goi, 630000);
  assert.equal(result.periods[0].investment.freeCashFlow, result.periods[0].profit.ebitda - result.periods[0].investment.taxCash - 100000);
  assert.equal(result.metrics.capex, 100000);
});

test("supports scenario overrides without mutating base inputs", () => {
  const result = calculateInvestmentModel({
    periods, assumptions: { discountRate: 0.1 },
    scenario: { name: "downside", rates: { foodCost: 0.3 }, periods: { "2026-Q1": { bar: { checks: 800 } } } }
  });
  assert.equal(result.scenario.name, "downside");
  assert.equal(result.periods[0].revenue.bar, 960000);
  assert.equal(result.periods[0].costs.foodCost, result.periods[0].revenue.net * 0.3);
  assert.equal(periods[0].bar.checks, 1000);
});

test("calculates NPV, XIRR and interpolated payback", () => {
  const result = calculateInvestmentModel({
    assumptions: { discountRate: 0.1 },
    periods: [
      { id: "investment", startDate: "2026-01-01", endDate: "2026-01-01", revenue: 0, capex: 1000 },
      { id: "return-1", startDate: "2027-01-01", endDate: "2027-01-01", revenue: 700 },
      { id: "return-2", startDate: "2028-01-01", endDate: "2028-01-01", revenue: 700 }
    ]
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.ok(result.metrics.npv > 0);
  assert.equal(result.metrics.irr.status, "calculated");
  assert.ok(result.metrics.payback.periods > 2 && result.metrics.payback.periods < 3);
});

test("xirr returns unavailable when cash flows do not change sign", () => {
  assert.equal(xirr([{ date: new Date("2026-01-01"), amount: 100 }, { date: new Date("2027-01-01"), amount: 200 }]).status, "unavailable");
});

test("rejects missing discount rate and invalid cost ratios", () => {
  const periodsWithoutOverrides = periods.map(({ rates, ...period }) => period);
  const result = calculateInvestmentModel({ periods: periodsWithoutOverrides, assumptions: { rates: { foodCost: 12.0 } } });
  assert.equal(result.status, "invalid");
  assert.ok(result.errors.some(error => error.path === "assumptions.discountRate"));
  assert.ok(result.errors.some(error => error.code === "above_maximum"));
});

test("rejects overlapping or unordered periods", () => {
  const result = calculateInvestmentModel({
    assumptions: { discountRate: 0.1 },
    periods: [
      { id: "a", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 100 },
      { id: "b", startDate: "2026-03-01", endDate: "2026-04-30", revenue: 100 }
    ]
  });
  assert.equal(result.status, "invalid");
  assert.ok(result.errors.some(error => error.code === "periods_overlap_or_are_not_ordered"));
});

test("keeps unavailable metrics explicit when investment has no positive returns", () => {
  const result = calculateInvestmentModel({
    assumptions: { discountRate: 0.1 },
    periods: [{ id: "p1", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 0, capex: 500 }]
  });
  assert.equal(result.metrics.irr.status, "unavailable");
  assert.equal(result.metrics.payback.status, "not_reached");
});


test("ApresSki-style model applies quarterly seasonality, cumulative macro inflation and recognition ramp", async () => {
  const { calculateHospitalityProjectModel } = await import("../src/finance/investment-model.js");
  const result = calculateHospitalityProjectModel({
    assumptions: { discountRate: 0.12, vatRate: 0.2, profitTaxRate: 0.2, rates: { foodCost: 0.25, payroll: 0.32, undistributed: 0.073, fixed: 0 } },
    seasonality: { "1": 0.5, "2": 1.2 },
    macro: { baseYear: 2026, inflationByYear: { "2027": 0.1 }, recognitionByYear: { "2026": 1, "2027": 1.1 } },
    periods: [
      { id: "q1", startDate: "2026-01-01", endDate: "2026-03-31", bar: { checks: 100, averageCheck: 1000 }, takeaway: { checks: 0, averageCheck: 0 }, rates: { foodCost: 0.25, payroll: 0.32, undistributed: 0.073, fixed: 0 } },
      { id: "q2", startDate: "2027-04-01", endDate: "2027-06-30", bar: { checks: 100, averageCheck: 1000 }, takeaway: { checks: 0, averageCheck: 0 }, rates: { foodCost: 0.25, payroll: 0.32, undistributed: 0.073, fixed: 0 } }
    ],
    capexItems: [{ periodId: "q1", category: "construction", amount: 500000 }, { periodId: "q2", category: "equipment", amount: 250000 }],
    financing: { annualInterestRate: 0.11, targetDscr: 1.2, drawdowns: [{ periodId: "q1", amount: 300000 }] }
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.equal(result.model, "hospitality_project_model");
  assert.equal(result.periods[0].revenue.bar, 50000);
  assert.equal(result.periods[1].revenue.bar, 120000);
  assert.equal(result.periods[1].revenue.gross, 145200);
  assert.equal(result.capex.total, 750000);
  assert.equal(result.capex.byCategory.construction, 500000);
  assert.equal(result.debt.totalDrawn, 300000);
  assert.ok(result.debt.periods[0].interestAccrued > 0);
  assert.ok(result.debt.periods[0].closingDebt >= 0);
  assert.ok(result.periods[0].debt.dscr === null || result.periods[0].debt.dscr >= 0);
});

test("rejects CAPEX scheduled to an unknown period and invalid debt assumptions", async () => {
  const { calculateHospitalityProjectModel } = await import("../src/finance/investment-model.js");
  const result = calculateHospitalityProjectModel({
    periods: [{ id: "p1", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 100 }],
    assumptions: { discountRate: 0.1 },
    capexItems: [{ periodId: "missing", category: "build", amount: 100 }],
    financing: { annualInterestRate: -0.1, targetDscr: 0 }
  });
  assert.equal(result.status, "invalid");
  assert.ok(result.errors.some(x => x.code === "unknown_period_id"));
  assert.ok(result.errors.some(x => x.path === "financing.annualInterestRate"));
});


test("calculates unlevered project tax without deducting financing interest and carries tax losses", () => {
  const result = calculateInvestmentModel({
    assumptions: { discountRate: 0.1, profitTaxRate: 0.2, taxLossCarryForward: true },
    periods: [
      { id: "loss", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 100, rates: { foodCost: 0, payroll: 0, undistributed: 0, fixed: 0 }, depreciation: 200, interest: 90 },
      { id: "profit", startDate: "2026-04-01", endDate: "2026-06-30", revenue: 300, rates: { foodCost: 0, payroll: 0, undistributed: 0, fixed: 0 }, depreciation: 0, interest: 90 }
    ]
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.equal(result.periods[0].profit.incomeTax, 0);
  assert.equal(result.periods[0].profit.taxLossCarryForward, 100);
  assert.equal(result.periods[1].profit.taxableProfit, 200);
  assert.equal(result.periods[1].profit.incomeTax, 40);
});

test("debt schedule calculates CFADS after working capital and maintenance CAPEX and exposes service shortfall", async () => {
  const { calculateHospitalityProjectModel } = await import("../src/finance/investment-model.js");
  const result = calculateHospitalityProjectModel({
    assumptions: { discountRate: 0.1, profitTaxRate: 0.2, taxLossCarryForward: true, rates: { foodCost: 0, payroll: 0, undistributed: 0, fixed: 0 } },
    periods: [
      { id: "p1", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 1000, depreciation: 0, maintenanceCapex: 100, workingCapitalChange: 100 },
      { id: "p2", startDate: "2026-04-01", endDate: "2026-06-30", revenue: 1000, depreciation: 0, maintenanceCapex: 100, workingCapitalChange: 100 }
    ],
    financing: {
      annualInterestRate: 0.5, targetDscr: 1.2,
      repaymentType: "bullet",
      drawdowns: [{ periodId: "p1", amount: 100000 }]
    }
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.ok(result.debt.periods[0].cfads < result.periods[0].profit.ebitda);
  assert.ok(result.debt.periods[0].unpaidInterest > 0);
  assert.ok(result.debt.periods[0].debtServiceShortfall > 0);
  assert.equal(result.debt.periods[1].repaymentType, "bullet");
  assert.ok(result.debt.totalDebtServiceShortfall > 0);
});


test("maintenance CAPEX is deducted from project FCFF", () => {
  const result = calculateInvestmentModel({
    assumptions: { discountRate: 0.1, profitTaxRate: 0 },
    periods: [{ id: "p", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 1000, maintenanceCapex: 125 }]
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.equal(result.periods[0].investment.freeCashFlow, result.periods[0].profit.ebitda - 125);
});


test("calculates prime cost, contribution margin and sales break-even from restaurant drivers", () => {
  const result = calculateInvestmentModel({
    assumptions: { discountRate: 0.1, profitTaxRate: 0.2, rates: { foodCost: 0.3, payroll: 0.25, undistributed: 0.1, otherVariableCosts: 0.05, fixed: 0 } },
    periods: [{ id: "p1", startDate: "2026-01-01", endDate: "2026-01-31", revenue: 100000, fixedCostsAmount: 20000 }]
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.ok(Math.abs(result.periods[0].ratios.primeCostPercent - 55) < 1e-9);
  assert.equal(result.periods[0].ratios.contributionMargin, 30000);
  assert.equal(result.periods[0].ratios.breakEvenRevenue, 66666.66666666666);
});

test("straight-line debt amortizes the actual outstanding balance and reports LLCR / PLCR", async () => {
  const { calculateHospitalityProjectModel } = await import("../src/finance/investment-model.js");
  const result = calculateHospitalityProjectModel({
    assumptions: { discountRate: 0.1, profitTaxRate: 0, rates: { foodCost: 0, payroll: 0, undistributed: 0, fixed: 0 } },
    periods: [
      { id: "p1", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 100000 },
      { id: "p2", startDate: "2026-04-01", endDate: "2026-06-30", revenue: 100000 },
      { id: "p3", startDate: "2026-07-01", endDate: "2026-09-30", revenue: 100000 }
    ],
    financing: {
      annualInterestRate: 0.1, targetDscr: 1.2, repaymentType: "straight_line",
      drawdowns: [{ periodId: "p1", amount: 30000 }],
      maturityPeriodId: "p3"
    }
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.equal(result.debt.periods[0].principalScheduled, 10000);
  assert.equal(result.debt.periods[1].principalScheduled, 10000);
  assert.equal(result.debt.periods[2].principalScheduled, 10000);
  assert.ok(result.debt.coverage[0].llcr > 0);
  assert.ok(result.debt.coverage[0].plcr > 0);
  assert.equal(result.debt.llcr, result.debt.coverage[0].llcr);
});

test("rejects debt maturity period outside the model", async () => {
  const { calculateHospitalityProjectModel } = await import("../src/finance/investment-model.js");
  const result = calculateHospitalityProjectModel({
    assumptions: { discountRate: 0.1 },
    periods: [{ id: "p1", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 100 }],
    financing: { maturityPeriodId: "missing" }
  });
  assert.equal(result.status, "invalid");
  assert.ok(result.errors.some(x => x.code === "unknown_period_id"));
});


test("applies seasonality to explicit revenue and macro indices to category cost rates", async () => {
  const { calculateHospitalityProjectModel } = await import("../src/finance/investment-model.js");
  const result = calculateHospitalityProjectModel({
    assumptions: { discountRate: 0.1, profitTaxRate: 0.2, rates: { foodCost: 0.3, payroll: 0.2, undistributed: 0.1, fixed: 0 } },
    seasonality: { "1": 0.5 },
    macro: { baseYear: 2026, inflationByYear: { "2027": 0.1 }, costIndexByCategoryByYear: { "2027": { foodCost: 1.2, payroll: 1.1 } } },
    periods: [
      { id: "p1", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 100000 },
      { id: "p2", startDate: "2027-01-01", endDate: "2027-03-31", revenue: 100000 }
    ]
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.equal(result.periods[0].revenue.gross, 50000);
  assert.ok(Math.abs(result.periods[1].revenue.gross - 55000) < 1e-8);
  assert.ok(Math.abs(result.periods[1].costs.foodCost - 19800) < 1e-8);
  assert.ok(Math.abs(result.periods[1].costs.payroll - 12100) < 1e-8);
});

test("rejects incomplete annual inflation curve instead of silently assuming zero inflation", async () => {
  const { calculateHospitalityProjectModel } = await import("../src/finance/investment-model.js");
  const result = calculateHospitalityProjectModel({
    assumptions: { discountRate: 0.1 },
    macro: { baseYear: 2026, inflationByYear: { "2028": 0.05 } },
    periods: [{ id: "p", startDate: "2027-01-01", endDate: "2027-03-31", revenue: 100 }]
  });
  assert.equal(result.status, "invalid");
  assert.ok(result.errors.some(x => x.path === "macro.inflationByYear.2027"));
});


test("calculates discounted payback and flags possible multiple IRR roots", () => {
  const result = calculateInvestmentModel({
    assumptions: { discountRate: 0.2, profitTaxRate: 0 },
    periods: [
      { id: "invest", startDate: "2026-01-01", endDate: "2026-01-01", revenue: 0, capex: 100 },
      { id: "return", startDate: "2027-01-01", endDate: "2027-01-01", revenue: 110 },
      { id: "reinvest", startDate: "2028-01-01", endDate: "2028-01-01", revenue: 0, capex: 80 },
      { id: "last", startDate: "2029-01-01", endDate: "2029-01-01", revenue: 50 }
    ]
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.equal(result.metrics.discountedPayback.status, "not_reached");
  assert.ok(result.warnings.some(x => x.code === "multiple_irr_roots_possible"));
});

test("annuity debt service recalculates against outstanding principal and pays down the loan", async () => {
  const { calculateHospitalityProjectModel } = await import("../src/finance/investment-model.js");
  const result = calculateHospitalityProjectModel({
    assumptions: { discountRate: 0.1, profitTaxRate: 0, rates: { foodCost: 0, payroll: 0, undistributed: 0, fixed: 0 } },
    periods: [
      { id: "p1", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 100000 },
      { id: "p2", startDate: "2026-04-01", endDate: "2026-06-30", revenue: 100000 },
      { id: "p3", startDate: "2026-07-01", endDate: "2026-09-30", revenue: 100000 }
    ],
    financing: {
      annualInterestRate: 0.08, targetDscr: 1.2, repaymentType: "annuity",
      drawdowns: [{ periodId: "p1", amount: 30000 }]
    }
  });
  assert.ok(["calculated", "calculated_with_gaps"].includes(result.status));
  assert.ok(result.debt.periods.every(p => p.principalPaid >= 0));
  assert.ok(result.debt.periods[0].closingDebt < 30000);
  assert.ok(result.debt.periods[2].closingDebt < result.debt.periods[0].closingDebt);
});


test("marks implicit zero assumptions as model gaps instead of presenting a complete forecast", () => {
  const result = calculateInvestmentModel({
    assumptions: { discountRate: 0.1 },
    periods: [{ id: "p1", startDate: "2026-01-01", endDate: "2026-03-31", revenue: 100000 }]
  });
  assert.equal(result.status, "calculated_with_gaps");
  assert.equal(result.completeness.status, "incomplete");
  assert.ok(result.completeness.defaultedInputs.some(x => x.endsWith(".rates.foodCost")));
  assert.ok(result.warnings.some(x => x.code === "implicit_zero_assumptions_applied"));
});
