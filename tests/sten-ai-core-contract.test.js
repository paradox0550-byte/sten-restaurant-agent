import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const spec = readFileSync(new URL("../providers/chatgpt/actions.openapi.yaml", import.meta.url), "utf8");
const design = readFileSync(new URL("../docs/integration/STEN_AI_CORE_INTEGRATION_RU.md", import.meta.url), "utf8");
const sql = readFileSync(new URL("../docs/integration/sten-ai-core-schema.contract.sql", import.meta.url), "utf8");

test("sten-ai Core contract declares all requested resource operations", () => {
  const required = [
    "GET /v1/documents", "POST /v1/documents", "GET /v1/documents/{documentId}",
    "PATCH /v1/documents/{documentId}", "GET /v1/documents/{documentId}/versions",
    "POST /v1/documents/{documentId}/versions", "GET /v1/documents/{documentId}/versions/{versionId}",
    "POST /v1/documents/{documentId}/confirm-overwrite", "GET /v1/documents/{documentId}/history",
    "POST /v1/documents/{documentId}/restore-version", "POST /v1/artifacts/generate",
    "GET /v1/artifacts/{artifactId}", "GET /v1/documents/{documentId}/artifacts",
    "GET /v1/memory/facts", "POST /v1/memory/facts", "PATCH /v1/memory/facts/{factId}",
    "POST /v1/memory/facts/{factId}/confirm", "POST /v1/memory/facts/{factId}/reject",
    "GET /v1/memory/facts/{factId}/provenance", "POST /v1/tasks/prepare",
    "GET /v1/tasks/{taskId}", "PATCH /v1/tasks/{taskId}", "GET /v1/audit/events",
    "GET /v1/documents/{documentId}/audit", "GET /v1/memory/facts/{factId}/audit"
  ];
  for (const item of required) {
    const [method, path] = item.split(" ");
    assert.match(spec, new RegExp("^  " + path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ":$", "m"), "missing path " + path);
    assert.match(spec, new RegExp("^    " + method.toLowerCase() + ":$", "m"), "missing method " + item);
  }
});

test("every operation is marked as a contract with role, tenant, object and audit metadata", () => {
  const operations = (spec.match(/^      operationId:/gm) || []).length;
  for (const key of ["x-required-roles:", "x-tenant-scope:", "x-object-scope:", "x-audit:"]) {
    assert.equal((spec.match(new RegExp("^      " + key, "gm")) || []).length, operations, key + " count mismatch");
  }
  assert.match(spec, /CONTRACT_ONLY/);
  assert.match(spec, /short-lived user access JWT/);
});

test("schema contract explicitly blocks production use until RLS and immutable controls exist", () => {
  assert.match(sql, /CONTRACT_ONLY/);
  assert.match(sql, /document_versions/);
  assert.match(sql, /overwrite_confirmations/);
  assert.match(sql, /memory_facts/);
  assert.match(sql, /audit_events/);
  assert.match(sql, /Enable RLS/);
  assert.match(design, /NOT_IMPLEMENTED/);
  assert.match(design, /Missing is not zero/);
});
