# Guest Intelligence / DUMICH Connect — roadmap extension

Status: proposed, 2026-12-10. No implementation or production changes authorized by this document. Stabilize current release first.

## ReMarked
Source: user-provided vendor response, YouGile 76431903 / #578789. https://api.remarked.ru/docs/ and https://kb.remarked.ru/kb/article/1836 . Vendor capabilities not independently verified.
- Scheduled HTTPS receipt export requires separate read key (pending).
- Booking creation/change notifications; UTM acquisition attribution. Confirm event schema, authentication, retries, deduplication.
- MCP: masked guest phones, segment sizes, revenue. Confirm scopes, tenant mapping and limits.
- Loyalty balances: read only; exclude all bonus mutations.
- Pending manager confirmation: full guest base, visit and bonus history, RFM/LTV, reviews/ratings, campaign statistics, sandbox, pricing, limits and contractual privacy terms.

## Delivery sequence
1. Integration Hub: typed contracts, mock fixtures, tenant/location mapping, source provenance and freshness, audit, retries and idempotency; no live credentials.
2. ReMarked connector: read-only HTTPS and MCP client; verified booking webhook ingestion; UTM mapping. Gate on vendor access and sandbox.
3. Graphite Guest Intelligence: segments, visits, retention, average check, cohorts, acquisition and ALEX context; show unavailable metrics as unavailable. RFM/LTV and churn only after sufficient validated data. Reconcile with iiko without double counting.
4. DUMICH Connect: remote MCP server with scoped OAuth 2.1, tenant isolation, Neon Auth compatibility assessment, audit and rate limits. Read tools: dashboard, P&L, KPI, guest segments/analytics, audits, alerts, tasks, project context. Verify ChatGPT account/plan and project compatibility before promising availability.
5. ChatGPT connection: user-authorized connection, read-only smoke tests, negative cross-tenant tests, token expiry/revocation. ChatGPT can retrieve authorized data into conversation; automatic project synchronization is not assumed.
6. Bidirectional workflow: separately scoped save_analysis, save_recommendation, create_task_draft tools with explicit confirmation, idempotency and audit. No arbitrary writes, deletion, financial or loyalty operations. No automatic transfer of guest PII.
7. Predictive guest analytics after validated history: retention, churn, LTV and campaign impact; document methodology and uncertainty.

## Acceptance gates
Contract tests with fixtures; webhook replay and invalid signature tests; access isolation and PII masking; reconciliation and freshness checks; unit/integration/browser E2E; manual ChatGPT read and approved write roundtrip where supported. No secrets in code/logs/client. No DB, Production, main or YouGile changes as part of this planning commit. Any future schema/deployment changes require separate approval.
