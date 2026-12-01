import test from "node:test";
import assert from "node:assert/strict";
import { ReMarkedReadClient, ReMarkedWriteGateway } from "../src/integrations/loyalty/remarked-client.js";

function fakeFetch(calls, response = { ok: true, status: 200, json: async () => ({ status: "ok" }) }) {
  return async (url, options) => { calls.push({ url: String(url), ...options }); return response; };
}

test("guest lookup uses documented read-only POST and exact single lookup key", async () => {
  const calls = [];
  const api = new ReMarkedReadClient({ loyaltyToken: "test-token", fetchImpl: fakeFetch(calls) });
  await api.getGuestById("guest-1");
  assert.equal(calls[0].url, "https://app.remarked.ru/api/v2/loyalty/guest/get");
  assert.deepEqual(JSON.parse(calls[0].body), { id: "guest-1" });
  assert.equal(calls[0].headers.Authorization, "Bearer test-token");
});

test("certificate lookup accepts exactly one documented selector", async () => {
  const calls = [];
  const api = new ReMarkedReadClient({ loyaltyToken: "t", fetchImpl: fakeFetch(calls) });
  await assert.rejects(api.getCertificate({ id: "1", code: "2" }), /exactly one/);
  await api.getCertificate({ code: "CERT-1" });
  assert.deepEqual(JSON.parse(calls[0].body), { code: "CERT-1" });
});

test("event booking reads are GET-only and query encoded", async () => {
  const calls = [];
  const api = new ReMarkedReadClient({ eventToken: "event-token", fetchImpl: fakeFetch(calls) });
  await api.listEvents({ dateFrom: "2026-12-01", page: 2 });
  assert.match(calls[0].url, /periodEvents\?dateFrom=2026-12-01&page=2$/);
  assert.equal(calls[0].method, "GET");
});

test("cashbox config uses its separate token", async () => {
  const calls = [];
  const api = new ReMarkedReadClient({ cashboxToken: "cashbox-only", fetchImpl: fakeFetch(calls) });
  await api.getCashboxConfig();
  assert.equal(calls[0].headers.Authorization, "Bearer cashbox-only");
  assert.equal(calls[0].method, "GET");
});

test("writes are disabled by default and do not reach network", async () => {
  const calls = [];
  const api = new ReMarkedWriteGateway({ fetchImpl: fakeFetch(calls) });
  await assert.rejects(api.executeLoyaltyWrite("transaction.confirm", { transaction_id: "x" }, { approved: true }), /disabled/);
  assert.equal(calls.length, 0);
});

test("write operation requires explicit, scoped, unexpired approval", async () => {
  const calls = [];
  const api = new ReMarkedWriteGateway({ enabled: true, loyaltyToken: "t", fetchImpl: fakeFetch(calls) });
  await assert.rejects(api.executeLoyaltyWrite("transaction.confirm", { transaction_id: "x" }, null), /approval/);
  await assert.rejects(api.executeLoyaltyWrite("transaction.confirm", { transaction_id: "x" }, {
    approved: true, operation: "transaction.rollback", approvedBy: "manager", reason: "test",
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  }), /approval/);
  assert.equal(calls.length, 0);
});

test("approved write is limited to allowlisted endpoint and sends explicit payload", async () => {
  const calls = [];
  const api = new ReMarkedWriteGateway({ enabled: true, loyaltyToken: "t", fetchImpl: fakeFetch(calls) });
  const approval = { approved: true, operation: "transaction.confirm", approvedBy: "manager",
    reason: "approved test", expiresAt: new Date(Date.now() + 60_000).toISOString() };
  await api.executeLoyaltyWrite("transaction.confirm", { transaction_id: "tx-1" }, approval);
  assert.equal(calls[0].url, "https://app.remarked.ru/api/v2/loyalty/transaction/confirm");
  assert.deepEqual(JSON.parse(calls[0].body), { transaction_id: "tx-1" });
  await assert.rejects(api.executeLoyaltyWrite("unknown", {}, approval), /Unsupported/);
});

test("App Events write endpoint is separate and batch capped at 1000", async () => {
  const calls = [];
  const api = new ReMarkedWriteGateway({ enabled: true, appEventsToken: "app-token", fetchImpl: fakeFetch(calls) });
  const approval = { approved: true, operation: "app-events.save", approvedBy: "manager",
    reason: "approved telemetry test", expiresAt: new Date(Date.now() + 60_000).toISOString() };
  await assert.rejects(api.sendAppEvents(new Array(1001).fill({ type: "app_open", phone: "+79990000000" }), approval), /1\.\.1000/);
  await api.sendAppEvents([{ type: "app_open", phone: "+79990000000" }], approval);
  assert.equal(calls[0].url, "https://app.remarked.ru/api/v2/app-events/save");
});
