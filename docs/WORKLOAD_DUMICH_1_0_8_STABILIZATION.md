# DUMICH 1.0.8 — Stabilization & Production Readiness Workload

Audit date: 2026-12-09

## Goal
Stabilize Dev, align API/UI contracts, and prove Runtime + Neon Auth operation before a Production release.

## Hard architectural constraints
- Do not rewrite or replace Intelligence Core.
- Do not change existing Runtime core without a separate architectural rationale and compatibility tests.
- Do not merge Dev wholesale into main.
- Do not change Production secrets, Neon Production, or deploy Production as part of stabilization.
- Keep tenantId, actor, and permissions server-derived; never trust these fields from client payloads.
- Keep external writes behind explicit approval workflow.
- Work in isolated feature/fix branches and PRs into dev-dumich-1-0-5; main only after separate diff and CI review.

## P0 — Dev CI: fix agent API contract mismatch
Evidence: DUMICH dev validation #160 and Deploy DUMICH API to Neon Dev #45 failed at npm test. 246/247 tests passed. The only failure is tests/api-host.test.js, test 'agent API derives tenant, actor and tool grants on the server and returns trace id', line 93: expected 200, got 400.
Root cause: the test submits the old payload (messages, tenantId, actor, permissions), while current Dev /v1/agent/run requires conversation_id and message, verifies conversation ownership, and loads conversation history from the database.
Tasks:
1. Inspect current frontend API calls and the intended API contract.
2. Update fakePool for conversations/messages SQL while preserving tenant + actor ownership checks.
3. Test the correct conversation_id/message payload.
4. Test forged tenantId/actor/permissions, missing or foreign conversation, empty/oversized message, missing OPENAI_API_KEY, provider failure.
5. Never remove security checks or weaken the contract just to make the test pass.
Acceptance: npm test, validate:package, scan:secrets, evidence/proof validation all PASS on Dev.

## P1 — UI/API contract alignment
1. Verify frontend API client against /v1/conversations, /v1/conversations/:id, /v1/agent/run, and /v1/me.
2. Verify conversation creation/list, history restore, message send, response render, and trace_id handling.
3. Verify loading/error/empty states and retry without duplicate messages.
4. Ensure UI never submits tenantId, actor, or permissions as trusted values.
Acceptance: integration tests and manual Desktop/iPhone scenarios; all states pass.

## P1 — Runtime / OpenAI / Memory acceptance
1. Run a live Dev /v1/agent/run request using the real Dev OPENAI_API_KEY.
2. Record that the model itself selected memory.read.
3. Verify tool result, not_found vs numeric zero, shared trace_id across events, and user/assistant history persistence.
4. Test provider timeout/4xx/5xx without leaking keys or internal data.
5. Verify tenant isolation across conversations and memory.
Acceptance: attach trace_id, sanitized audit events, and workflow run URL; never publish secrets.

## P1 — Neon Auth / authorization
1. Verify session token retrieval, issuer/JWKS, expiry, and membership lookup.
2. Test viewer/analyst/manager/admin/owner roles and endpoint grants.
3. Test missing/disabled membership, revoked/expired JWT, invalid issuer/audience.
4. Verify /v1/me and browser session restoration.
Acceptance: automated auth tests PASS; actual Dev login and /v1/me smoke PASS.

## P1 — Graphite product shell
Verify all 11 navigation routes on Desktop and mobile: persistent Desktop sidebar; mobile header, two-column KPI and bottom nav; ALEX panel and Today focus; notifications/profile/menu/browser back-forward; honest empty states; API loading/errors/retries; safe-area and accessibility. Never show fake KPIs or simulated connected systems.
Acceptance: browser checks plus screenshots/recorded checklist for Desktop and iPhone.

## P2 — Integrations
1. YouGile: read-only projects/boards/columns/tasks first; task preparation separate from writes; writes only through approval ledger.
2. iiko: identify actual source, format, and permissions; start with read-only exports/OLAP.
3. Finance: P&L, plan/fact, payroll, and menu engineering only from real imported data with provenance.
4. Documents: XLSX/DOCX/PDF import, validation, artifacts, and access controls.
Acceptance: each integration documents source, scope, auth, tenant isolation, tests, and demo; no live-connectivity claims without a real smoke test.

## P2 — Release readiness
1. Align Dev version, manifest, and release version.
2. Verify package manifest, file inventory, checksums, secret scan, reproducible archives.
3. Review exact Dev-to-main diff; exclude unintended Core/Runtime/Production changes.
4. Require CI PASS and review; Production release is a separate explicit decision.
Acceptance: release checklist signed, PR diff review complete, Production deployment separately approved.

## Audit baseline
- Default branch main, HEAD 39dd669b0a41b60d994e3d5f495fc26925a04b0d.
- Dev branch dev-dumich-1-0-5, HEAD cb2eb8864c2efc36d8243e8160062dc32189cbbe.
- Main workflows at HEAD: DUMICH AI CI #997 — success; DUMICH Graphite Main Pages #7 — success.
- Dev workflows at HEAD: DUMICH dev validation #160 — failure; Deploy DUMICH API to Neon Dev #45 — failure; Graphite Dev Pages #2 — success.
- PR #66 introduced an earlier agent API contract; Dev now has a conversation_id/message persistence contract. Do not assume they are interchangeable.
- PRs #71–#74 merged to main; re-check branch heads before any new work.

## Work rules
- One issue = one branch/PR.
- PR targets Dev first unless the task is explicitly production-safe and approved for main.
- CI must pass before merge.
- No blind rebase, force push, or merge.