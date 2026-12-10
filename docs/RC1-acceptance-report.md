# DUMICH AI 1.0.8 — RC1 acceptance report

Date: 2026-12-10 UTC. Verdict: PASS for synthetic integration scope only; production release NOT APPROVED.

## Evidence
- Tested SHA: `da83a33cf88338d18ca93d98fe6338354f8d33e4` (verified branch HEAD before this documentation commit).
- [CI #50](https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48536840806), job 149118308140: completed/success, all steps successful.
- Ubuntu 24.04, Node 22; npm test: 305 tests, 305 pass, 0 fail, 0 skipped. Syntax and static packaging passed. Chromium Playwright: 1 passed (1.1s).
- Browser test `tests/browser/graphite.spec.cjs`: synthetic finance delta 5, prepare/execute/refresh, open → in_progress → done; external request array empty, service workers blocked. This proves only the tested browser scenario.
- `tests/unified-test-handler.test.js`: bad token 401, viewer 403, document confirmation required, no model tools, cross-tenant execution/refresh/advance rejected, replay rejected, invalid transition 409, concurrent transition yields 200 and 409, two transition audit events, tenant-filtered audit and empty other-tenant audit.
- [CI #49](https://github.com/paradox0550-byte/sten-restaurant-agent/actions/runs/48536644025): 305 tests passed; Chromium installation failed on Ubuntu 26.04. Fixed by pinning Ubuntu 24.04.

## Remaining gates
- Strict read-only Dev DB probe not executed; runtime effective DB role unconfirmed; append-only audit privileges and tenant GUC trust require verification. No DB changes authorized.
- Document ACL C1–C5 live endpoint acceptance not established; contract schema not deployed.
- Durable task/decision/approval state, transactional audit and multi-process idempotency not proven by fixture tests.
- Live OpenAI quota/provider acceptance and actual YouGile integration remain unverified; no external writes authorized.
- npm reported 10 vulnerabilities (6 moderate, 4 high); investigate dependency paths and exploitability before release. Node action deprecation also requires review.
- PR preview workflow may create a Neon branch from Production; do not open PR until separately approved or safely isolated.
- No production deployment, DB, secrets, main or real YouGile changes made for this acceptance.

## Next stage
Dev-only adapter integration and security review; verify actual runtime identity and database permissions under separately authorized read-only probe; then live model, document ACL, durable approval and YouGile acceptance. Do not equate fixture PASS with production readiness.
