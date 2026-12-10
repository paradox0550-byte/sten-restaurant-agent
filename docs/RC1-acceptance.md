# DUMICH 1.0.8 RC1 — local acceptance

Node 22. From integration branch: npm install --no-audit --no-fund; npm test; node frontend/preview-server.mjs. Open http://127.0.0.1:4173/tasks?fixture=1. Use synthetic data only. Browser: npm install --no-save --package-lock=false @playwright/test@1.51.1; npx playwright install chromium; npx playwright test tests/browser/graphite.spec.cjs --workers=1 (preview running). No external services needed. Fixture authentication is NOT production authentication.

## Release gates
- CI and browser acceptance on exact HEAD; no deployment from integration.
- Step 2B strict read-only DB probe (separate approval; role, port 6432, SSL, actual schema and effective rights).
- Confirm actual runtime role; remove owner fallback only after approved Dev configuration.
- Durable tenant-scoped decisions, approvals, audit append-only and reconciliation/idempotency; migration requires approval.
- Document ACL C1–C5 with actual trusted adapters; no legacy token or cross-tenant exposure.
- Live Neon Auth and funded OpenAI runtime acceptance; previous quota error remains unresolved until verified.
- YouGile read-only discovery, then separately approved test task and reconciliation.
- Review preview-branch workflow before opening PR: it can create a DB branch.
- Dev acceptance before Production or plugin release.

Mock state disappears on restart. Worker limits are not OS sandboxing. PDF table candidates require human verification. No real data in fixture mode. No claim of release readiness until all gates pass.
