# DUMRAUF Evidence Base 1.0 — Review Protocol

## 1. Purpose

This protocol turns a source-discovery list into auditable evidence records linked to specific DUMRAUF claims, methods and calculations. It does not declare all existing methods proven.

## 2. Source classes and authority

1. **LAW:** official legislation, regulator decisions and binding instruments. Capture jurisdiction, legal status, consolidated version, effective dates, article/annex and applicability. Official regulator guidance is distinguished from binding legislation.
2. **RESEARCH:** peer-reviewed primary studies, systematic reviews and meta-analyses. Capture design, sample, setting, methods, outcomes, limitations, funding/conflicts, corrections/retractions and risk-of-bias assessment.
3. **STANDARD:** official ISO/Codex or other standards body publications. Capture exact standard number, edition, amendment, publication status and clause. Do not reproduce protected standard text without rights.
4. **OFFICIAL_GUIDANCE:** government, regulator, WHO/FAO/EFSA or professional-body guidance. Record issuer, publication date, intended audience and whether advisory or binding.
5. **CONFIGURATION:** tenant-specific iiko version, settings, exports, API responses, mappings and user permissions. Never generalize one tenant's configuration to another.
6. **PRIMARY_DATA:** restaurant-level POS, payroll, stock, audit, recipe, schedule and guest feedback records with lineage and access controls.
7. **DISCOVERY_ONLY:** indexes, search engines, journal homepages and catalogues. They locate evidence but do not substantiate a claim without the underlying record.

## 3. Evidence record required fields

Every evidence record must contain:
- stable evidence ID and claim/method ID;
- exact source title, author/issuer, source class and unique citation (DOI, act identifier, standard number, API endpoint or controlled file locator);
- canonical URL and access date;
- publication, amendment and effective dates where relevant;
- jurisdiction, sector, establishment format and population/context;
- exact supporting passage, clause, table, page, dataset field or API schema;
- what the source supports and what it does not support;
- study design and risk-of-bias appraisal for research;
- correction/retraction status;
- reviewer role, decision, review date and next review date;
- conflicts, supersession links and change history.

## 4. Claim-level evaluation

For each material claim:
1. State the claim precisely and make it falsifiable.
2. Classify it as legal, empirical, methodological, configuration-specific, internal practice, calculation or hypothesis.
3. Identify the minimum evidence required and search for primary sources.
4. Check whether the source actually supports the direction, magnitude and scope of the claim.
5. Check contradictory evidence and null/negative findings.
6. Assess study quality and certainty. Use GRADE only when suitable for a body of evidence and outcome; do not treat it as a generic star rating.
7. Record the applicability decision and missing profile data.
8. Obtain independent expert review for decision-critical claims.
9. Keep the claim in draft/conditional status until all gates are satisfied.

## 5. Evidence strength is not one universal ladder

Do not rank all sources with a single score. Legal authority, scientific certainty, product configuration and site observations answer different questions. For example:
- A statute establishes a legal requirement within its scope, not the efficacy of a restaurant management practice.
- A meta-analysis may support an empirical relationship, not a local legal obligation.
- An iiko API specification describes an endpoint, not whether a tenant has permission or uses it.
- A restaurant export proves what that export recorded, not necessarily the correctness of its source configuration.
- An internal SOP proves the organization adopted a rule, not that the rule is effective or legally compliant.

## 6. Status vocabulary

- `DISCOVERY_ONLY`: source/index located; no claim-level appraisal.
- `SOURCE_IDENTIFIED`: unique publication/document located.
- `SOURCE_VERIFIED`: source identity, publisher and current/version metadata checked.
- `CLAIM_SUPPORTED`: exact source passage supports a precisely scoped claim.
- `EXPERT_REVIEWED`: qualified reviewer recorded decision and limitations.
- `APPROVED_FOR_SCOPE`: owner approved use for a named jurisdiction/site/format/version.
- `CONFLICTED`: credible sources conflict; preserve both and escalate.
- `OUTDATED`: source no longer current for the intended use.
- `REJECTED`: source does not support the claim or fails minimum quality/applicability.
- `UNRESOLVED`: insufficient citation or missing context.

No automatic promotion between statuses.

## 7. Legal and standards controls

- Always identify the operating jurisdiction before giving compliance conclusions.
- For EU legislation, use EUR-Lex consolidated text and check amendments, effective dates, transitional provisions and national enforcement context.
- Netherlands sources (NVWA, Arbeidstijdenwet, CAO Horeca) are not Russian legal authority.
- ISO/Codex documents require exact edition/clauses and scope. A standard is not proof of certification or site compliance.
- For legal answers, re-verify the live official source at the time of the answer.

## 8. Research review controls

- Use PRISMA to report systematic review search/selection methods, not to certify the truth of conclusions.
- Use Cochrane/GRADE/RoB tools only where their design and assumptions fit the question.
- Search for errata, expressions of concern and retractions by DOI/title and check publisher notices.
- Preserve the exact study population, country, hospitality format, date and outcomes. Do not transfer healthcare evidence to restaurants without a justified mechanism and explicit limitation.

## 9. Change control

Any change to a source, claim or applicability decision creates a versioned change record with reason, old/new values, reviewer, approval, effective date and rollback link. Never overwrite an earlier evidence judgment silently.

## 10. Completion definition

The Evidence Base is complete for a specific claim set only when all in-scope claims have unique source records, exact locators, validity/applicability decisions, contradiction checks, reviewer decisions and traceable approvals. The catalog itself is a starting inventory, not completion evidence.
