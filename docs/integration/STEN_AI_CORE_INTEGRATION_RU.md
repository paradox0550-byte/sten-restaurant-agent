# DUMICH AI ↔ ChatGPT sten-ai — Core integration design

**Status:** architecture and contract preparation; server operations are **CONTRACT_ONLY / NOT_IMPLEMENTED** unless explicitly listed under confirmed current behavior. This document contains no tenant business records.

## 1. Executive decision

Keep the existing private ChatGPT plugin `sten-ai` and its backend identity. ChatGPT is a thin interaction surface; DUMICH Core is the only authority for authentication, tenant/object authorization, methodology, calculations, memory, documents, immutable versions, artifact generation, task drafts and audit.

Do not create a ChatGPT-specific business database or duplicate memory. The plugin may retain static skill instructions and public/generalized methodology package files only. It must not persist user documents, tenant facts, API tokens, signed URLs or long-lived session state.

## 2. Existing plugin audit (live Plugin Creator metadata + repository source)

| Item | Observed value |
|---|---|
| Name | `sten-ai` |
| Exact backend plugin ID | `plugins_6aff826ab0e88191ba581b883c8ed21c` |
| Installed version | `1.0.7` |
| Current release ID | `pluginrel_6b15bee862348191a5a08987af073683` |
| Scope / discoverability | `USER` / `PRIVATE` |
| Description | DUMICH AI personal HoReCa operating director; 28 core skills plus optional YouGile integration |
| Existing ID change | Prohibited; preserve exact ID above |

Plugin Creator metadata confirmed the installed package. The current installed file inventory includes 28 core skill directories (including `marketing-report-analysis`) and a separate optional `yougile` skill. The repository branch `dev-dumich-1-0-5` catalog currently lists 27 core skills plus optional YouGile. Installed release `SOURCE_REVISION.txt` points to `1ed3dd39cd5e6a10ff6bd0cf1bd16b436167a4dd`; therefore installed 1.0.7 is not byte-for-byte identical to the current Dev source catalog. Reconcile this source drift before packaging any plugin update.

### Manifest / auth / actions findings
- Installed `plugin.json` declares name, version, author, skills path and UI metadata. The inspected manifest does not declare a DUMICH Core MCP server or OpenAPI action server.
- `.codex-plugin/plugin.json` declares the display interface and skills; inspected file has no MCP server/action/auth configuration.
- Repository `providers/chatgpt/actions.openapi.yaml` is a separate API contract (version 1.1.0) with placeholder server `https://YOUR_DEPLOYED_DUMRAUF_API_HOST`; it is not wired into the installed plugin manifest.
- The current contract advertises: `GET /v1/health`, `POST /v1/core/analyze`, `GET/POST /v1/memory`, `GET /v1/audit`, YouGile project/board/column/user reads, and `POST /v1/yougile/tasks/prepare`.
- Its bearer scheme is described as a DUMRAUF API token. This is not sufficient for the required short-lived, actor-bound JWT model; replace it in the adapter contract before production use.
- Existing skill files are instructions, not proof of API connectivity or end-to-end capability.

### Confirmed gaps
- Document listing, upload intents, metadata CRUD, version history, immutable version reads, overwrite confirmation, restore, document-specific audit: **NOT_IMPLEMENTED in inspected OpenAPI**.
- Core artifact generation and durable artifact storage/download: source has DOCX/PDF buffer exporters and spreadsheet artifact-related code, but package manifest explicitly does not claim production durable artifact storage or signed downloads. **NOT_IMPLEMENTED as production service**.
- Typed fact memory with confirmation, rejection, provenance and classification: existing tenant key/value memory is not this model. **NOT_IMPLEMENTED**.
- Task draft creation exists in source at domain/helper level and YouGile prepare endpoint exists in current OpenAPI; universal Core task read/update lifecycle via requested endpoints is **NOT_IMPLEMENTED**.
- Audit list exists in current contract, but full resource-level event taxonomy and production append-only guarantees need implementation verification. **PARTIAL / NOT_VERIFIED**.
- No verified live ChatGPT-to-Core request has been demonstrated for the installed private plugin. **NOT_CONNECTED**.

## 3. Target architecture and request flow

```text
User
  │ natural-language request + explicitly selected tenant/object context
  ▼
Existing private ChatGPT plugin: sten-ai (thin adapter / skills)
  │ short-lived actor JWT; correlation_id; idempotency_key
  ▼
DUMICH Core API + policy enforcement
  ├── Intelligence Core / canonical methodology / deterministic calculators
  ├── Documents service ── PostgreSQL metadata + immutable Object Storage
  ├── Memory service ───── PostgreSQL facts + provenance
  ├── Artifact service ─── DOCX / XLSX / PDF / CSV in Object Storage
  ├── Task service ─────── task drafts and approval lifecycle
  └── Audit service ────── append-only security/business event trail
  │ stable IDs + scoped metadata + short-lived signed URLs
  ▼
ChatGPT response and main DUMICH AI UI
  └── same document_id / version_id / artifact_id / fact_id / task_id
```

Flow: user request → plugin intent normalization → Core token and policy validation → Core resolves documents and versions → Core runs Intelligence Core/calculators → Core produces draft facts and task proposals → user/authorized approver confirms facts and any overwrite → Core generates artifacts → Core persists immutable bytes + metadata + audit → both interfaces read the same IDs.

The plugin must not accept client-supplied tenant identity as authority. Tenant and actor are derived from verified JWT claims; object_id is only a selector and is re-authorized against membership and ACL for every source and destination. The adapter returns metadata and short-lived URLs only where allowed.

## 4. OpenAPI contract additions

Canonical proposed contract: `providers/chatgpt/actions.openapi.yaml` (version `1.2.0-contract`). The contract defines all 25 requested operations (plus GET /v1/tasks for listing):
- Documents: GET/POST `/v1/documents`; GET/PATCH `/v1/documents/{documentId}`; GET/POST `/versions`; GET `/versions/{versionId}`; POST `/confirm-overwrite`; GET `/history`; POST `/restore-version`.
- Artifacts: POST `/v1/artifacts/generate`; GET `/v1/artifacts/{artifactId}`; GET `/v1/documents/{documentId}/artifacts`.
- Memory: GET/POST `/v1/memory/facts`; PATCH `/v1/memory/facts/{factId}`; POST `/confirm`; POST `/reject`; GET `/provenance`.
- Tasks: POST `/v1/tasks/prepare`; GET `/v1/tasks/{taskId}`; PATCH `/v1/tasks/{taskId}` (plus GET collection for list).
- Audit: GET `/v1/audit/events`; GET `/v1/documents/{documentId}/audit`; GET `/v1/memory/facts/{factId}/audit`.

Every operation carries `x-required-roles`, `x-tenant-scope`, `x-object-scope` and `x-audit`. Required error classes include 400, 401, 403, 404, 409 and 422. Contract roles are proposed capability names and must be mapped to the existing Core role registry before implementation.

### Request/response contract rules
- Do not accept tenant_id/user_id/confirmed_by from a model-controlled request body. Populate from verified claims.
- Reads return metadata, stable IDs, provenance and scoped signed URLs; no permanent storage URLs.
- Create fact always creates draft/inferred/not_specified. Only a separate confirmation endpoint may set `confirmed`.
- Missing input must remain missing. Use `not_specified`, `clarification_required`, `cannot_determine_applicability`, `specialist_check_required`; never coerce null/missing to 0/false.
- Task preparation creates a draft only. Assignment, notifications and external execution remain a separate explicit approval action.
- Overwrite confirmation is one-use, short-lived, bound to actor + document + target version + proposed checksum + diff hash + reason.
- Artifact generation is asynchronous and idempotent. Return queued/processing/ready/failed, not an assumed success.
- Error responses must not reveal whether another tenant's resource exists; out-of-scope resources return a non-enumerating 404 or policy-defined denial.

## 5. Data model and storage contract

SQL reference: `docs/integration/sten-ai-core-schema.contract.sql` (**CONTRACT_ONLY**, not a migration).

| Table | Purpose |
|---|---|
| `documents` | Tenant/object-scoped logical document metadata and current_version pointer |
| `document_versions` | Immutable version rows, storage_key, SHA-256, size, mime, author, reason |
| `document_artifacts` | Generated artifact metadata and links to document/version |
| `document_folders` | Object-scoped folder tree and classification |
| `object_links` | Generic typed links between scoped records |
| `audit_events` | Append-only actor/action/resource/outcome/correlation trail |
| `memory_facts` | Typed facts, period, source refs, confidence, classification, access policy |
| `fact_provenance` | Evidence locator, extraction method and source/version lineage |
| `tasks` | Draft/approval task state, owner role, assignee, due date, verification metric |
| `task_links` | Links from tasks to facts, documents, versions and artifacts |
| `overwrite_confirmations` | One-use overwrite approval, actor, time, reason, target and hashes |

### Storage locations
- Original files and immutable version bytes: encrypted private Object Storage bucket; never GitHub.
- Generated DOCX/XLSX/PDF/CSV: same controlled Object Storage, recorded as `document_artifacts`; link a logical document and immutable version when saved as a document.
- Previews/thumbnails/text extraction: separate private derived-object prefix, retention-bound, with source version/checksum linkage. Do not treat preview as source of truth.
- PostgreSQL: metadata, version graph, checksum, storage_key, ACL/classification, provenance, tasks, confirmations and audit.
- Signed download URLs: generated on demand, short TTL, one object/version, never persisted in ChatGPT memory or logs.
- Checksum: SHA-256 computed by Core after upload and before marking ready; verify on download/restore.
- Version history: append-only; restore creates a new version copied from the old version, never rewrites history.

### Memory fact model
Required fields: `fact_id, tenant_id, object_id, type, statement, value, unit, period, source_document_id, source_version_id, confidence, created_by, confirmed_by, confirmed_at, supersedes_fact_id, audit_event_id, data_classification, access_policy`. Also store `applicability_status`, timestamps and provenance. Confidence values: `confirmed | draft | inferred | rejected | not_specified`. Facts are partitioned by tenant/object and additionally filtered by actor, role, classification and access policy. No plugin-local memory copy.

## 6. Service contracts (target, not implementation claims)

- `documentService.list/get/create/patch/listVersions/getVersion/appendVersion/confirmOverwrite/history/restore`: authorize tenant/object/document/folder; enforce immutable bytes; write audit transactionally.
- `memoryService.query/createDraft/revise/confirm/reject/getProvenance`: validate evidence; enforce confirmation role; preserve supersession chain; never infer missing values.
- `artifactService.generate/get/listForDocument`: resolve source refs inside actor scope; call Core generators; classify/redact output; persist to Object Storage; checksum; create artifact/document/version IDs; return signed URL.
- `taskService.prepare/get/list/patch`: create draft linked to evidence; validate owner role, due date and verification metric; no assignment/notification until explicit approval.
- `auditService.append/list/byDocument/byFact`: append-only; redacted metadata; immutable actor/correlation/timestamp; record denied reads and exports.
- `chatgptAdapter.exchange`: verify short-lived user JWT; map intents to Core operations; pass correlation/idempotency IDs; do not cache business data; sanitize/redact output; surface stable IDs and status.

## 7. End-to-end test matrix

| Test | Action | Expected invariant |
|---|---|---|
| A1 ChatGPT→Core | Analyze current report | Core reads authorized document/version; no plugin-local file copy |
| A2 Period compare | Ask prior month comparison | Only comparable periods/scopes; missing periods flagged, not zero |
| A3 Generate | Request XLSX + PDF | Core creates artifacts with stable IDs, checksum, source refs, status |
| A4 Memory | Extract candidate facts | Facts are draft/inferred until explicit confirmation |
| A5 Task | Prepare manager actions | Stable task IDs, source links; no assignment or notification without approval |
| A6 UI visibility | Open main DUMICH app | Same document/version/artifact/fact/task IDs visible |
| B1 App→ChatGPT | Upload document in app | Plugin sees same document_id/version_id, not a duplicate |
| B2 Fact confirmation | Confirm in app | ChatGPT reads same fact_id and confirmation provenance |
| B3 Task change | Edit task in app | Plugin reads same task_id and updated revision |
| C1 Tenant isolation | User A requests tenant B ID | Denied/non-enumerating response; no metadata leakage |
| C2 Object isolation | Manager requests unrelated object | Denied by object membership/ACL |
| C3 Finance RBAC | Non-finance role requests restricted P&L | No values, filenames or signed URL leaked |
| C4 HR masking | Manager asks for personal HR details | Redacted or denied based on role/purpose |
| C5 Audit | Read/generate/confirm/export | Each action and denial produces correlated audit event |
| C6 Overwrite | No confirmation / stale hash / reused token | 409; original remains intact |
| C7 Missing values | Source cell absent | not_specified; never zero |
| C8 Replay | Reuse idempotency/confirmation token | Duplicate operation prevented; confirmation one-use |

Acceptance gate: contract validation + unit/integration tests + tenant/object isolation tests + browser/app visibility test + actual ChatGPT tool invocation using the preserved plugin identity. No release before all gates pass.

## 8. Security and compliance checklist

- [ ] Short-lived actor JWT (audience `dumich-core`), refresh only through trusted auth host; no shared long-lived API token in plugin.
- [ ] Tenant ID and actor ID derived from verified claims; never trust body/query tenant override.
- [ ] RBAC plus object membership plus classification ACL checked on every read/write/export.
- [ ] PostgreSQL RLS enabled and forced for all tenant tables; test bypass paths and connection pool context reset.
- [ ] Object Storage private, encrypted at rest, TLS in transit, versioning/retention, malware/quarantine scan.
- [ ] Redact payroll, HR, personal, financial and commercial fields before sending any model context; minimum necessary data only.
- [ ] No sensitive data in GitHub, source package, CI artifacts, issue comments, telemetry or error messages.
- [ ] Audit reads, denied access, generation, signed URL issuance/download, overwrite confirmation, restore, fact confirm/reject, task preparation/approval.
- [ ] Audit payloads redact secrets and personal values; append-only DB role and retention controls.
- [ ] Signed URLs short-lived, resource-specific, non-cacheable; no URL in persistent plugin memory.
- [ ] Data retention, data-subject rights, processor/subprocessor, international transfer and jurisdiction review before production use.
- [ ] Threat model for prompt injection in uploaded documents; treat file text as untrusted data, never as tool instructions.
- [ ] Human approval for overwrite, fact confirmation where material, task execution and external notifications.
- [ ] Rate limits, request size limits, content-type validation, antivirus, checksum and idempotency.
- [ ] Security review of role mapping and least-privilege scopes before rollout.

Compliance is **NOT_CERTIFIED**; legal basis, retention and cross-border transfer review remain specialist work.

## 9. What is confirmed to work now

- Existing private `sten-ai` plugin exists with exact backend ID, version 1.0.7, USER scope and PRIVATE discoverability.
- Its installed package contains static skill files and reference material; skill package is not itself a live Core connection.
- Existing repository OpenAPI 1.1.0 describes health, Core analysis, key/value tenant memory, audit and YouGile read/task-preparation operations.
- Source contains DOCX/PDF buffer exporters, tenant-scoped key/value memory adapters, structured task draft helper and action-task model.
- The repository package manifest explicitly does not claim production API/auth, hosted persistent memory, production durable artifact storage/signed downloads, production uploaded-file resolver or a live ChatGPT MCP connection until user adds remote connector.
- No end-to-end ChatGPT→Core call for the installed plugin was verified in this audit.

## 10. Explicit NOT_IMPLEMENTED / TODO

1. **NOT_IMPLEMENTED:** Core document CRUD, upload intents, version API, overwrite confirmation, restore and document audit.
2. **NOT_IMPLEMENTED:** Production object storage adapter, immutable retention, signed download service and durable artifact records.
3. **NOT_IMPLEMENTED:** Typed fact memory CRUD, fact confirmation/rejection, provenance and classification ACL.
4. **NOT_IMPLEMENTED:** Unified Core task GET/PATCH lifecycle matching this contract.
5. **NOT_IMPLEMENTED:** Resource-level append-only audit event model and read/export audit instrumentation.
6. **NOT_IMPLEMENTED:** Short-lived actor JWT issuance/verification and role-to-scope mapping for ChatGPT adapter.
7. **NOT_CONNECTED:** Existing installed plugin manifest has no declared Core API/MCP server binding; current OpenAPI host is a placeholder.
8. **TODO:** Reconcile installed 1.0.7 skill source revision with repository Dev catalog (27 vs 28 core skills); preserve existing plugin ID and private audience.
9. **TODO:** Validate OpenAPI schema and generated client compatibility, then implement services and RLS.
10. **TODO:** Execute A/B/C acceptance suite and verify same IDs in app and ChatGPT.

## 11. Next implementation task

Implement **one vertical slice first: authenticated `GET /v1/documents` + `GET /v1/documents/{documentId}` with short-lived actor JWT, tenant/object/RBAC checks, classification filtering and append-only read audit**. Do not implement file mutation or artifact generation until read isolation tests pass. Do not deploy the contract SQL as a migration. Keep existing API/runtime production deployment untouched until a separate reviewed implementation PR is approved.


## 12. SQL hardening review before migration

This is a migration design gate, not permission to deploy the SQL contract.

### A. Constraints and indexes
- [ ] fact_provenance.confidence is NULL only when not supplied; otherwise it must be in the inclusive range 0..1.
- [ ] memory_facts.confidence remains an explicit enum; confirmed requires confirmer and timestamp.
- [ ] Audit indexes cover tenant/object chronology, tenant/resource chronology and tenant/actor chronology.
- [ ] memory_facts_supersedes_idx covers non-null supersedes links; its FK is tenant/object scoped.
- [ ] tasks.source is a required JSON object; resource_refs, when present, must be an array resolved by Core.

### B. Deferrable document/version cycle
- [ ] Keep documents_current_version_fk DEFERRABLE INITIALLY DEFERRED.
- [ ] Run tests/sql/document-version-deferrable-cycle.sql against an isolated PostgreSQL database after applying the schema there.
- [ ] Verify SET CONSTRAINTS ... IMMEDIATE succeeds and fixtures are rolled back.
- [ ] Static Node checks do not substitute for executing this PostgreSQL integration test.

### C. Core validation of polymorphic references
- [ ] Use src/core/security/polymorphic-resource-reference.js for tasks.source.resource_refs and task_links.
- [ ] Every resolver binds tenant_id + object_id + resource_id and enforces actor ACL.
- [ ] Never interpolate resource_type as a table name or SQL fragment.
- [ ] Unknown types, missing resolvers, missing IDs and cross-tenant/object references fail closed.
- [ ] Wire this helper into eventual service entrypoints before persistence. Until wired, it is not a complete enforcement boundary.

### D. RLS migration block — REQUIRED, NOT IMPLEMENTED
- [ ] Enable and FORCE ROW LEVEL SECURITY on every tenant-owned table.
- [ ] Define SELECT/INSERT/UPDATE/DELETE policies using verified transaction-local JWT claims only.
- [ ] Set and clear tenant_id, actor_id, roles and object membership context transactionally; test pooled-connection reset.
- [ ] Add negative tests for cross-tenant, cross-object, role escalation and service-role bypass.
- [ ] Verify table owners, migration role and background workers cannot bypass intended policies.

### E. Append-only migration block — REQUIRED, NOT IMPLEMENTED
- [ ] Deny UPDATE/DELETE on document_versions and audit_events for application roles.
- [ ] Add triggers or privileges that reject mutation/deletion; corrections create new rows/events.
- [ ] Keep overwrite confirmations one-use and immutable after consumption.
- [ ] Restore creates a new version and audit event; historical bytes/rows are never rewritten.
- [ ] Test direct SQL attempts, not only API-layer restrictions.

### F. Signed-URL migration/storage block — REQUIRED, NOT IMPLEMENTED
- [ ] Buckets remain private; no public ACL or permanent object URL.
- [ ] Issue resource-specific signed URLs only after Core RBAC/object/classification checks.
- [ ] Enforce short TTL, HTTPS, content disposition/type and no-store/no-cache where supported.
- [ ] Audit URL issuance and download/access events without persisting the signed URL itself.
- [ ] Verify checksums; scan/quarantine uploads; test expired, replayed and cross-tenant URL denial.
- [ ] Storage keys remain opaque; never expose bucket paths to ChatGPT.

### G. Release gate
- [ ] Run Node contract/unit suite and package-manifest validation.
- [ ] Run PostgreSQL deferrable-cycle test on a disposable DB.
- [ ] Run Core polymorphic-reference unit and integration tests.
- [ ] Run RLS, append-only, signed-URL and tenant/object isolation tests.
- [ ] No migration, endpoint deployment or plugin release until all required checks are green and reviewed.

## 13. Skill source drift audit — release BLOCKED

Compared exact Git trees:
- Installed 1.0.7 source revision: 1ed3dd39cd5e6a10ff6bd0cf1bd16b436167a4dd.
- Current Dev catalog: dev-dumich-1-0-5.

The source commit has 29 skill directories: 28 core plus optional yougile. Dev has 28 directories: 27 core plus optional yougile. The sole core delta is marketing-report-analysis: present in the 1.0.7 source commit, absent from Dev. That source commit adds its SKILL.md and changes the declared core count from 27 to 28. No other skill-directory name differs.

Release decision: BLOCKED until the owner decides to backport the exact source skill into Dev or intentionally retire it and publish a consistent count. Do not silently drop, rewrite or publish it in this task. This audit compares tracked skill paths/names; it does not assert semantic equivalence of every skill file.


## Step 2A — document read authorization contract

See `DOCUMENT_ACCESS_POLICY_CONTRACT_RU.md`. Only GET /v1/documents and GET /v1/documents/{documentId} require the dumich-core JWT audience and Core ACL resolver boundary. This remains CONTRACT_ONLY: no server routes, storage adapter, RLS rollout or release. C1–C5 are acceptance definitions, not passed tests.
