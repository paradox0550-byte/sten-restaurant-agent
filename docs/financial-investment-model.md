# Deterministic hospitality investment and debt model

The finance core uses one canonical calculation engine in `src/finance/investment-model.js`. `calculateHospitalityProjectModel` is an adapter over that engine, not a second valuation engine. It does not interpret arbitrary Excel formulas.

## Operating model and P&L

The model is designed for general restaurant / hospitality projects, not a single workbook template. It supports explicit revenue by channel or transaction drivers, monthly / quarterly periods, seasonal volume factors, ramp-up, revenue inflation and category-specific cost indices. Fixed costs can be modeled as a percentage and as an explicit absolute amount. Outputs include food cost, labor, prime cost, contribution margin, break-even revenue, GOI, GOP, EBITDA, EBIT and dated cash flows.

- Revenue drivers: bar / restaurant checks × average check and takeaway checks × average check, or explicit period revenue.
- Seasonal factors, recognition ramp and cumulative macro inflation indices.
- Explicit VAT inclusion and VAT rate.
- Food cost, payroll, undistributed costs, fixed costs, GOI, GOP, EBITDA, depreciation and EBIT.
- Project-level tax is calculated on EBIT before financing costs. Tax-loss carry-forward is applied only when `assumptions.taxLossCarryForward: true` is explicitly supplied; jurisdictional limits and expiry rules still require configuration.
- CAPEX, maintenance CAPEX, working-capital movement and FCFF.
- Scenario overrides and period validation.

The separate `calculateRestaurantPnl` contract requires a consistent scope, period, currency and tax basis, checks duplicate line IDs and preserves missing categories as unavailable. Expense inputs use the documented convention: revenue positive, expenses negative.

## Project valuation

- NPV discounts dated unlevered FCFF at the supplied project discount rate; cash flow dates default to period end and can be overridden explicitly.
- XIRR uses dated project cash flows and reports unavailable if a valid root cannot be bracketed.
- Cumulative cash flow, simple payback and discounted payback are returned. Potential multiple IRR roots are surfaced as a warning when cash-flow signs change more than once.
- Debt drawdowns and repayments are kept outside project FCFF. Loan proceeds and debt service must not be added to unlevered project cash flow.

## Debt schedule

The debt adapter supports explicit period drawdowns, annual interest rate, day-count basis (360 / 365 / 366), grace periods, target DSCR, an explicit maturity period and repayment profiles:
- `dscr_sculpted`
- `straight_line`
- `annuity`
- `bullet`

CFADS is calculated as EBITDA less cash tax, change in working capital and maintenance CAPEX. Interest deductibility is enabled only with `financing.interestTaxDeductible: true`; otherwise no interest tax shield is assumed. Tax-loss carry-forward follows the explicit `assumptions.taxLossCarryForward` flag. The schedule distinguishes interest accrued, interest due, interest paid, unpaid interest arrears, scheduled principal, principal paid, contractual debt service, actual debt service, closing debt and debt-service shortfall. Unpaid interest is carried as arrears unless the input explicitly enables capitalization. DSCR uses CFADS divided by contractual debt service, not merely amounts the borrower managed to pay. Minimum and average DSCR are reported. LLCR discounts CFADS through the debt maturity; PLCR discounts CFADS through the modeled project life, each relative to debt outstanding at the measurement date.

This is a deterministic schedule under supplied assumptions, not a substitute for a signed loan agreement. Fees, commitment charges, reserve accounts, covenant definitions, payment calendars, variable benchmark rates, rate floors/caps, prepayment penalties, tax restrictions and bespoke waterfall provisions must be explicitly supplied and implemented before claiming agreement-level conformity. Do not silently assume them.

## General model validation and source-workbook examples

This is a reusable restaurant / hospitality model, not an ApresSki-specific calculator. It must support:
- new restaurant feasibility studies and opening budgets;
- existing restaurant actual / plan / forecast analysis;
- single-unit and multi-unit / portfolio rollups;
- seasonality, ramp-up, menu and sales-channel mix;
- payroll plans, staffing productivity and prime cost;
- working capital, maintenance and growth CAPEX;
- owner equity, debt financing and refinancing scenarios;
- downside / base / upside and break-even / sensitivity cases.

Source workbooks (including ApresSki) are independent examples and regression fixtures only. They are mapped into canonical inputs; workbook-specific assumptions are never global defaults. A workbook with broken formulas cannot be used as a golden test oracle for those outputs. Reconcile each valid source independently and document unresolved formulas rather than inventing replacements.

## Acceptance requirements before production use



1. Map each source assumption to an explicit typed input with source sheet / cell / date / unit / tax basis.
2. Rebuild and reconcile operating revenue, cost lines, taxes, CAPEX, depreciation, FCFF and debt schedule period by period against a valid workbook or independent calculation.
3. Reconcile all annual totals and key outputs; explain every difference and unresolved formula.
4. Verify loan agreement mechanics, including timing and arrears treatment.
5. Run unit, integration, property-based and regression tests; require a successful repository CI run.
6. Keep missing source inputs and unsupported contractual mechanics visible as blockers, not zeroes.

Missing optional amounts and cost ratios that are temporarily defaulted to zero are listed in `completeness.defaultedInputs`, surfaced as `implicit_zero_assumptions_applied`, and change the status to `calculated_with_gaps`. A complete result requires explicit source values or explicit zeroes for all material assumptions. A model may return `calculated` only for the calculations it actually performs. That status does not mean that source assumptions are complete, workbook parity has been proven or a financing agreement has been fully represented.
