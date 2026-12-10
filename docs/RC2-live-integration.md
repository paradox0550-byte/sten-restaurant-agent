# RC2 Live Integration

Baseline: RC1 CI #50, 305 unit/integration and 1 browser test passed. RC2 changes require fresh CI.

## Existing adapters
- `functions/dumrauf-api.mjs`: pg pool, dedicated DUMRAUF_DATABASE_URL preferred; owner fallback remains a blocker, not proof of actual role.
- `src/runtime/postgres-runtime.js`: durable memory, audit, approvals; `src/api/handler.js` wires OpenAI, tenant scoped pool, conversations, memory and YouGile handlers.
- `src/core/security/document-context-gateway.js`: reference gateway only; real document/object/grant adapters and C1–C5 acceptance absent. Do not mount as live until verified.
- `src/integrations/yougile/task-approval-service.js`: process-local approvals, not durable. Existing YouGile API handlers must be reviewed for actor-bound confirmation before live Graphite wiring.
- `frontend/app.js`: existing live auth/API and isolated loopback fixture. No synthetic fallback for failed live requests. Fixture origin http://127.0.0.1:4173, query fixture=1; navigation preserves mode, live API rejects fixture calls. This is a UI guard, not a server authorization boundary.

## Dependency review
CI #50 reported 10 vulnerabilities (6 moderate, 4 high). RC2 CI collects npm audit JSON; review advisory paths and production reachability before upgrades. No lockfile verified; reproducibility remains open. Package version remains 1.0.5 pending release decision.

## Activation gates
1. Review audit report and test compatible dependency fixes.
2. Separately authorize strict read-only DB probe, confirm role and append-only rights. No DDL/DML.
3. Verify live OpenAI acceptance with funded key and explicit authorization; no secret changes.
4. Implement real document ACL adapters only after schema and grants verified.
5. Durable actor/tenant-bound YouGile approvals and reconciliation before enabling real writes.
6. Graphite live capability display and authenticated endpoint integration; no fixture credentials or simulated success in live mode.
7. PR preview workflow isolation before opening PR; no production deployment.

No database, production, secrets or real external business operations performed in this phase.
