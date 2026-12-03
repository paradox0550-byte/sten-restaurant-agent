import { createHash, randomUUID } from "node:crypto";

const required = (v, n) => { if (typeof v !== "string" || !v.trim()) throw new TypeError(n + " must be a non-empty string"); return v.trim(); };
const stable = v => Array.isArray(v) ? "[" + v.map(stable).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}" : JSON.stringify(v);
const hash = v => createHash("sha256").update(stable(v)).digest("hex");

const allowed = new Set(["project.create", "project.update", "board.create", "board.update", "column.create", "column.update"]);
function validateOperation(op, index) {
  if (!op || !allowed.has(op.type)) throw new TypeError("operations[" + index + "].type is unsupported");
  const data = op.data && typeof op.data === "object" && !Array.isArray(op.data) ? op.data : {};
  if (op.type === "project.create") required(data.title, "project title");
  if (op.type === "project.update") { required(op.id, "project id"); if (!Object.keys(data).length) throw new TypeError("project update data is empty"); }
  if (op.type === "board.create") { required(data.title, "board title"); required(data.projectId, "board projectId"); }
  if (op.type === "board.update") { required(op.id, "board id"); if (!Object.keys(data).length) throw new TypeError("board update data is empty"); }
  if (op.type === "column.create") { required(data.title, "column title"); required(data.boardId, "column boardId"); }
  if (op.type === "column.update") { required(op.id, "column id"); if (!Object.keys(data).length) throw new TypeError("column update data is empty"); }
  return { type: op.type, ...(op.id ? { id: required(op.id, "id") } : {}), data };
}

export function createApprovedYouGileStructureService({ client, store, clock = () => new Date(), idFactory = randomUUID, approvalTtlSeconds = 600 } = {}) {
  for (const method of ["createProject","updateProject","createBoard","updateBoard","createColumn","updateColumn"]) if (typeof client?.[method] !== "function") throw new TypeError("client." + method + " is required");
  for (const method of ["createStructureApproval","consumeStructureApproval","finishStructureApproval","appendAudit"]) if (typeof store?.[method] !== "function") throw new TypeError("store." + method + " is required");

  async function prepare({ tenantId, actorId, operations }) {
    required(tenantId, "tenantId"); required(actorId, "actorId");
    if (!Array.isArray(operations) || operations.length < 1 || operations.length > 30) throw new TypeError("operations must contain 1 to 30 changes");
    const plan = operations.map(validateOperation);
    const fingerprint = hash({ tenantId, operations: plan });
    const approvalId = required(idFactory(), "approvalId");
    const expiresAt = new Date(clock().getTime() + approvalTtlSeconds * 1000);
    await store.createStructureApproval({ tenantId, actorId, approvalId, fingerprint, payload: { operations: plan }, expiresAt });
    await store.appendAudit({ tenantId, actorId, eventType: "yougile.structure.approval_prepared", outcome: "awaiting_confirmation", metadata: { approvalId, fingerprint, operationCount: plan.length } });
    return { approvalId, fingerprint, status: "awaiting_human_confirmation", confirmationRequired: true, execution: "not_executed", operations: plan, expiresAt: expiresAt.toISOString() };
  }

  async function executeApproved({ tenantId, actorId, approvalId, fingerprint }) {
    const approval = await store.consumeStructureApproval({ tenantId, actorId, approvalId, fingerprint });
    if (!approval) throw new Error("Structure approval is missing, expired, replayed, or fingerprint does not match");
    const results = [];
    try {
      for (let i = 0; i < approval.payload.operations.length; i++) {
        const op = approval.payload.operations[i];
        const key = approvalId + ":" + i;
        let result;
        if (op.type === "project.create") result = await client.createProject({ ...op.data, idempotencyKey: key });
        else if (op.type === "project.update") result = await client.updateProject(op.id, op.data);
        else if (op.type === "board.create") result = await client.createBoard({ ...op.data, idempotencyKey: key });
        else if (op.type === "board.update") result = await client.updateBoard(op.id, op.data);
        else if (op.type === "column.create") result = await client.createColumn({ ...op.data, idempotencyKey: key });
        else if (op.type === "column.update") result = await client.updateColumn(op.id, op.data);
        results.push({ type: op.type, id: op.id ?? result?.id ?? null, result });
      }
      await store.finishStructureApproval({ tenantId, approvalId, status: "succeeded", result: results });
      await store.appendAudit({ tenantId, actorId, eventType: "yougile.structure.applied", outcome: "success", metadata: { approvalId, resultCount: results.length } });
      return { status: "applied", approvalId, results };
    } catch (error) {
      await store.finishStructureApproval({ tenantId, approvalId, status: "failed", result: { completed: results.length, error: error?.name ?? "API_ERROR" } });
      await store.appendAudit({ tenantId, actorId, eventType: "yougile.structure.apply_failed", outcome: "partial_or_failed", metadata: { approvalId, completed: results.length, errorCode: error?.name ?? "API_ERROR" } });
      throw error;
    }
  }
  return Object.freeze({ prepare, executeApproved });
}
