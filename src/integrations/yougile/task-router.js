const nonEmpty = (v, n) => { if (typeof v !== "string" || !v.trim()) throw new TypeError(n + " is required"); return v.trim(); };
const stable = (v) => Array.isArray(v) ? "[" + v.map(stable).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}" : JSON.stringify(v);
export function createYouGileTaskRouter({ client }) {
  if (!client || typeof client.createTask !== "function") throw new TypeError("client.createTask is required");
  function prepareTask({ title, description, destination, assigned, deadline }) {
    const target = Object.freeze({ projectId: nonEmpty(destination?.projectId, "destination.projectId"), boardId: nonEmpty(destination?.boardId, "destination.boardId"), columnId: nonEmpty(destination?.columnId, "destination.columnId") });
    const task = Object.freeze({ title: nonEmpty(title, "title"), ...(typeof description === "string" && description.trim() ? { description: description.trim() } : {}), columnId: target.columnId, ...(Array.isArray(assigned) && assigned.length ? { assigned: assigned.map(id => nonEmpty(id, "assigned[]")) } : {}), ...(deadline ? { deadline } : {}) });
    return Object.freeze({ action: "yougile.task.create", destination: target, task, approvalFingerprint: stable({ destination: target, task }), status: "awaiting_human_approval" });
  }
  async function executeApproved(prepared, approval) {
    if (!prepared || prepared.action !== "yougile.task.create") throw new TypeError("A prepared YouGile task is required");
    if (!approval || approval.approved !== true) throw new Error("Human approval is required before creating a YouGile task");
    if (approval.approvalFingerprint !== prepared.approvalFingerprint) throw new Error("Approval does not match the exact task and destination");
    const actorId = nonEmpty(approval.actorId, "approval.actorId");
    const result = await client.createTask(prepared.task);
    return Object.freeze({ status: "created", actorId, destination: prepared.destination, task: result });
  }
  return Object.freeze({ prepareTask, executeApproved });
}
