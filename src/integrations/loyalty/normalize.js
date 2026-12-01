const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function requiredString(value, field) {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`${field} must be a non-empty string`);
  return value.trim();
}
function requiredDate(value, field = "occurredAt") {
  const date = requiredString(value, field);
  if (!ISO_DATE.test(date) || Number.isNaN(Date.parse(date))) throw new TypeError(`${field} must be an ISO-8601 timestamp with timezone`);
  return date;
}
function finiteNumber(value, field) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`${field} must be a finite number`);
  return value;
}
function baseRecord(input, kind) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("record must be an object");
  return {
    schemaVersion: "1.0",
    provider: requiredString(input.provider, "provider"),
    tenantId: requiredString(input.tenantId, "tenantId"),
    locationId: requiredString(input.locationId, "locationId"),
    kind,
    sourceId: requiredString(input.sourceId, "sourceId"),
    occurredAt: requiredDate(input.occurredAt),
    importedAt: requiredDate(input.importedAt, "importedAt")
  };
}

/**
 * Normalize a receipt after the provider-specific transport adapter has mapped
 * its documented response fields. No provider field names or endpoints are assumed.
 */
export function normalizeReceipt(input) {
  const base = baseRecord(input, "receipt");
  const currency = requiredString(input.currency, "currency").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new TypeError("currency must be an ISO 4217 code");
  const grossAmount = finiteNumber(input.grossAmount, "grossAmount");
  const discountAmount = finiteNumber(input.discountAmount ?? 0, "discountAmount");
  const netAmount = finiteNumber(input.netAmount, "netAmount");
  if (grossAmount < 0 || discountAmount < 0 || netAmount < 0) throw new RangeError("receipt amounts cannot be negative");
  if (netAmount > grossAmount) throw new RangeError("netAmount cannot exceed grossAmount");
  return { ...base, receiptId: requiredString(input.receiptId, "receiptId"), currency, grossAmount, discountAmount, netAmount,
    status: requiredString(input.status, "status"), guestRef: input.guestRef ? requiredString(input.guestRef, "guestRef") : null,
    sourceCampaign: input.sourceCampaign ? String(input.sourceCampaign) : null };
}

export function normalizeBookingEvent(input) {
  const base = baseRecord(input, "booking_event");
  const status = requiredString(input.status, "status").toLowerCase();
  if (!["created", "updated", "cancelled", "no_show", "seated", "completed", "unknown"].includes(status)) throw new TypeError("unsupported booking status");
  const partySize = finiteNumber(input.partySize, "partySize");
  if (!Number.isInteger(partySize) || partySize < 1) throw new RangeError("partySize must be a positive integer");
  return { ...base, bookingId: requiredString(input.bookingId, "bookingId"), status, partySize,
    bookingAt: requiredDate(input.bookingAt, "bookingAt"), source: input.source ? String(input.source) : null };
}

export function normalizeLoyaltyBalance(input) {
  const base = baseRecord(input, "loyalty_balance");
  const balance = finiteNumber(input.balance, "balance");
  if (balance < 0) throw new RangeError("balance cannot be negative");
  return { ...base, walletRef: requiredString(input.walletRef, "walletRef"), balance,
    unit: requiredString(input.unit ?? "points", "unit"), asOf: requiredDate(input.asOf, "asOf") };
}

export function normalizeSegmentSummary(input) {
  const base = baseRecord(input, "segment_summary");
  const count = finiteNumber(input.count, "count");
  if (!Number.isInteger(count) || count < 0) throw new RangeError("count must be a non-negative integer");
  return { ...base, segmentRef: requiredString(input.segmentRef, "segmentRef"), count,
    criteriaVersion: input.criteriaVersion ? String(input.criteriaVersion) : null };
}

/** Stable key for deduplication across scheduled re-fetches and webhook retries. */
export function idempotencyKey(record) {
  if (!record || typeof record !== "object") throw new TypeError("record must be an object");
  for (const key of ["provider", "tenantId", "locationId", "kind", "sourceId"]) requiredString(record[key], key);
  return [record.provider, record.tenantId, record.locationId, record.kind, record.sourceId].join(":");
}

/** Cursor is opaque: persist and replay exactly as returned by the provider. */
export function buildSyncCheckpoint({ provider, tenantId, locationId, cursor, syncedAt }) {
  return { schemaVersion: "1.0", provider: requiredString(provider, "provider"),
    tenantId: requiredString(tenantId, "tenantId"), locationId: requiredString(locationId, "locationId"),
    cursor: cursor ?? null, syncedAt: requiredDate(syncedAt, "syncedAt") };
}
