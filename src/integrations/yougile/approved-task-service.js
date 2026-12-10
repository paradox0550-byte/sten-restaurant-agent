import { createHash, randomUUID } from "node:crypto";

const nonEmpty = (value, name) => {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(name + " must be a non-empty string");
  return value.trim();
};
const stable = value => Array.isArray(value) ? "[" + value.map(stable).join(",") + "]"
  : value && typeof value === "object" ? "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + stable(value[key])).join(",") + "}"
  : JSON.stringify(value);
const fingerprint = value => createHash("sha256").update(stable(value)).digest("hex");

/**
 * Two-phase YouGile task service.
 * IMPORTANT: executeApproved must only be called by a trusted host after it has
 * independently verified the user's explicit confirmation. Never expose a raw
 * "confirmed" boolean supplied by the language model as an authorization control.
 */
export function createApprovedYouGileTaskService({ client, store, clock = () => new Date(), idFactory = randomUUID, approvalTtlSeconds = 600, verifyDelegation } = {}) {
  if (!client || typeof client.createTask !== "function") throw new TypeError("client.createTask is required");
  for (const method of ["createApproval", "consumeApproval", "markSucceeded", "markFailed", "appendAudit"]) {
    if (typeof store?.[method] !== "function") throw new TypeError("store." + method + " is required");
  }
  if (!Number.isInteger(approvalTtlSeconds) || approvalTtlSeconds < 60 || approvalTtlSeconds > 3600) throw new RangeError("approvalTtlSeconds must be from 60 to 3600");

  async function prepare({ tenantId, actorId, title, description, destination, assigned, deadline }) {
    const tenant = nonEmpty(tenantId, "tenantId");
    const actor = nonEmpty(actorId, "actorId");
    const target = {
      projectId: nonEmpty(destination?.projectId, "destination.projectId"),
      boardId: nonEmpty(destination?.boardId, "destination.boardId"),
      columnId: nonEmpty(destination?.columnId, "destination.columnId")
    };
    const task = {
      title: nonEmpty(title, "title"),
      ...(typeof description === "string" && description.trim() ? { description: description.trim() } : {}),
      columnId: target.columnId,
      ...(Array.isArray(assigned) && assigned.length ? { assigned: assigned.map(id => nonEmpty(id, "assigned[]")) } : {}),
      ...(deadline ? { deadline } : {})
    };
    const payload = { destination: target, task };
    const hash = fingerprint(payload);
    const approvalId = nonEmpty(idFactory(), "approvalId");
    const createdAt = clock();
    const expiresAt = new Date(createdAt.getTime() + approvalTtlSeconds * 1000);
    await store.createApproval({ tenantId: tenant, actorId: actor, approvalId, fingerprint: hash, payload, expiresAt });
    await store.appendAudit({ tenantId: tenant, actorId: actor, eventType: "yougile.task.approval_prepared", outcome: "awaiting_confirmation", metadata: { approvalId, fingerprint: hash, destination: target } });
    return Object.freeze({ approvalId, status: "awaiting_human_confirmation", destination: target, task, fingerprint: hash, expiresAt: expiresAt.toISOString() });
  }

  async function executeApproved({ tenantId, actorId, approvalId, approvedFingerprint }) {
    const tenant = nonEmpty(tenantId, "tenantId");
    const actor = nonEmpty(actorId, "actorId");
    const id = nonEmpty(approvalId, "approvalId");
    const hash = nonEmpty(approvedFingerprint, "approvedFingerprint");
    const approval = await store.consumeApproval({ tenantId: tenant, actorId: actor, approvalId: id, fingerprint: hash });
    if (!approval) {
      await store.appendAudit({ tenantId: tenant, actorId: actor, eventType: "yougile.task.approval_rejected", outcome: "rejected_or_expired_or_replayed", metadata: { approvalId: id } });
      throw new Error("Approval is missing, expired, already used, or does not match this actor and exact task");
    }
    try {
      const result = await client.createTask({ ...approval.payload.task, idempotencyKey: id });
      const externalTaskId = result?.id ?? result?.taskId ?? null;
      await store.markSucceeded({ tenantId: tenant, approvalId: id, externalTaskId });
      await store.appendAudit({ tenantId: tenant, actorId: actor, eventType: "yougile.task.created", outcome: "success", metadata: { approvalId: id, externalTaskId } });
      return Object.freeze({ status: "created", approvalId: id, destination: approval.payload.destination, task: result });
    } catch (error) {
      await store.markFailed({ tenantId: tenant, approvalId: id, errorCode: error?.name ?? "YOUGILE_CREATE_FAILED" });
      await store.appendAudit({ tenantId: tenant, actorId: actor, eventType: "yougile.task.create_failed", outcome: "failed", metadata: { approvalId: id, errorCode: error?.name ?? "YOUGILE_CREATE_FAILED" } });
      throw error;
    }
  }

  // Trusted host only. Never pass a request-body boolean as verifyDelegation.
  async function executeDelegated({tenantId, requesterId, executorId, approvalId, approvedFingerprint, evidence}) {
    const tenant=nonEmpty(tenantId,"tenantId"), requester=nonEmpty(requesterId,"requesterId"), executor=nonEmpty(executorId,"executorId");
    const id=nonEmpty(approvalId,"approvalId"), hash=nonEmpty(approvedFingerprint,"approvedFingerprint");
    if(requester===executor || typeof verifyDelegation!=="function") throw new Error("Delegation denied");
    const scope=Object.freeze({tenantId:tenant,requesterId:requester,executorId:executor,approvalId:id,approvedFingerprint:hash});
    if(await verifyDelegation(scope,evidence)!==true) throw new Error("Delegation denied");
    await store.appendAudit({tenantId:tenant,actorId:executor,eventType:"yougile.task.delegation_verified",outcome:"authorized",metadata:{requesterId:requester,approvalId:id,fingerprint:hash}});
    return executeApproved({tenantId:tenant,actorId:requester,approvalId:id,approvedFingerprint:hash});
  }
  return Object.freeze({ prepare, executeApproved, executeDelegated });
}
