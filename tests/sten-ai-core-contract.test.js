import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const spec = readFileSync(new URL("../providers/chatgpt/actions.openapi.yaml", import.meta.url), "utf8");
const design = readFileSync(new URL("../docs/integration/STEN_AI_CORE_INTEGRATION_RU.md", import.meta.url), "utf8");
const sql = readFileSync(new URL("../docs/integration/sten-ai-core-schema.contract.sql", import.meta.url), "utf8");

test("sten-ai Core contract declares the requested resource operations", () => {
  const required = [
    ["GET", "/v1/documents"], ["POST", "/v1/documents"],
    ["GET", "/v1/documents/{documentId}"], ["PATCH", "/v1/documents/{documentId}"],
    ["GET", "/v1/documents/{documentId}/versions"], ["POST", "/v1/documents/{documentId}/versions"],
    ["GET", "/v1/documents/{documentId}/versions/{versionId}"],
    ["POST", "/v1/documents/{documentId}/confirm-overwrite"],
    ["GET", "/v1/documents/{documentId}/history"],
    ["POST", "/v1/documents/{documentId}/restore-version"],
    ["POST", "/v1/artifacts/generate"], ["GET", "/v1/artifacts/{artifactId}"],
    ["GET", "/v1/documents/{documentId}/artifacts"],
    ["GET", "/v1/memory/facts"], ["POST", "/v1/memory/facts"],
    ["PATCH", "/v1/memory/facts/{factId}"], ["POST", "/v1/memory/facts/{factId}/confirm"],
    ["POST", "/v1/memory/facts/{factId}/reject"],
    ["GET", "/v1/memory/facts/{factId}/provenance"],
    ["POST", "/v1/tasks/prepare"], ["GET", "/v1/tasks/{taskId}"],
    ["PATCH", "/v1/tasks/{taskId}"], ["GET", "/v1/audit/events"],
    ["GET", "/v1/documents/{documentId}/audit"], ["GET", "/v1/memory/facts/{factId}/audit"]
  ];
  for (const [method, path] of required) {
    assert.ok(spec.includes("\n  " + path + ":"), "missing path " + path);
    assert.ok(spec.includes("\n    " + method.toLowerCase() + ":"), "missing method " + method + " " + path);
  }
  assert.ok(spec.includes("\n  /v1/tasks:\n"));
});

test("every operation has role, tenant, object and audit metadata", () => {
  const modern = spec.split("  /v1/health:")[0];
  const operations = (modern.match(/^      operationId:/gm) || []).length;
  for (const key of ["x-required-roles:", "x-tenant-scope:", "x-object-scope:", "x-audit:"]) {
    assert.equal((modern.match(new RegExp("^      " + key, "gm")) || []).length, operations, key + " count mismatch");
  }
  for (const legacyPath of ["/v1/health", "/v1/core/analyze", "/v1/memory", "/v1/audit", "/v1/yougile/projects", "/v1/yougile/boards", "/v1/yougile/columns", "/v1/yougile/users", "/v1/yougile/tasks/prepare"]) {
    assert.ok(spec.includes("\n  " + legacyPath + ":"), "legacy endpoint removed: " + legacyPath);
  }
  assert.match(spec, /CONTRACT_ONLY/);
  assert.match(spec, /short-lived user access JWT/);
});

test("SQL contract labels itself non-deployable and defines required controls", () => {
  assert.match(sql, /CONTRACT_ONLY/);
  for (const table of ["documents", "document_versions", "document_artifacts", "document_folders", "object_links", "audit_events", "memory_facts", "fact_provenance", "tasks", "task_links", "overwrite_confirmations"]) {
    assert.match(sql, new RegExp("CREATE TABLE dumich_contract\\." + table));
  }
  assert.match(sql, /Enable RLS/);
  assert.match(design, /NOT_IMPLEMENTED/);
  assert.match(design, /Missing input must remain missing/);
  assert.ok(sql.includes("confidence numeric(5,4) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1)"));
  assert.match(sql, /memory_facts_supersedes_idx/);
  assert.match(sql, /audit_events_resource_time_idx/);
  assert.match(sql, /audit_events_actor_time_idx/);
  assert.ok(sql.includes("source jsonb NOT NULL CHECK (jsonb_typeof(source) = 'object')"));
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/);
  assert.match(design, /RLS migration block/);
  assert.match(design, /Append-only migration block/);
  assert.ok(design.includes("Signed-URL migration/storage block"));
});

test("Step 2A: ACL grant schema and fail-closed fields", () => {
  for (const field of ["scope", "principal_type", "principal_id", "permission", "classification_max", "expires_at", "revoked_at", "created_by", "audit_event_id"]) assert.ok(sql.includes(field));
  assert.match(sql, /CREATE TABLE dumich_contract\.document_access_grants/);
  assert.match(sql, /scope IN \('tenant','object','document'\)/);
  assert.match(sql, /document\.list','document\.read/);
  assert.match(sql, /Missing grant is deny/);
});
test("Step 2A: only the two document GET operations require Core JWT audience and resolver", () => {
  const a=spec.indexOf("  /v1/documents:\n"), b=spec.indexOf("  /v1/documents/{documentId}:\n");
  const ae=spec.indexOf("\n  /",a+4), be=spec.indexOf("\n  /",b+4);
  const list=spec.slice(a,ae).split("    post:")[0], detail=spec.slice(b,be).split("    patch:")[0];
  for (const section of [list,detail]) {
    assert.match(section,/coreDocumentJwt/); assert.match(section,/x-required-jwt-audience: dumich-core/);
    assert.match(section,/x-reject-legacy-dumrauf-api-token: true/);
    assert.match(section,/DocumentAclResolver\.resolveDocumentAccess/);
    assert.match(section,/x-missing-classification: deny_not_public/); assert.match(section,/x-missing-acl: deny/);
  }
});
test("Step 2A: append-only audit allowlist and prohibited values are specified", () => {
  const p=readFileSync(new URL("../docs/integration/DOCUMENT_ACCESS_POLICY_CONTRACT_RU.md",import.meta.url),"utf8");
  for (const e of ["document.list","document.read","document.access_denied"]) assert.ok(p.includes(e));
  for (const v of ["document bodies","JWTs/access tokens/API tokens","secrets","storage_key","personal-data values","financial amounts/values"]) assert.ok(p.includes(v));
  assert.match(p,/append-only/i);
  assert.match(sql,/CREATE TABLE dumich_contract\\.document_access_audit_events/);
  assert.match(sql,/action IN \\('document\\.list','document\\.read','document\\.access_denied'\\)/);
  assert.match(sql,/tenant_id IS NULL AND actor_id IS NULL AND action = 'document\\.access_denied'/);
  assert.match(sql,/metadata_redacted - ARRAY/);
});
test("Step 2A: resolver is interface-only and C1-C5 are defined", () => {
  const r=readFileSync(new URL("../src/core/security/document-acl-resolver.contract.d.ts",import.meta.url),"utf8");
  assert.match(r,/export interface DocumentAclResolver/); assert.match(r,/resolveDocumentAccess/); assert.match(r,/CONTRACT_ONLY/);
  const p=readFileSync(new URL("../docs/integration/DOCUMENT_ACCESS_POLICY_CONTRACT_RU.md",import.meta.url),"utf8");
  for (const id of ["C1","C2","C3","C4","C5"]) assert.ok(p.includes("| "+id+" |"));
  for (const code of ["404","403","401","200"]) assert.ok(p.includes(code));
  assert.ok(p.includes("same canonical document_id"));
});
