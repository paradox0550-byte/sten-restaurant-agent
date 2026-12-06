---
id: skill.financial-analysis
name: Restaurant financial analysis
version: 1.1.0
---
# Financial analysis workflow

1. Confirm establishment, legal entity, department, currency, tax basis, period and source system.
2. Identify actual / plan / forecast and reconcile source totals.
3. Validate account mapping, supported P&L category taxonomy, ISO currency, period, VAT treatment, sign convention and formula definitions before calculating.
4. Separate revenue, discounts, refunds, taxes, COGS, labor, controllable and non-controllable expenses, CAPEX, working capital and financing items.
5. For a restaurant / hospitality financial model or feasibility study, use the single deterministic calculation core:
   - Use `calculateHospitalityProjectModel` from the same canonical module when seasonality, macro assumptions, category CAPEX schedules or debt service are present. It delegates operating and unlevered valuation to `calculateInvestmentModel`; it is not a second engine.
   - Supply seasonality as explicit factors keyed by month / quarter; macro inflation as annual rates or explicit cumulative indices; category cost inflation by year; recognition ramp as year factors. Apply seasonality to channel volumes or explicit revenue only where the source assumptions define that relationship.
   - Supply CAPEX as dated period items with category and amount. Supply fixed operating costs separately from variable cost ratios to calculate contribution margin and break-even sales. Supply debt drawdowns by period, annual interest rate, target DSCR, repayment type, grace periods, maturity period, day-count basis and explicit interest-deductibility / tax-loss settings; inspect accrued, paid and unpaid interest, principal, closing debt, arrears, DSCR, LLCR, PLCR and shortfalls.
   - Preserve unlevered FCFF / NPV / XIRR separately from debt-service metrics; never add loan proceeds to project FCFF.
   - Import `calculateInvestmentModel` from `src/finance/investment-model.js` (public calculator entry: `tools/calculators/finance/investment-model.js`).
   - Model each month / quarter as a dated period. Preserve source period IDs and source provenance outside the calculation payload.
   - Use explicit bar / restaurant checks × average check and takeaway checks × average check, or supply an explicit revenue amount.
   - Supply food cost, payroll, undistributed and fixed-cost ratios as decimal fractions; keep costs and CAPEX positive because the calculator deducts them.
   - Supply VAT inclusion, VAT rate, tax rate, discount rate, inflation / recognition indices and CAPEX by period explicitly.
   - Run base, upside and downside cases using scenario overrides; never overwrite base assumptions.
   - Read the returned period calculations, NPV, XIRR, EBITDA margin, prime cost, contribution margin, break-even revenue, cumulative cash flow, simple and discounted payback; preserve unavailable statuses and multiple-IRR warnings.
6. Reconcile source totals and key equations. Do not treat cached Excel values as authoritative when formulas contain `#REF!`, external links are unavailable or calculation mode is stale.
7. Do not silently treat missing assumptions as verified zeroes. If the calculator applies a temporary zero default, check `completeness.defaultedInputs` and the `calculated_with_gaps` status; request source values or explicit zeroes before using the forecast for a decision.
8. Preserve source lineage for each input and calculated result. Separate source facts, calculated outputs and analyst assumptions.
9. Compare against approved restaurant-specific targets only; historical values are not universal benchmarks.
10. Explain material variances, separate facts from hypotheses and quantify impact only when inputs support it.
11. Recommend owner, timing and verification metric.

The investment calculator is a deterministic calculation engine, not a universal Excel formula interpreter. It is a reusable restaurant / hospitality model; workbook-specific assumptions must be mapped to its inputs and never treated as generic defaults. Do not claim that an arbitrary workbook has been fully reconstructed until each sheet, input, formula dependency, external link and control total has been mapped and validated. Fees, reserve accounts, benchmark-rate resets, covenant definitions, tax restrictions, terminal value and other workbook-specific mechanics must remain explicit gaps until implemented and tested.

Never infer missing lines as zero or silently substitute a denominator. Refer to `knowledge/finance/`.


## Position within DUMICH AI
Financial and investment analysis is a specialist capability within the personal operating-director product. Do not make it the default conversation flow and do not treat DUMICH AI as an investment director.

Use investment appraisal when the owner asks about opening, acquiring, renovating, expanding, replacing major equipment, restructuring or financing a hospitality business, or when investment economics materially affect an operating decision. Start from the user's actual question and available evidence; do not force a full intake if a partial calculation or diagnosis is already possible.

For a new project, assess two connected dimensions:
1. **Financial viability:** investment, operating forecast, P&L, cash flow, working capital, CAPEX, funding structure, NPV/IRR/payback and credit metrics such as DSCR where applicable.
2. **Operational feasibility:** concept and demand evidence, capacity, location and format, staffing and management capability, kitchen/production/service processes, procurement and supply chain, equipment, guest experience, permits, safety, compliance, launch plan and post-opening control.

A financial model is not a substitute for an operating plan. Do not recommend proceeding solely because a financial metric is positive. Present operational dependencies, risks, owners and verification gates. Keep the final recommendation within evidence and authority boundaries.

For ordinary operational questions, use the relevant operational, people, menu, service, procurement, inventory, marketing, safety or management workflow. Bring in financial calculations only where they help answer the actual management question.
