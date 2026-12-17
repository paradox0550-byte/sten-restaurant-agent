# Dumich COO — Financial closing and retention (Dev)
 
## Separate facts and periods
- Daily operational journal: `dumich_business.records` (module `finance`), one non-archived day per tenant/object. Migration 061 retains future journal versions (and the last pre-migration version when first corrected). The accounting importer never writes or replaces journal rows. Earlier overwritten versions cannot be reconstructed by this migration.
- Monthly accounting register: `dumich_business.finance_period_events`, independent append-only events: import, reconcile, approve. Each records actor, timestamp, revision, reason, detailed accounting articles and reference to the original report. A correction to an approved month is a new import; until re-approved, the dashboard/archive retain the last approved version with a pending-correction indicator.
- Current month = Moscow calendar month; after month's end, no report = waiting. The 15th is an operational target, never a scheduled approval or automatic closure.
- Owner/admin import and reconcile; **owner** approves. Reconciliation saves the operational monthly snapshot including coverage, basis, totals and fingerprint. Any intervening daily edit invalidates approval until reconciliation is repeated. Incomplete coverage needs explicit accepted/explained discrepancies; no numeric delta is computed for partial periods or missing metrics. An incompatible basis with existing rows blocks reconciliation. No operational records is explicitly shown as no coverage and can be documented by the responsible manager.
- One tenant/object/currency/VAT basis. Dashboard accounting mode uses only complete months with approved versions. Months without an approval cannot silently fall back to a daily estimate.

## Import contract
CSV of mapped lines: `group;article;amount` (optional exact header). Source and document reference are mandatory. All eight groups must be explicitly present (zero for genuinely absent groups). Amounts in selected currency, expenses entered as positive values, negative reversals allowed; no subtotal lines or duplicate article names within one group. Groups:
`revenue, cost, labor, rent, other, nonOperatingIncome, nonOperatingExpense, incomeTax`.
`other` is all other operating expenses, including depreciation; preserve the accounting article label. Operating profit = revenue − cost − labor − rent − other. Net profit adds non-operating income, subtracts non-operating expenses and income tax. Do not double-count totals or tax. Actual accountant XLSX layout, fixed mapping, original file attachment and document-storage lifecycle require a real template; the present import stores normalized lines and a reference, not the original binary workbook. Do not send credentials or personal data.
 
## Internal retention standard
| Data | Policy |
| --- | --- |
| Daily operational finance | 5 years |
| Monthly approved P&L | Indefinite |
| Annual results (derived from approved monthly data) | Indefinite |
| Accounting report data and original source reports | At least 5 years |
| Correction history | 5 years |
| Plan/fact comparison | Indefinite |
 
Migration deliberately has no destructive retention job or TTL. It preserves records indefinitely until a separate, reviewed retention/archive design is accepted; this exceeds the minimum retention. Original accounting files need existing approved document storage and verified backups. The existing plan/fact input workflow is not extended to persistent plans by this change; the standard applies when those datasets are stored. Annual and quarterly results are computed from complete approved months, not stored as independent duplicate facts. 
ALEX receives a user-confirmed, scoped draft with calculated complete quarter/year totals and monthly deviations. No automatic sending, autonomous posting, or new MCP permissions.

## Release
The UI is intentionally staged behind `DUMICH_CONFIG.financePeriodsEnabled` (default false) during the phase-one workspace redesign. Enable it only after the migration and authorized live acceptance. Until then no closing UI or accounting endpoint requests are made by the dashboard.
Apply 061 only after the disposable PostgreSQL ACL/flow fixture and existing CI pass, after confirming the existing Dev schema and backup/recovery readiness. Do not change Production. Existing controlled workflow `publish-graphite-dev-site.yml` must be run with reviewed exact SHA and explicit publication acceptance. No additional branches required. Verify with an authorized owner account on a test object: import, reconcile, change daily data, verify approval conflict, reconcile, approve, load dashboard accounting mode, reopen via new correction without overwriting approved history. Verify original accounting template and source mapping before using actual financial data.

## Phase 2 article dictionary and stored plan/fact

Migration 062 extends the existing report validator and totals (no replacement of journal records). Each report line may include a stable article code, section, plan amount (null means no plan), and an exclusion reason for informational lines. The report still has eight accounting groups, with an explicit zero only if confirmed; informational lines are retained but never enter profit. Source labels and document reference are preserved. Plans are kept with each immutable report version, not overwritten by subsequent correction imports. Group/quarter/year plan totals are unknown if any required underlying plan is unknown. A separate forward-looking budget workflow and vault for original binary reports are not part of this migration; retain the originals at the referenced location.

The generic 123-article reference is derived from the supplied dictionary (names only; no source amounts, identities or exports committed). Excel files with normalized STEN_Export sheet are read locally; one source scope and one selected month/currency, detail only. No formulas are evaluated in the browser; numeric cached results are usable, formula-derived zeros require manual confirmation, missing values remain blank. Amounts are rounded to minor units at draft stage; confirm the scope, methodology and amounts before commit. Unknown or ambiguous category assignments remain blank and must be mapped. In particular CAPEX/tax classification needs policy confirmation; withheld personal income tax is informational, negative inventory surplus is not flipped again, duplicate utility aggregate/detail is rejected for coded lines. Users may enter custom labels and stable codes for additional articles. The CSV draft must be reviewed and completed before it can create a new monthly version.

The feature remains gated until migration 061 and 062 are applied and the Dev runtime handles the endpoint. No actual source workbook or financial amounts are uploaded by development/test automation. Retention is non-destructive (no automatic deletion); normalized monthly reports and their plan/actual values, corrections and source references remain in the register.
