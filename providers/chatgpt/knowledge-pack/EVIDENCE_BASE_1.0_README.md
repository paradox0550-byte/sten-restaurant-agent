# DUMRAUF Evidence Base 1.0

**Version:** 1.0.0  
**Release date:** 2026-11-30  
**Status:** source catalog and governance protocol established; claim-level substantiation is in progress.

## Included files

- `EVIDENCE_BASE_1.0_SOURCE_CATALOG.csv` — 59 source labels supplied by the project owner, with canonical entry points where identifiable and explicit unresolved flags where no unique citation was supplied.
- `EVIDENCE_BASE_1.0_DOMAIN_MAP.md` — source-family mapping to the nine methodological areas.
- `EVIDENCE_BASE_1.0_REVIEW_PROTOCOL.md` — rules for evidence admission, appraisal, applicability and approval.
- `EVIDENCE_CLAIM_REGISTER.csv` — blank claim-level register; it must be populated from the nine method documents.

## Important distinction

This release establishes the evidence infrastructure and records the supplied source inventory. It does **not** claim that every method, metric, legal statement or recommendation is already proven. Several supplied labels describe search indexes or journal names, and several are topic descriptions rather than unique publications. Those entries are marked accordingly.

## How to close evidence gaps

1. Extract every material factual, legal, empirical and quantitative claim from the nine method documents.
2. Add one row per claim to `EVIDENCE_CLAIM_REGISTER.csv`.
3. Resolve the matching source to an exact publication, standard clause, legal article, API method or primary dataset.
4. Add exact locator and applicability/limitations.
5. Check corrections/retractions and contradictory evidence.
6. Record independent reviewer decision and scope-specific approval.
7. Keep unresolved claims visibly unresolved; do not promote a whole document because some of its references are sound.

## Scope note

Netherlands legal sources in the catalog apply only to establishments within the relevant Dutch legal scope. EU regulations apply only within their legal territorial/material scope. For any restaurant operating elsewhere, the local legal corpus must be added separately.
