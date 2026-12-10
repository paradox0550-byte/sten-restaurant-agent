# RC2 consolidated report — 2026-12-10

Status: NOT ACCEPTED. RC1 synthetic acceptance remains historical evidence only.

## CI evidence
- [56](https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48540022464), [57](https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48540043969), [58](https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48540061730): 305/305 unit and 1 browser passed.
- [62](https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48541132593), [63](https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48541168198): 307/307 and 1 browser passed.
- 64–66: 302/307; [67](https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48541388390): 304/309, five MCP failures due to fixture missing new actor/tenant inputs. Fixed in e516f151c94ec0a0d553ebf31f2078dbec614b2c; fresh CI required.
- npm audit: 8 → 7 vulnerable packages (2 high, 5 moderate) after uuid override. ExcelJS/unzipper and transitive ZIP dependencies unresolved; no forced downgrade or unverified override applied.

## RC2 changes
Fixture/live separation; explicit Graphite Core health check; strict document permissions/object scope/blocks; REST and MCP trusted actor propagation; single configured tenant gate; additional document grant/clearance/confirmation tests. No real adapter acceptance.

## Blockers
Protected main-only YouGile workflows use service actor api-token; user-bound approvals cannot be consumed by that actor. Keep fail-closed; design explicit trusted executor delegation with original requester, audit, atomic claim and verified human approval. No workflow dispatched or modified. Tenant gate is not project-level authorization. Document live adapters and C1–C5 unverified. Strict DB probe and runtime role unverified. OpenAI live quota issue unresolved. ZIP dependency remediation pending. PR preview workflow may create a production-derived Neon branch; do not open PR without separate approval. No DB, Production, main, secrets or real external operations changed.

## RC2.5 update
CI 68: 309/309 and 1 browser passed; CI 69–71: 310/310 and 1 browser passed. Audit still 7. Trial unzipper 0.12.4 override (GHSA-2756-j7rr-9464); compatibility and audit reduction pending CI. Opt-in task delegation service requires trusted verifier bound to tenant/requester/executor/approval/fingerprint; retains original atomic claim. Mock concurrent replay test added. Not mounted in REST/MCP/workflows; production confirmation evidence, structure delegation, durable audit and live acceptance remain blocked. No external operations.

## RC2.6 acceptance evidence
CI 76 and 78: 311/311 + browser 1/1; CI 81 (20114623cba245c1ec5292a16ac4548ef3299f3f): 313/313 + browser 1/1, no failures. Audit 5 moderate, 0 high, 0 critical. CI 77 not independently identified; 79, 80, 82 pending at observation. XLSX round trip and malformed archive checks and scoped confirmation verifier tests passed in CI 81. No live acceptance: durable evidence lookup, real iiko samples, DB role/probe, document C1–C5, model and YouGile live remain gates. See RC2-dev-acceptance.md. Latest documentation commit requires CI; no new features or external operations. Status: tested code baseline passes; final HEAD acceptance pending.

## Final RC2.6 test acceptance
TEST ACCEPTED for fb646493eaae25ee102dc13f75f9e98d13fb3e6e only. CI 83 (48544205951), job 149143888020: 313/313, browser 1/1, 5 moderate, 0 high/critical. Live acceptance remains pending. CI 77 not independently identified. No deployment authorized.

## DUMICH AI 1.0.8 — RELEASE PACKAGE ACCEPTED (2026-12-10)

Accepted source SHA: `6627ef204a5567f298fdad76065a8160e05ffaaf`.
Integration CI #91: https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48547408671 ; job 149155105761, SUCCESS. 314/314 tests, zero failures, browser E2E 1/1 (2.3s), all five release validators passed. Dedicated connection regression passed. Dependency and browser audits: five moderate, zero high and critical. Secret pattern scan: 496 tracked text files, 82434 added history lines, no high-confidence credential patterns detected. This is package/test acceptance only, not live security or deployment acceptance. Deployment interlock remains closed; strict read-only probe, runtime role, Dev target and live integrations remain pending. No deployment, SQL, database, Production, main, secrets or live external operations performed. This documentation-only commit is not the accepted source SHA and requires its own CI.
