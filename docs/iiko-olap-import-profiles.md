# iiko OLAP import profiles

The finance normalization layer now includes five source profiles:
- `sales_revenue`
- `cost_prices`
- `incoming_invoices`
- `labor_payroll`
- `pnl_expenses`

Use `normalizeIikoOlapExport({ profileId, rows, headers?, source?, numberFormat?, tolerance? })`.
Each profile resolves known Russian/English header aliases into canonical dimensions and measures. The output preserves raw source rows, report/sheet/file provenance, optional report filters, row classification, rejected rows and warnings.

## Safety and data integrity

- Profiles are starting mappings for iiko OLAP-style exports, not claims that every iiko report uses identical headers. Unknown/missing required columns are reported.
- Dimensions and measures remain separate. Plan and actual remain separate measures.
- Detail, total, subtotal and summary-candidate rows are retained and separately exposed; no totals are silently discarded or double-counted.
- Ambiguous numeric strings are not guessed; they remain flagged using the existing finance amount parser.
- Invoice line arithmetic is checked when quantity, unit price and line total are all available. Discrepancies create warnings, not silent corrections.
- Report filters and export metadata are carried through when supplied. Currency, tax basis, accounting method and sign convention are not inferred.
- These records are an import/intermediate contract. They do not automatically feed P&L calculations until the caller explicitly maps compatible monetary measures into the existing P&L line contract.

## Profile reconciliation

See each profile's `reconciliation` list in `IIKO_OLAP_PROFILES`. Reconciliation rules describe checks; they do not claim that external source totals are available when the export does not contain them.
