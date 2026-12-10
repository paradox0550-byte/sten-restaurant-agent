# DUMICH AI / DUMRAUF Intelligence — Master Roadmap

Approved delivery order; no new architecture or scope replacement. Website first, not a claim of live acceptance.

1. Consolidation and CI: candidate b46c1cd5981f32784a643c90fee316651a7535fe, CI 48574083055 passed.
2. Website First: sole Graphite Pages publisher, existing app.dumrauf.online, backup/main-before-dumich-108-20261210. Verify exact release SHA and full CI before Main promotion; verify published site and rollback readiness.
3. Live Runtime: Neon Auth, tenant identity, ALEX, memory and conversation history. Separate authorization for DB/secret changes. Verify provider funding and real runtime role.
4. Document Core: persistent ACL, content and versions, Graphite library and confirmed ALEX context; validate migrations and audit before live use.
5. Finance Intelligence: P&L, iiko, source provenance and reconciliation.
6. Operational Intelligence: Gmail audits, alerts, YouGile and approved tasks.
7. Integration Hub: typed contracts, tenant mapping, audit and fixtures.
8. ReMarked Connector: REST, MCP, bookings webhooks and UTM; vendor access pending (YouGile 76431903 / #578789).
9. Guest Intelligence: segments, visits, retention, cohorts, RFM/LTV when validated data permits.
10. DUMICH Connect: remote MCP, scoped OAuth, tenant isolation, read-first tools.
11. ChatGPT Connect: account compatibility and authorized read acceptance.
12. Bidirectional Intelligence: confirmed, scoped analysis/recommendation/task drafts; no arbitrary writes.
13. Predictive Intelligence: validated historical data and uncertainty.

Preserve [integration roadmap](guest-intelligence-chatgpt-integration-plan.md), [security gates](DEV-108-release-gates.md) and existing acceptance evidence. Missing is not zero. No live DB migrations, secrets, Neon deployments or external writes under website-only authorization. Do not open PRs that provision Neon branches. CI success is not live acceptance.
