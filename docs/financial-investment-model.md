# Deterministic investment model

The finance core now includes a code-based, scenario-capable investment model. It is not an Excel formula interpreter and does not execute workbook formulas. Instead, it accepts explicit, typed model periods and assumptions and calculates the same classes of outputs used by a full hospitality feasibility model.

## Supported calculations

- Revenue from bar / restaurant checks and takeaway checks multiplied by average check.
- Optional recognition and inflation indices, with explicit VAT treatment.
- Food cost, payroll, undistributed expenses, fixed costs, GOI, GOP, EBITDA, depreciation, EBIT and income tax.
- CAPEX, working-capital movement and free cash flow.
- DCF / NPV using actual period dates, XIRR using dated cash flows, cumulative cash flow and interpolated payback.
- Scenario overrides at global rate, period and channel level.
- Input validation for missing assumptions, invalid ratios, duplicate periods and overlapping dates.

## Contract

Import `calculateInvestmentModel` from `src/finance/investment-model.js`. Pass chronological periods with ISO dates. Each period may provide explicit `revenue`, or driver objects `bar` and `takeaway` containing `checks` and `averageCheck`. If revenue includes VAT, set `revenueIncludesVat: true` and provide `assumptions.vatRate`. Ratios are decimal fractions (0.25 = 25%). Expenses and CAPEX are entered as positive costs and deducted by the engine.

Missing or invalid inputs are not silently converted to zero where they are required. Optional expense and cash-flow inputs default to zero by documented contract. Scenario overrides never mutate the base model inputs.

## Workbook grounding and limits

The ApresSki workbook supplied for this work contains separate assumptions, base operating drivers, CAPEX, discount-rate, macroeconomic and quarterly cash-flow sheets. Its model uses seats / turnover / operating days / average check, seasonal quarterly patterns, food-cost and payroll ratios, overhead ratios, capital expenditure, depreciation, FCFF, WACC, NPV, XIRR and payback. The uploaded workbook also contains broken `#REF!` formulas in parts of the annual / brewery forecast; these are not treated as valid source calculations and are not copied as authoritative outputs.

The engine implements these calculation families as explicit code contracts. It does not claim a one-click importer for arbitrary Excel models, a full debt amortization schedule, or automatic reconstruction of formulas from any workbook. Those require a separately validated workbook adapter and explicit mapping of each model's inputs.
