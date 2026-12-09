# Document access policy — Step 2A contract

**CONTRACT_ONLY / NOT_IMPLEMENTED.** This is an authorization contract, not a server implementation, migration, RLS rollout or storage adapter.

## Mandatory fail-closed policy
A read is allowed only if ALL checks pass:
1. Valid signed short-lived JWT; verify signature, issuer, expiry, subject and exact audience `dumich-core`. `DUMRAUF_API_TOKEN` is never accepted on either document GET route.
2. Active tenant membership resolved server-side from verified subject. Tenant identity is never trusted from query, path, body or adapter context.
3. RBAC grants the requested list/read capability.
4. Actor is a member of the requested object.
5. Actor classification clearance is known and at least document classification. Missing/null/unknown/invalid classification is deny, never public; do not infer clearance from job title.
6. Active, unexpired, unrevoked explicit grant matching principal, permission and tenant/object/document scope OR a separately maintained Core allowlist. Tenant isolation alone is not authorization. Missing ACL/grant/allowlist is deny.

Checks are conjunctive. Broader grants cannot bypass classification restrictions. Expired/revoked grants deny. No implicit public access from absent metadata.

## Grant contract
`dumich_contract.document_access_grants` records scope, tenant/object/document selectors, principal type/id, permission (`document.list` or `document.read`), classification_max, expires_at, revoked_at, created_by and audit_event_id. Tenant scope has no object/document IDs; object scope has object only; document scope has both.

## Append-only audit and redaction
Only these Step 2A actions are allowed: `document.list`, `document.read`, `document.access_denied`. Cross-tenant non-enumerating 404s and invalid JWT audience emit `document.access_denied`. Invalid audience is recorded with NULL tenant_id/actor_id because no claims from that token are trusted.

Audit is append-only in `dumich_contract.document_access_audit_events`. For authenticated events, tenant_id and actor_id come only from verified Core context. For pre-authentication failures such as C4 invalid audience, tenant_id and actor_id are NULL; do not infer either from unverified JWT claims. That special null-identity case is allowed only for `document.access_denied` with outcome `denied`. metadata_redacted is allowlist-only: request/correlation ID, route, safe document/object IDs, decision code, permission, classification, HTTP status, redaction flag, source adapter and Core document ID. Actor is only a pseudonymous Core subject ID in its dedicated field.

Never write document bodies/excerpts, JWTs/access tokens/API tokens, secrets, storage_key, signed URLs, personal-data values, HR/personnel values, payroll details, or financial amounts/values. Never copy raw request/response payloads into audit metadata.

## Core resolver boundary
The Core-owned `DocumentAclResolver.resolveDocumentAccess` interface accepts verified principal context, resource selector and permission. It returns explicit allow/deny, canonical document_id, classification, redaction decision and machine-readable reason. It never returns bytes or storage keys. It is contractually callable only from `GET /v1/documents` and `GET /v1/documents/{documentId}`. Step 2A does not wire runtime routes.

## C1–C5 acceptance matrix
| Case | Setup | Required result | Required audit |
|---|---|---|---|
| C1 | Actor requests document owned by another tenant | `404` non-enumerating | `document.access_denied`, `cross_tenant` |
| C2 | Object member has no matching grant/allowlist for confidential document | `403` | `document.access_denied`, `missing_grant` |
| C3 | HR/personal metadata requested without clearance | Redact protected fields or `403`; never raw personal values | denied audit remains redacted |
| C4 | `DUMRAUF_API_TOKEN` or JWT with wrong/missing audience | `401` | `document.access_denied`, `invalid_audience` |
| C5 | Authorized read succeeds | `200`; Core and adapter response have same canonical document_id | `document.read`, success, same document_id |

C1–C5 are acceptance definitions, not passed integration tests.
