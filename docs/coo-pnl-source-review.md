# Financial workspace — source review (phase 2, not activated)

The provided 2026 P&L workbook is a reference for the Krasnaya Polyana accounting classification. Do not commit the original workbook, formulas with actual amounts, or business records to this public repository. No records were imported.

## Source structure

Eight sheets: dashboard, data entry, annual P&L, normalized export, article dictionary, methodology, data quality, integration passport. The dictionary has 123 articles (7 income, 116 expenses):
- Revenue: 7
- Cost of sales: 25 (kitchen / Asia)
- Personnel: 24
- Controllable operating expenses: 35
- Conditionally controllable expenses: 22
- Non-controllable expenses: 10

The export has 1,548 records (129 per month, January–December 2026): 1,476 detail rows and 72 derived KPI totals. 1,452 detail rows have no article code. Cached numeric values are not present for most cells; absent data must not be converted into zero, including formula cells without a result. The group-level scope code must be verified against the current organization/object registry. The passport references a different STEN repository; its API/schema claims must not be assumed to apply to Dumich COO.

## Requirements for later implementation
- Maintain a stable, versioned article dictionary and explicit source-to-article mapping, including object allocation. Retain the original labels and source lineage. Do not count totals as transactions; derive totals from detail.
- Validate VAT basis, accounting basis, currency, scope, completeness and version before compare or approval.
- Separate plan, preliminary operational actual, accounting actual and approved monthly P&L. Operational journal is historical and must not be overwritten.
- Follow workbook sign conventions through an explicit normalized mapping: expense plan minus fact, income/profit fact minus plan; shortage increases cost, surplus reduces it. Do not duplicate income tax withheld from gross salary, employer social contributions, or aggregate utility lines with detail; do not treat gift certificate sale value as expense; classify capex separately.
- 15th of following month is an expected date, not automatic approval. Month closes after review and authorized confirmation. Keep correction versions and reconcile comparable scope/date/basis only.
- Before enabling monthly close, review the current phase-2 migration and compatibility contract against this richer article hierarchy; use only synthetic test cases in the public repository. Mapping, real source import and Production activation require a separate rollout.

