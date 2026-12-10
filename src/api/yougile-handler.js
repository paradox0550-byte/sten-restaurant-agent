import { timingSafeEqual } from "node:crypto";
import { createYouGileClient } from "../integrations/yougile/client.js";
import { createYouGilePostgresStore } from "../integrations/yougile/postgres-store.js";
import { createApprovedYouGileTaskService } from "../integrations/yougile/approved-task-service.js";
import { createApprovedYouGileStructureService } from "../integrations/yougile/approved-structure-service.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const same = (a, b) => {
  const x = Buffer.from(String(a ?? "")), y = Buffer.from(String(b ?? ""));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};
async function bodyOf(request) {
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > 100_000) throw Object.assign(new Error("Body too large"), { status: 413 });
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}
const required = (v, name) => {
  if (typeof v !== "string" || !v.trim()) throw Object.assign(new Error(name + " is required"), { status: 400 });
  return v.trim();
};

/**
 * YouGile server adapter. The API key and approval secret are injected by the
 * trusted deployment host; neither is accepted from request bodies or model output.
 */
export async function handleYouGileRequest({ request, path, url, tenantId, actorId, env, pool, clock }) {
  if (typeof actorId !== "string" || !actorId.trim()) return json({ error: "actor_required" }, 403);
  if (!env.DUMRAUF_TENANT_ID || tenantId !== env.DUMRAUF_TENANT_ID) return json({error:"yougile_tenant_not_configured"},403);
  if (!env.YOUGILE_API_KEY) return json({ error: "yougile_not_configured" }, 503);
  if (!pool) return json({ error: "database_not_configured" }, 503);
  const client = createYouGileClient({ apiKey: env.YOUGILE_API_KEY });
  try {
    if (request.method === "GET") {
      if (path === "/v1/yougile/projects") return json({ projects: await client.listProjects() });
      if (path === "/v1/yougile/boards") return json({ boards: await client.listBoards() });
      if (path === "/v1/yougile/users") return json({ users: await client.listUsers() });
      if (path === "/v1/yougile/columns") {
        const boardId = url.searchParams.get("boardId");
        if (!boardId) return json({ error: "boardId_required" }, 400);
        return json({ columns: await client.listColumns(boardId) });
      }
      return json({ error: "not_found" }, 404);
    }
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const store = createYouGilePostgresStore({ pool, clock: () => new Date(clock()) });
    const service = createApprovedYouGileTaskService({ client, store, clock: () => new Date(clock()) });

    if (path === "/v1/yougile/tasks/prepare") {
      const body = await bodyOf(request);
      const prepared = await service.prepare({
        tenantId,
        actorId,
        title: required(body.title, "title"),
        description: body.description,
        destination: {
          projectId: required(body.projectId, "projectId"),
          boardId: required(body.boardId, "boardId"),
          columnId: required(body.columnId, "columnId")
        },
        assigned: body.assigned,
        deadline: body.deadline
      });
      return json({ ...prepared, confirmationRequired: true, instruction: "Show this exact task and destination to the user. Do not execute until a trusted host confirms it." }, 201);
    }

    if (path === "/v1/yougile/structure/execute") {
      if (!env.DUMRAUF_YOUGILE_APPROVAL_TOKEN ||
          !same(request.headers.get("x-dumrauf-approval-token"), env.DUMRAUF_YOUGILE_APPROVAL_TOKEN)) {
        return json({ error: "explicit_host_approval_required" }, 403);
      }
      const body = await bodyOf(request);
      const structureService = createApprovedYouGileStructureService({ client, store, clock: () => new Date(clock()) });
      const applied = await structureService.executeApproved({
        tenantId, actorId,
        approvalId: required(body.approvalId, "approvalId"),
        fingerprint: required(body.fingerprint, "fingerprint")
      });
      return json(applied, 201);
    }

    if (path === "/v1/yougile/tasks/execute") {
      if (!env.DUMRAUF_YOUGILE_APPROVAL_TOKEN ||
          !same(request.headers.get("x-dumrauf-approval-token"), env.DUMRAUF_YOUGILE_APPROVAL_TOKEN)) {
        return json({ error: "explicit_host_approval_required" }, 403);
      }
      const body = await bodyOf(request);
      const result = await service.executeApproved({
        tenantId,
        actorId,
        approvalId: required(body.approvalId, "approvalId"),
        approvedFingerprint: required(body.fingerprint, "fingerprint")
      });
      return json(result, 201);
    }
    return json({ error: "not_found" }, 404);
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 502;
    return json({ error: error?.name === "YouGileApiError" ? "yougile_api_error" : "yougile_request_failed",
      message: status < 500 ? error.message : "YouGile operation failed", upstreamStatus: error?.status ?? null }, status);
  }
}
