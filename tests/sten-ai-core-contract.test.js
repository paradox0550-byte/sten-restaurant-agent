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
  const operations = (spec.match(/^      operationId:/gm) || []).length;
  for (const key of ["x-required-roles:", "x-tenant-scope:", "x-object-scope:", "x-audit:"]) {
    assert.equal((spec.match(new RegExp("^      " + key, "gm")) || []).length, operations, key + " count mismatch");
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
  assert.match(design, /Missing is not zero/);
});
