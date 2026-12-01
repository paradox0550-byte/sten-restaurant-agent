const LOYALTY_BASE = "https://app.remarked.ru/api/v2";
const EVENT_BASE = "https://app.remarked.ru/api/v2/eventBookingV2";
const APP_EVENTS_URL = "https://app.remarked.ru/api/v2/app-events/save";

function requireText(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${name} must be a non-empty string`);
  return value.trim();
}
function safeJson(response, body) {
  if (!response.ok) {
    const error = new Error(`ReMarked request failed: HTTP ${response.status}`);
    error.status = response.status;
    error.response = body;
    throw error;
  }
  return body;
}
async function requestJson(fetchImpl, url, { method = "GET", token, body, headers = {} } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: { Authorization: `Bearer ${requireText(token, "token")}`, Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  let data;
  try { data = await response.json(); } catch { data = null; }
  return safeJson(response, data);
}

/**
 * Read-only ReMarked adapter. POST is used only for documented lookup methods
 * whose contract is read-only. No transaction or reference-data mutation exists here.
 */
export class ReMarkedReadClient {
  constructor({ loyaltyToken, cashboxToken, eventToken, fetchImpl = globalThis.fetch } = {}) {
    this.loyaltyToken = loyaltyToken;
    this.cashboxToken = cashboxToken;
    this.eventToken = eventToken;
    if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
    this.fetch = fetchImpl;
  }

  async getGuestById(id) {
    return requestJson(this.fetch, `${LOYALTY_BASE}/loyalty/guest/get`,
      { method: "POST", token: this.loyaltyToken, body: { id: requireText(id, "id") } });
  }
  async getGuestByPhone(phone) {
    return requestJson(this.fetch, `${LOYALTY_BASE}/loyalty/guest/get`,
      { method: "POST", token: this.loyaltyToken, body: { phone: requireText(phone, "phone") } });
  }
  async getGuestByCard(card) {
    return requestJson(this.fetch, `${LOYALTY_BASE}/loyalty/guest/get`,
      { method: "POST", token: this.loyaltyToken, body: { card: requireText(card, "card") } });
  }
  async getCertificate(criteria) {
    if (!criteria || typeof criteria !== "object" || Array.isArray(criteria)) throw new TypeError("criteria must be an object");
    const keys = ["id", "token", "code"].filter(key => criteria[key] !== undefined);
    if (keys.length !== 1) throw new TypeError("exactly one certificate lookup field is required");
    return requestJson(this.fetch, `${LOYALTY_BASE}/loyalty/certificate/get`,
      { method: "POST", token: this.loyaltyToken, body: { [keys[0]]: requireText(criteria[keys[0]], keys[0]) } });
  }
  async getCashboxConfig() {
    return requestJson(this.fetch, `${LOYALTY_BASE}/cashbox/config/load`,
      { method: "GET", token: this.cashboxToken });
  }
  async listEvents(params = {}) {
    return this.#eventGet("/periodEvents", params);
  }
  async getEvent(params = {}) {
    return this.#eventGet("/event", params);
  }
  async getEventState(params = {}) {
    return this.#eventGet("/eventState", params);
  }
  async getRooms(params = {}) {
    return this.#eventGet("/rooms", params);
  }
  async #eventGet(path, params) {
    if (!params || typeof params !== "object" || Array.isArray(params)) throw new TypeError("params must be an object");
    const url = new URL(EVENT_BASE + path);
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      if (!["string", "number", "boolean"].includes(typeof value)) throw new TypeError(`invalid query parameter: ${key}`);
      url.searchParams.set(key, String(value));
    }
    return requestJson(this.fetch, url.toString(), { method: "GET", token: this.eventToken });
  }
}

/**
 * Explicitly isolated write gateway. Disabled unless deployment enables it AND
 * a short-lived, operation-specific human approval is supplied for each call.
 */
export class ReMarkedWriteGateway {
  constructor({ enabled = false, loyaltyToken, appEventsToken, fetchImpl = globalThis.fetch } = {}) {
    this.enabled = enabled === true;
    this.loyaltyToken = loyaltyToken;
    this.appEventsToken = appEventsToken;
    if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
    this.fetch = fetchImpl;
  }
  #authorize(approval, operation) {
    if (!this.enabled) throw new Error("ReMarked write operations are disabled");
    if (!approval || approval.approved !== true || approval.operation !== operation ||
        !approval.approvedBy || !approval.reason || !approval.expiresAt ||
        !Number.isFinite(Date.parse(approval.expiresAt)) || Date.parse(approval.expiresAt) <= Date.now()) {
      throw new Error("A valid, unexpired, operation-specific human approval is required");
    }
  }
  async executeLoyaltyWrite(operation, payload, approval) {
    const paths = {
      "transaction.makeorupdate": "/loyalty/transaction/makeorupdate",
      "transaction.confirm": "/loyalty/transaction/confirm",
      "transaction.rollback": "/loyalty/transaction/rollback",
      "category.update": "/loyaltydata/category/update",
      "nomenclature.update": "/loyaltydata/nomenclature/update",
      "remaining-amounts.change": "/loyaltydata/remaining-amounts/change",
      "discounts.update": "/loyaltydata/discounts/update",
      "paymenttypes.update": "/loyaltydata/paymenttypes/update",
      "cooking-place.update": "/loyaltydata/cooking-place/update"
    };
    const path = paths[operation];
    if (!path) throw new Error("Unsupported ReMarked write operation");
    this.#authorize(approval, operation);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("payload must be an object");
    return requestJson(this.fetch, LOYALTY_BASE + path,
      { method: "POST", token: this.loyaltyToken, body: payload });
  }
  async sendAppEvents(events, approval) {
    this.#authorize(approval, "app-events.save");
    if (!Array.isArray(events) || events.length < 1 || events.length > 1000) throw new RangeError("events must contain 1..1000 items");
    return requestJson(this.fetch, APP_EVENTS_URL,
      { method: "POST", token: this.appEventsToken, body: { events } });
  }
}
