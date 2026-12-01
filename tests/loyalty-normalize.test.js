import test from "node:test";
import assert from "node:assert/strict";
import { normalizeReceipt, normalizeBookingEvent, normalizeLoyaltyBalance, normalizeSegmentSummary, idempotencyKey, buildSyncCheckpoint } from "../src/integrations/loyalty/normalize.js";

const common = { provider:"remarked", tenantId:"ted-demo", locationId:"ted-main", sourceId:"src-1",
  occurredAt:"2026-12-01T10:00:00+03:00", importedAt:"2026-12-01T10:05:00+03:00" };

test("normalizes receipt with explicit mapped fields and no guest PII", () => {
  const x = normalizeReceipt({...common, receiptId:"r-1", currency:"rub", grossAmount:1200, discountAmount:100, netAmount:1100, status:"closed", guestRef:"opaque-guest-7"});
  assert.equal(x.netAmount,1100);
  assert.equal(x.currency,"RUB");
  assert.equal("phone" in x,false);
  assert.equal(idempotencyKey(x),"remarked:ted-demo:ted-main:receipt:src-1");
});
test("rejects invalid receipt amounts and missing source ids", () => {
  assert.throws(()=>normalizeReceipt({...common, receiptId:"r-1", currency:"RUB", grossAmount:10, netAmount:11, status:"closed"}), /netAmount/);
  assert.throws(()=>normalizeReceipt({...common, sourceId:"", receiptId:"r-1", currency:"RUB", grossAmount:10, netAmount:10, status:"closed"}), /sourceId/);
});
test("normalizes booking lifecycle events", () => {
  const x=normalizeBookingEvent({...common, bookingId:"b-1", status:"no_show", partySize:2, bookingAt:"2026-12-02T19:00:00+03:00"});
  assert.equal(x.status,"no_show");
  assert.equal(x.partySize,2);
});
test("rejects invalid booking states and party sizes", () => {
  assert.throws(()=>normalizeBookingEvent({...common, bookingId:"b-1", status:"deleted", partySize:2, bookingAt:"2026-12-02T19:00:00+03:00"}), /status/);
  assert.throws(()=>normalizeBookingEvent({...common, bookingId:"b-1", status:"created", partySize:0, bookingAt:"2026-12-02T19:00:00+03:00"}), /partySize/);
});
test("normalizes loyalty balance as a read model", () => {
  const x=normalizeLoyaltyBalance({...common, walletRef:"wallet-1", balance:250, asOf:"2026-12-01T10:00:00+03:00"});
  assert.equal(x.balance,250);
  assert.equal(x.unit,"points");
});
test("rejects negative balances and invalid segment counts", () => {
  assert.throws(()=>normalizeLoyaltyBalance({...common, walletRef:"w", balance:-1, asOf:"2026-12-01T10:00:00+03:00"}), /balance/);
  assert.throws(()=>normalizeSegmentSummary({...common, segmentRef:"s", count:1.5}), /count/);
});
test("preserves opaque provider cursor without interpreting it", () => {
  const cp=buildSyncCheckpoint({provider:"remarked",tenantId:"t",locationId:"p",cursor:"opaque:rev/17",syncedAt:"2026-12-01T10:05:00Z"});
  assert.equal(cp.cursor,"opaque:rev/17");
});
