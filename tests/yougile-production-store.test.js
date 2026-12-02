import test from "node:test";
import assert from "node:assert/strict";
import { createApprovedYouGileTaskService } from "../src/integrations/yougile/approved-task-service.js";
import { createYouGilePostgresStore } from "../src/integrations/yougile/postgres-store.js";

function memoryStore() {
  const approvals = new Map(); const audit = [];
  return {
    approvals, audit,
    async createApproval(row) { approvals.set(row.approvalId, { ...row, status: "pending" }); return row; },
    async consumeApproval({ tenantId, actorId, approvalId, fingerprint }) {
      const row = approvals.get(approvalId);
      if (!row || row.tenantId !== tenantId || row.actorId !== actorId || row.fingerprint !== fingerprint || row.status !== "pending" || row.expiresAt <= new Date("2026-12-02T00:00:00Z")) return null;
      row.status = "executing"; row.consumedBy = actorId; return structuredClone(row);
    },
    async markSucceeded({ approvalId, externalTaskId }) { const row = approvals.get(approvalId); row.status = "succeeded"; row.externalTaskId = externalTaskId; return row; },
    async markFailed({ approvalId }) { const row = approvals.get(approvalId); row.status = "failed"; return row; },
    async appendAudit(event) { audit.push(event); return { event_id: audit.length }; }
  };
}

test("approved task service binds confirmation to tenant, actor, exact payload and one-time ledger", async () => {
  const store = memoryStore(); const created = [];
  const service = createApprovedYouGileTaskService({
    client: { async createTask(task) { created.push(task); return { id: "yg-task-1" }; } },
    store, clock: () => new Date("2026-12-02T00:00:00Z"), idFactory: () => "7f4b7f5a-8d75-4e1b-8c4b-0f7f4e3e1d11"
  });
  const draft = await service.prepare({
    tenantId: "tenant-a", actorId: "director-1", title: "Check opening",
    destination: { projectId: "project-real", boardId: "board-real", columnId: "column-real" }
  });
  assert.equal(draft.status, "awaiting_human_confirmation");
  await assert.rejects(service.executeApproved({ tenantId: "tenant-b", actorId: "director-1", approvalId: draft.approvalId, approvedFingerprint: draft.fingerprint }), /missing, expired/);
  await assert.rejects(service.executeApproved({ tenantId: "tenant-a", actorId: "other-user", approvalId: draft.approvalId, approvedFingerprint: draft.fingerprint }), /missing, expired/);
  await assert.rejects(service.executeApproved({ tenantId: "tenant-a", actorId: "director-1", approvalId: draft.approvalId, approvedFingerprint: "wrong" }), /missing, expired/);
  assert.equal(created.length, 0);
  const result = await service.executeApproved({ tenantId: "tenant-a", actorId: "director-1", approvalId: draft.approvalId, approvedFingerprint: draft.fingerprint });
  assert.equal(result.status, "created");
  assert.equal(result.task.id, "yg-task-1");
  assert.equal(store.approvals.get(draft.approvalId).status, "succeeded");
  await assert.rejects(service.executeApproved({ tenantId: "tenant-a", actorId: "director-1", approvalId: draft.approvalId, approvedFingerprint: draft.fingerprint }), /missing, expired/);
  assert.equal(created.length, 1);
});

test("PostgreSQL store uses conditional atomic consume and tenant-scoped queries", async () => {
  const calls = [];
  const pool = { async query(sql, values) { calls.push({ sql, values }); return { rows: [{ approval_id: "a1" }] }; } };
  const store = createYouGilePostgresStore({ pool, clock: () => new Date("2026-12-02T00:00:00Z") });
  const row = await store.consumeApproval({ tenantId: "tenant-a", actorId: "director", approvalId: "a1", fingerprint: "a".repeat(64) });
  assert.equal(row.approval_id, "a1");
  assert.match(calls[0].sql, /SET status = 'executing'/);
  assert.match(calls[0].sql, /status = 'pending'/);
  assert.match(calls[0].sql, /expires_at > \$5/);
  assert.deepEqual(calls[0].values.slice(0, 4), ["tenant-a", "director", "a1", "a".repeat(64)]);
});
