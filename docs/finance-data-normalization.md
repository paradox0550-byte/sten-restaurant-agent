# Finance data normalization contract

This module extends the existing deterministic finance core. It does not create a second P&L engine and does not connect to a provider by itself.

## Entry point

Import `normalizeFinanceDataset` from `src/finance/normalize.js`. It accepts source rows, explicit field mappings, explicit context defaults, provenance metadata, category aliases, numeric locale settings, and a sign convention.

## Required context

Every accepted row must have:
- canonical finance category (or a recognized alias);
- finite amount;
- ISO 4217 currency code;
- scope (restaurant, business unit, or consolidation scope);
- period in `YYYY`, `YYYY-MM`, or `YYYY-Qn` form;
- explicit tax basis.

No currency, scope, period, or tax basis is inferred. Missing/invalid values reject the row and remain visible in `rejected`.

## Numeric parsing

Numeric strings are parsed conservatively. Ambiguous values such as `1,234` are rejected as ambiguous unless `numberFormat.decimalSeparator` and `numberFormat.groupSeparator` are supplied. For example, Russian-style values can use `{ decimalSeparator: ",", groupSeparator: "." }`.

## Sign convention

Default is `preserve`: source signs are not altered. Set `signConvention: "revenue_positive_expenses_negative"` only after confirming the source export's semantics. The normalized line retains `rawAmount` and the selected convention.

## Provenance and duplicates

Every accepted line includes source ID, provider/file/sheet, source row number, and source row ID. A duplicate source row ID within one source is rejected. Preserve the returned `sourceRef` and `id` through downstream calculations.

## Output

- `lines`: normalized lines compatible with the existing P&L line contract, with additional provenance fields.
- `rejected`: row-level validation errors; never silently drop bad rows.
- `warnings`: provenance warnings.
- `summary`: counts and dimensions represented by accepted rows.

This is a normalization layer, not a financial approval. Real iiko/OLAP exports must be mapped and validated before the adapter is accepted for production.
