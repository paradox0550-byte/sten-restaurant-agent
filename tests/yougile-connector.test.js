import test from "node:test";
import assert from "node:assert/strict";
import { createYouGileClient, YouGileApiError } from "../src/integrations/yougile/client.js";
import { createYouGileTaskRouter } from "../src/integrations/yougile/task-router.js";
const response = (status, data) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(data) });
test("client authenticates and paginates", async () => {
  const calls = [];
  const c = createYouGileClient({ apiKey: "test-secret", fetchImpl: async (url, init) => { calls.push({ url: String(url), init }); const offset = Number(new URL(url).searchParams.get("offset")); return response(200, { content: offset === 0 ? [{ id: "p1" }] : [{ id: "p2" }], paging: { next: offset === 0 } }); } });
  assert.deepEqual((await c.listProjects({ pageSize: 1 })).map(x => x.id), ["p1", "p2"]);
  assert.equal(calls[0].init.headers.Authorization, "Bearer test-secret");
  assert.match(calls[1].url, /offset=1/);
});
test("client reports API errors", async () => {
  const c = createYouGileClient({ apiKey: "x", fetchImpl: async () => response(403, { error: "forbidden" }) });
  await assert.rejects(c.listProjects(), e => e instanceof YouGileApiError && e.status === 403 && e.message === "forbidden");
});
test("task creation requires exact human approval", async () => {
  const created = [];
  const router = createYouGileTaskRouter({ client: { createTask: async task => { created.push(task); return { id: "task-1" }; } } });
  const prepared = router.prepareTask({ title: "Check shift close", destination: { projectId: "p1", boardId: "b1", columnId: "c1" } });
  await assert.rejects(router.executeApproved(prepared, { approved: false }), /Human approval/);
  await assert.rejects(router.executeApproved(prepared, { approved: true, actorId: "director", approvalFingerprint: "wrong" }), /does not match/);
  assert.equal(created.length, 0);
  const result = await router.executeApproved(prepared, { approved: true, actorId: "director", approvalFingerprint: prepared.approvalFingerprint });
  assert.equal(result.status, "created"); assert.equal(result.destination.projectId, "p1"); assert.equal(created[0].columnId, "c1");
});
test("router refuses missing destination", () => {
  const router = createYouGileTaskRouter({ client: { createTask: async () => ({}) } });
  assert.throws(() => router.prepareTask({ title: "Task" }), /destination.projectId/);
});
