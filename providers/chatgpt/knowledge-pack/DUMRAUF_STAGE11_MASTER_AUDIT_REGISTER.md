# DUMRAUF — Stage 11 Master Audit Register (Corrective Edition 0.5.2)

**Purpose:** executable correction register for AUD-01–AUD-10. This register records document-level corrections and remaining verification gates. It does not declare findings verified closed.

| Finding ID | Source | Finding / corrective action | Owner role | Verification evidence required | Status |
|---|---|---|---|---|---|
| AUD-01 | Package governance | Canonical package version 0.5.2; manifest lists distributed files and SHA-256. | Product/release owner | Recompute hashes after any change; compare manifest to archive contents. | DOCUMENT_FIX_APPLIED / REVERIFY_ON_BUILD |
| AUD-02 | Blocks 01, 09 | Provenance, maturity, execution and approval scope are separate axes with controlled vocabularies. | Methodology owner | Every method has valid provenance, maturity, scope, owner and evidence. | FRAMEWORK_APPLIED / REGISTER_POPULATION_REQUIRED |
| AUD-03 | Blocks 01, 09; Evidence Base 1.0 | Source catalog (59 supplied labels), domain map, review protocol and claim register added. Generic topic labels remain unresolved until exact bibliographic citations are identified. | Research/evidence owner | Resolve source identities; populate claim-to-source links with exact locators, dates, jurisdiction, limitations, corrections/retractions and independent review. | INFRASTRUCTURE_APPLIED / CLAIM_LEVEL_REVIEW_OPEN |
| AUD-04 | Blocks 06, 07 | Decimal/rounding, missing/zero/negative handling, concurrency rules and deterministic cases added. | Finance and kitchen analytics owners | Run reference cases against actual calculation implementation and compare exact outputs/status/warnings. | SPECIFICATION_APPLIED / CODE_TEST_REQUIRED |
| AUD-05 | Block 08 | Closure evidence chain required: finding → primary evidence → corrective action → retest → verifier → closure. | Operations/audit owner | Sample closed records and verify complete traceability. | FRAMEWORK_REINFORCED / OPERATIONAL_SAMPLE_REQUIRED |
| AUD-06 | Blocks 01, 09 | Method maturity, task execution and approval scope separated. | Methodology/product owner | Validate all live registers and interfaces use the correct status field. | FRAMEWORK_APPLIED / MIGRATION_REQUIRED |
| AUD-07 | Block 05 | Historical iiko rules remain source-specific; require system/configuration passport before current applicability claims. | POS/accounting system owner | Record current version, stock model, document types, roles, permissions, close rules and approved mapping. | RULE_REINFORCED / SITE_PASSPORT_REQUIRED |
| AUD-08 | Blocks 02, 03, 08, 09 | Decision rights and RACI requirement added; undefined authority blocks action. | General manager/operations director | Approved establishment-specific RACI and monetary/operational limits. | FRAMEWORK_APPLIED / LOCAL_APPROVAL_REQUIRED |
| AUD-09 | Block 09 | Formal change-control requirements added. | Document control owner | Demonstrate version history, approvals, effective dates, communication and rollback. | FRAMEWORK_APPLIED / PROCESS_ADOPTION_REQUIRED |
| AUD-10 | Block 09 | Answer-level evaluation suite requirements added. | AI quality owner | Run versioned tests including critical failure gates and tenant isolation. | FRAMEWORK_APPLIED / EVALUATION_RUN_REQUIRED |

## Closure rule

A finding is `VERIFIED_CLOSED` only when the exact verification evidence in its row is attached, reviewed by a role other than the implementer where practical, and linked to the affected version. `DOCUMENT_FIX_APPLIED` and `FRAMEWORK_APPLIED` are intermediate states, not closure.
