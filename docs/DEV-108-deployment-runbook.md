# DUMICH 1.0.8 Dev deployment runbook

Accepted source: fb646493eaae25ee102dc13f75f9e98d13fb3e6e. CI 83: 313/313, browser 1/1, five moderate, zero high/critical. TEST ACCEPTED only.

Manual preparation workflow prepare-dev-108.yml checks repository, integration ref, fixed SHA and target dev-dumich-1-0-5. No publish or deployment step. Do not dispatch yet. GitHub manual dispatch availability requires workflow on default branch; do not merge to main merely to enable it. Existing deploy workflows checkout old Dev branch and can trigger on push. Do not push or merge there. PR preview may create Production-derived branch.

## Configuration inspected
Graphite frontend/index.html: API https://br-icy-union-bg1psn45-dumraufapi.compute.c-9.eu-central-1.aws.neon.tech ; Auth https://ep-royal-mountain-bg0ntrfi.neonauth.c-9.eu-central-1.aws.neon.tech/neondb/auth ; base path / ; ExcelJS local vendor. Public URLs only. Live auth module loaded from esm.sh; fixture isolated to loopback. Pages destination and custom domain isolation not independently verified. Do not publish. Local document preview endpoints not deployed.
Runtime functions/dumrauf-api.mjs prefers DUMRAUF_DATABASE_URL, falls back to DATABASE_URL. Actual DB role unverified; owner fallback unacceptable for live acceptance. Package version still 1.0.5; reconcile release metadata before deploy. Dependency lock/pinned CLI needed for reproducibility.

## Ordered gates
1. Review preparation workflow and CI; verify artifact source SHA, no publication. Separate authorization before dispatch.
2. Confirm Neon project rough-cherry-52252655, branch br-icy-union-bg1psn45, database neondb, strict read-only probe role, pooled endpoint port 5432 and sslmode=require. Stop if unavailable; no substitution without approval. Verify runtime role dumich_app_dev, effective grants, audit immutability and tenant GUC trust. Agree any remediation separately.
3. Prepare actual deployment workflow pinned to accepted release SHA, fixed project/branch ID, protected Dev environment, no owner fallback, no automatic live tests. Verify isolated Pages destination and rollback artifact. Separate approval before deploying; inspect Neon CLI behavior and pin version.
4. After approval deploy API only; health and authenticated /v1/me checks. No external mutations. Confirm funded OpenAI API and separately authorize conversation creation and model-selected memory.read acceptance (writes history). Record trace.
5. Document Core actual ACL adapters, C1–C5, no legacy token. Separate schema changes if needed. YouGile project scope, durable confirmation source, atomic claim and reconciliation; mock first, real task only after explicit approval.
6. Publish Graphite only after Dev domain, Auth origins/CORS and API target verified; validate login, session isolation, finance import, ALEX, documents and tasks. No production publication or plugin release.
7. Record evidence, residual moderate findings, rollback plan and Dev acceptance. Production requires independent authorization.

No deployment, DB, secrets, main or live operations authorized or performed.

Current decision: pooled endpoint port 5432, sslmode=require. See docs/integration/neon-security/README.md. Historical release notes above superseded by RELEASE PACKAGE ACCEPTED at 6627ef204a5567f298fdad76065a8160e05ffaaf; owner fallback removed in accepted source. No SQL execution authorized.
