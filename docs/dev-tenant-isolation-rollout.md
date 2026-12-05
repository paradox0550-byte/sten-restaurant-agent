# Dev rollout: tenant isolation hardening

Target only: Neon branch `dev-dumich-1-0-5`, database `neondb`, Git branch `dev-dumich-1-0-5`.

Production branch `Agent`, its function deployment, the Expert Intelligence Core, and the separate `Dumich` database are out of scope.

## Current state

- API code now routes database statements through a transaction-scoped adapter.
- Each statement runs as `BEGIN`, trusted `set_config('app.tenant_id', ..., true)`, statement, `COMMIT`; failures roll back and release the client.
- The API tenant remains server-derived from `DUMRAUF_TENANT_ID`.
- Runtime can prefer `DUMRAUF_DATABASE_URL` over Neon's owner `DATABASE_URL`.
- Migration `004_tenant_row_level_security.sql` creates forced RLS policies for the six application tables.
- Migration 004 has **not** been applied. No rows or schemas were changed during preparation.

## Required rollout order

1. Create a dedicated login role on the dev branch with read/write access scoped to database `neondb` and schema `public`. Do not use the default admin role.
2. Verify in PostgreSQL that the role has `rolbypassrls = false`, is not a member of a bypass role, and has only the required table/sequence privileges.
3. Build and deploy the API source from this Git branch to the dev Neon Function only. Configure `DUMRAUF_DATABASE_URL` as a write-only secret containing the dedicated role's connection string. Never commit the connection string or password.
4. Verify the dev function uses the dedicated role (for example, through a protected diagnostic query returning `current_user` and `rolbypassrls`). Verify `/v1/health` and memory/audit operations.
5. Apply migration 004 to **dev neondb only**.
6. Verify all six tables report `relrowsecurity = true` and `relforcerowsecurity = true`, and that each has the `tenant_isolation` policy.
7. Run live integration tests with two distinct tenant contexts. Confirm tenant A cannot read or write tenant B rows in memory, runtime audit, runtime approvals, and both YouGile approval/audit stores. Also verify missing tenant context returns no rows and rejects writes.
8. Run the full repository test suite and package/security validators. Keep the PR in draft until every check is green and a human review approves promotion.

## Rollback

- If application behavior fails before migration 004, restore the previous dev function deployment or remove the dev-only `DUMRAUF_DATABASE_URL` secret; production is unaffected.
- If behavior fails after migration 004, first stop dev traffic. On the dev database only, remove the `tenant_isolation` policies and disable/undo forced RLS for the six tables, then restore the previous dev function deployment. Preserve all rows.
- Never use the production deployment workflow or run rollback SQL against branch `Agent`.

## Promotion gate

Do not merge the draft PR, promote the function, or apply this migration to production until live cross-tenant tests pass and the dedicated role is confirmed to have `BYPASSRLS = false`.
